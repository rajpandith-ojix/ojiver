import Docker from "dockerode";
import type { Pool } from "pg";
import {
  canAccessOwnedResource,
  type AuthenticatedUser,
} from "../auth/auth-service.js";
import { DockerHostAdapter } from "../docker/docker-host-adapter.js";
import type { AuditService } from "./audit-service.js";
import { DomainError } from "./environment-service.js";

export interface RemoteRouteRecord {
  id: string;
  environment_id: string;
  application_id: string | null;
  hostname: string;
  path_prefix: string | null;
  target: string;
  protocol: string;
  state: string;
  created_at: string;
  updated_at: string;
}

export class GatewayRouteService {
  private readonly docker: Docker;
  private readonly dockerAdapter: DockerHostAdapter;
  private readonly caddyAdminUrl: string;
  private readonly gatewayContainerName: string;

  constructor(
    private readonly pool: Pool,
    private readonly auditService: AuditService,
    options?: {
      caddyAdminUrl?: string;
      gatewayContainerName?: string;
      dockerClient?: Docker;
      dockerAdapter?: DockerHostAdapter;
    },
  ) {
    this.caddyAdminUrl =
      options?.caddyAdminUrl ??
      process.env.CADDY_ADMIN_URL ??
      "http://127.0.0.1:2019";
    this.gatewayContainerName =
      options?.gatewayContainerName ??
      process.env.CADDY_CONTAINER_NAME ??
      "ojiver-caddy";
    this.docker =
      options?.dockerClient ?? new Docker(DockerHostAdapter.defaultDockerOptions());
    this.dockerAdapter = options?.dockerAdapter ?? new DockerHostAdapter();
  }

  async listRoutes(
    actor: AuthenticatedUser,
    environmentId: string,
  ): Promise<RemoteRouteRecord[]> {
    const envRes = await this.pool.query<{ owner_user_id: string }>(
      "SELECT owner_user_id FROM environments WHERE id = $1",
      [environmentId],
    );
    const env = envRes.rows[0];
    if (!env) {
      throw new DomainError(404, "NOT_FOUND", "Environment not found");
    }
    if (!canAccessOwnedResource(actor, env.owner_user_id)) {
      throw new DomainError(403, "FORBIDDEN", "Access denied");
    }

    const res = await this.pool.query<RemoteRouteRecord>(
      `SELECT * FROM remote_routes
       WHERE environment_id = $1 AND state <> 'DELETED'
       ORDER BY created_at DESC`,
      [environmentId],
    );
    return res.rows;
  }

  async registerRoute(
    actor: AuthenticatedUser,
    input: {
      environmentId: string;
      appName: string;
      internalPort: number;
      hostname?: string;
    },
  ): Promise<RemoteRouteRecord> {
    const envRes = await this.pool.query<{
      id: string;
      slug: string;
      owner_user_id: string;
      docker_container_name: string;
      state: string;
    }>(
      `SELECT id, slug, owner_user_id, docker_container_name, state
       FROM environments WHERE id = $1`,
      [input.environmentId],
    );
    const env = envRes.rows[0];
    if (!env) {
      throw new DomainError(404, "NOT_FOUND", "Environment not found");
    }
    if (!canAccessOwnedResource(actor, env.owner_user_id)) {
      throw new DomainError(403, "FORBIDDEN", "Access denied");
    }
    if (env.state !== "READY") {
      throw new DomainError(
        409,
        "ENVIRONMENT_NOT_READY",
        "Routes can only be registered for READY environments",
      );
    }

    const safeAppName = input.appName.toLowerCase();
    const hostname = input.hostname ?? "localhost";
    const pathPrefix = `/env/${env.slug}/${safeAppName}`;
    // Target is strictly derived from Ojiver-managed container name + validated port
    const target = `${env.docker_container_name}:${input.internalPort}`;

    const client = await this.pool.connect();
    let route: RemoteRouteRecord;
    try {
      await client.query("BEGIN");

      const appRes = await client.query<{ id: string }>(
        `INSERT INTO applications (environment_id, name, internal_port, protocol, state)
         VALUES ($1, $2, $3, 'http', 'ACTIVE')
         ON CONFLICT (environment_id, name)
         DO UPDATE SET internal_port = EXCLUDED.internal_port, state = 'ACTIVE', updated_at = NOW()
         RETURNING id`,
        [env.id, safeAppName, input.internalPort],
      );
      const applicationId = appRes.rows[0]!.id;

      const existingRouteRes = await client.query<RemoteRouteRecord>(
        `SELECT * FROM remote_routes
         WHERE hostname = $1
           AND COALESCE(path_prefix, '') = COALESCE($2, '')
           AND state <> 'DELETED'
         LIMIT 1`,
        [hostname, pathPrefix],
      );
      const existingRoute = existingRouteRes.rows[0];

      if (existingRoute) {
        if (existingRoute.environment_id !== env.id) {
          throw new DomainError(
            409,
            "ROUTE_CONFLICT",
            "Route hostname/path is already registered to another environment",
          );
        }
        const updatedRes = await client.query<RemoteRouteRecord>(
          `UPDATE remote_routes
           SET application_id = $2,
               target = $3,
               protocol = 'http',
               state = 'ACTIVE',
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [existingRoute.id, applicationId, target],
        );
        route = updatedRes.rows[0]!;
      } else {
        const routeRes = await client.query<RemoteRouteRecord>(
          `INSERT INTO remote_routes (environment_id, application_id, hostname, path_prefix, target, protocol, state)
           VALUES ($1, $2, $3, $4, $5, 'http', 'ACTIVE')
           RETURNING *`,
          [env.id, applicationId, hostname, pathPrefix, target],
        );
        route = routeRes.rows[0]!;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await this.attachGatewayToNetwork(DockerHostAdapter.networkName(env.slug));
    await this.syncCaddyRoutes();

    await this.auditService.record({
      actorUserId: actor.id,
      action: "ROUTE_REGISTERED",
      resourceType: "remote_route",
      resourceId: route.id,
      metadata: { pathPrefix, target },
    });

    return route;
  }

  async removeRoute(
    actor: AuthenticatedUser,
    routeId: string,
  ): Promise<void> {
    const res = await this.pool.query<{
      id: string;
      application_id: string | null;
      app_name: string | null;
      internal_port: number | null;
      slug: string;
      env_state: string;
      owner_user_id: string;
    }>(
      `SELECT
         r.id,
         r.application_id,
         a.name AS app_name,
         a.internal_port,
         e.slug,
         e.state AS env_state,
         e.owner_user_id
       FROM remote_routes r
       JOIN environments e ON e.id = r.environment_id
       LEFT JOIN applications a ON a.id = r.application_id
       WHERE r.id = $1 AND r.state <> 'DELETED'`,
      [routeId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(404, "NOT_FOUND", "Route not found");
    }
    if (!canAccessOwnedResource(actor, row.owner_user_id)) {
      throw new DomainError(403, "FORBIDDEN", "Access denied");
    }

    let applicationDeleted = false;
    if (
      row.env_state === "READY" &&
      row.app_name &&
      row.app_name !== "terminal"
    ) {
      const safeName = row.app_name.replace(/[^a-z0-9-]/gi, "");
      const safePort = Number(row.internal_port);
      const portCleanup =
        Number.isInteger(safePort) && safePort > 0
          ? `docker ps -q --filter "publish=${safePort}" | xargs -r docker rm -f 2>/dev/null || true; `
          : "";
      await this.dockerAdapter
        .execInEnvironment(
          row.slug,
          [
            "bash",
            "-lc",
            `docker rm -f "${safeName}" 2>/dev/null || true; ${portCleanup}rm -rf "$HOME/apps/${safeName}" 2>/dev/null || true`,
          ],
          "dev",
        )
        .catch(() => undefined);
      applicationDeleted = true;
    }

    await this.pool.query(
      `UPDATE remote_routes SET state = 'DELETED', updated_at = NOW() WHERE id = $1`,
      [routeId],
    );
    if (row.application_id) {
      await this.pool.query(
        `UPDATE applications SET state = 'DELETED', updated_at = NOW() WHERE id = $1`,
        [row.application_id],
      );
    }

    await this.syncCaddyRoutes();

    await this.auditService.record({
      actorUserId: actor.id,
      action: "ROUTE_REMOVED",
      resourceType: "remote_route",
      resourceId: routeId,
      metadata: {
        appName: row.app_name,
        applicationDeleted,
      },
    });
  }

  async syncCaddyRoutes(): Promise<void> {
    const res = await this.pool.query<{
      path_prefix: string | null;
      target: string;
    }>(
      `SELECT r.path_prefix, r.target
       FROM remote_routes r
       JOIN environments e ON e.id = r.environment_id
       WHERE r.state = 'ACTIVE' AND e.state = 'READY' AND r.protocol = 'http'
       ORDER BY r.created_at ASC`,
    );

    const routes = res.rows
      .filter((r) => Boolean(r.path_prefix))
      .map((r) => {
        const prefix = r.path_prefix!;
        return {
          match: [{ path: [prefix, `${prefix}/*`] }],
          handle: [
            {
              handler: "subroute",
              routes: [
                {
                  handle: [
                    {
                      handler: "rewrite",
                      strip_path_prefix: prefix,
                    },
                    {
                      handler: "reverse_proxy",
                      upstreams: [{ dial: r.target }],
                    },
                  ],
                },
              ],
            },
          ],
        };
      });

    const apiUpstream = process.env.OJIVER_API_UPSTREAM ?? "host.docker.internal:4000";
    const uiUpstream = process.env.OJIVER_UI_UPSTREAM ?? "host.docker.internal:3000";

    const caddyConfig = {
      apps: {
        http: {
          servers: {
            ojiver: {
              listen: [":80"],
              routes: [
                {
                  match: [{ path: ["/api", "/api/*"] }],
                  handle: [
                    {
                      handler: "reverse_proxy",
                      upstreams: [{ dial: apiUpstream }],
                    },
                  ],
                },
                ...routes,
                {
                  handle: [
                    {
                      handler: "reverse_proxy",
                      upstreams: [{ dial: uiUpstream }],
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    };

    const response = await fetch(`${this.caddyAdminUrl}/load`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(caddyConfig),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Caddy Admin API error (${response.status}): ${body}`);
    }
  }

  private async attachGatewayToNetwork(networkName: string): Promise<void> {
    const network = this.docker.getNetwork(networkName);
    const gwContainer = this.docker.getContainer(this.gatewayContainerName);
    const gwInspect = await gwContainer.inspect();
    const networks = gwInspect.NetworkSettings?.Networks ?? {};
    if (!networks[networkName]) {
      await network.connect({ Container: gwInspect.Id });
    }
  }
}
