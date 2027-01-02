import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Pool } from "pg";
import { z } from "zod";
import { AuthService } from "./auth/auth-service.js";
import {
  createRequireAuth,
  requireAdmin,
  type AppVariables,
} from "./auth/middleware.js";
import { DockerHostAdapter } from "./docker/docker-host-adapter.js";
import { createAuthRoutes } from "./routes/auth-routes.js";
import { createEnvironmentRoutes } from "./routes/environment-routes.js";
import { createProjectRoutes } from "./routes/project-routes.js";
import { createRouteRoutes } from "./routes/route-routes.js";
import { AuditService } from "./services/audit-service.js";
import { EnvironmentService } from "./services/environment-service.js";
import { GatewayRouteService } from "./services/gateway-route-service.js";
import { ResourceLimitService } from "./services/resource-limit-service.js";
import { ScheduleService } from "./services/schedule-service.js";
import { TunnelService } from "./services/tunnel-service.js";

export interface AppDependencies {
  pool: Pool;
  dockerAdapter?: DockerHostAdapter;
  jwtSecret?: string;
}

export function createApp(deps: AppDependencies) {
  const app = new Hono<{ Variables: AppVariables }>();
  const authService = new AuthService(deps.pool, deps.jwtSecret);
  const auditService = new AuditService(deps.pool);
  const dockerAdapter = deps.dockerAdapter ?? new DockerHostAdapter();
  const resourceLimitService = new ResourceLimitService(
    deps.pool,
    dockerAdapter,
    auditService,
  );
  const scheduleService = new ScheduleService(deps.pool, auditService);
  const routeService = new GatewayRouteService(deps.pool, auditService, {
    dockerAdapter,
  });
  const envService = new EnvironmentService(
    deps.pool,
    dockerAdapter,
    auditService,
    async (readyEnv) => {
      await routeService.registerRoute(
        {
          id: readyEnv.owner_user_id,
          displayName: "System",
          email: "system@ojiver.local",
          role: "ADMIN",
          status: "ACTIVE",
        },
        {
          environmentId: readyEnv.id,
          appName: "terminal",
          internalPort: 7681,
        },
      );
    },
    resourceLimitService,
  );
  const tunnelService = new TunnelService();
  const requireAuth = createRequireAuth(authService);

  app.use(
    "/api/*",
    cors({
      origin: (origin) => {
        const allowed = new Set([
          process.env.FRONTEND_ORIGIN ?? "http://localhost:3000",
          "http://localhost:3000",
          "http://127.0.0.1:3000",
        ]);
        return origin && allowed.has(origin) ? origin : "http://localhost:3000";
      },
      credentials: true,
    }),
  );

  app.get("/api/v1/health", (c) => c.json({ ok: true, service: "ojiver-api" }));

  app.get("/api/v1/tunnel/status", requireAuth, async (c) => {
    const status = await tunnelService.getStatus();
    return c.json({ tunnel: status });
  });

  app.get("/api/v1/resources/status", requireAuth, async (c) => {
    const status = await resourceLimitService.getStatus();
    return c.json({ resources: status });
  });

  app.get("/api/v1/audit-events", requireAuth, async (c) => {
    const user = c.get("user");
    const events =
      user.role === "ADMIN"
        ? await auditService.listRecent(100)
        : await auditService.listRecentForUser(user.id, 100);
    return c.json({ events });
  });

  app.route("/api/v1/auth", createAuthRoutes(authService, auditService));

  const projectsRouter = createProjectRoutes(deps.pool, auditService);
  app.use("/api/v1/projects/*", requireAuth);
  app.use("/api/v1/projects", requireAuth);
  app.route("/api/v1/projects", projectsRouter);

  const envRouter = createEnvironmentRoutes(envService);
  app.use("/api/v1/environments/*", requireAuth);
  app.use("/api/v1/environments", requireAuth);
  app.route("/api/v1/environments", envRouter);

  const routesRouter = createRouteRoutes(routeService);
  app.use("/api/v1/routes/*", requireAuth);
  app.route("/api/v1", routesRouter);

  const adminRouter = new Hono<{ Variables: AppVariables }>();
  adminRouter.use("*", requireAuth, requireAdmin);
  adminRouter.get("/overview", async (c) => {
    const [usersRes, projRes, envRes, routeRes, tunnel] = await Promise.all([
      deps.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM users"),
      deps.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM projects"),
      deps.pool.query<{ state: string; count: string }>(
        "SELECT state, COUNT(*)::text AS count FROM environments WHERE state <> 'DELETED' GROUP BY state",
      ),
      deps.pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM remote_routes WHERE state = 'ACTIVE'",
      ),
      tunnelService.getStatus(),
    ]);
    return c.json({
      overview: {
        usersCount: Number(usersRes.rows[0]?.count ?? 0),
        projectsCount: Number(projRes.rows[0]?.count ?? 0),
        activeRoutesCount: Number(routeRes.rows[0]?.count ?? 0),
        environmentsByState: Object.fromEntries(
          envRes.rows.map((r) => [r.state, Number(r.count)]),
        ),
        tunnel,
      },
    });
  });
  adminRouter.get("/developers", async (c) => {
    const res = await deps.pool.query(
      `SELECT
         u.id,
         u.display_name,
         u.email,
         u.role,
         u.status,
         u.created_at,
         COALESCE(e.environments_count, 0)::int AS environments_count
       FROM users u
       LEFT JOIN (
         SELECT owner_user_id, COUNT(*)::int AS environments_count
         FROM environments
         WHERE state <> 'DELETED'
         GROUP BY owner_user_id
       ) e ON e.owner_user_id = u.id
       ORDER BY u.created_at DESC LIMIT 100`,
    );
    return c.json({ developers: res.rows });
  });
  adminRouter.post("/developers", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        displayName: z.string().trim().min(2).max(80),
        email: z.string().email(),
        password: z.string().min(8).max(128),
        role: z.enum(["ADMIN", "DEVELOPER"]).default("DEVELOPER"),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid developer payload" }, 400);
    }
    try {
      const user = await authService.createUser(parsed.data);
      await auditService.record({
        actorUserId: c.get("user").id,
        action: "USER_CREATED",
        resourceType: "user",
        resourceId: user.id,
        metadata: { role: user.role },
      });
      return c.json({ developer: user }, 201);
    } catch {
      return c.json({ error: "CONFLICT", message: "Email already exists" }, 409);
    }
  });
  adminRouter.patch("/developers/:userId/status", async (c) => {
    const userId = c.req.param("userId");
    if (!z.string().uuid().safeParse(userId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid user ID" }, 400);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ status: z.enum(["ACTIVE", "DISABLED"]) }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid status" }, 400);
    }
    if (userId === c.get("user").id && parsed.data.status === "DISABLED") {
      return c.json({ error: "CONFLICT", message: "Cannot disable your own active account" }, 409);
    }
    const res = await deps.pool.query(
      `UPDATE users SET status = $2, updated_at = NOW() WHERE id = $1
       RETURNING id, display_name, email, role, status, created_at`,
      [userId, parsed.data.status],
    );
    if (res.rowCount === 0) {
      return c.json({ error: "NOT_FOUND", message: "User not found" }, 404);
    }
    await auditService.record({
      actorUserId: c.get("user").id,
      action: "USER_STATUS_UPDATED",
      resourceType: "user",
      resourceId: userId,
      metadata: { status: parsed.data.status },
    });
    return c.json({ developer: res.rows[0] });
  });
  adminRouter.delete("/developers/:userId", async (c) => {
    const userId = c.req.param("userId");
    if (!z.string().uuid().safeParse(userId).success) {
      return c.json({ error: "VALIDATION_ERROR", message: "Invalid user ID" }, 400);
    }

    const targetRes = await deps.pool.query<{
      id: string;
      email: string;
      role: "ADMIN" | "DEVELOPER";
    }>("SELECT id, email, role FROM users WHERE id = $1", [userId]);
    const target = targetRes.rows[0];
    if (!target) {
      return c.json({ error: "NOT_FOUND", message: "User not found" }, 404);
    }
    if (target.role === "ADMIN" || target.id === c.get("user").id) {
      return c.json(
        { error: "CONFLICT", message: "Cannot delete an administrator account" },
        409,
      );
    }

    const activeEnvs = await deps.pool.query<{ id: string }>(
      "SELECT id FROM environments WHERE owner_user_id = $1 AND state <> 'DELETED'",
      [userId],
    );
    for (const env of activeEnvs.rows) {
      await envService.deleteEnvironment(c.get("user"), env.id);
    }

    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "DELETE FROM environments WHERE owner_user_id = $1",
        [userId],
      );
      await client.query("DELETE FROM projects WHERE owner_user_id = $1", [userId]);
      await client.query("DELETE FROM users WHERE id = $1", [userId]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    await auditService.record({
      actorUserId: c.get("user").id,
      action: "USER_DELETED",
      resourceType: "user",
      resourceId: userId,
      metadata: {
        email: target.email,
        deletedEnvironmentsCount: activeEnvs.rows.length,
      },
    });

    return c.json({ ok: true });
  });
  adminRouter.get("/environments", async (c) => {
    const res = await deps.pool.query(
      `SELECT e.*, u.display_name AS owner_name, u.email AS owner_email, p.name AS project_name, pa.host_port AS ssh_port
       FROM environments e
       JOIN users u ON u.id = e.owner_user_id
       JOIN projects p ON p.id = e.project_id
       LEFT JOIN port_allocations pa
         ON pa.environment_id = e.id AND pa.internal_port = 22 AND pa.state = 'ALLOCATED'
       WHERE e.state <> 'DELETED'
       ORDER BY e.created_at DESC LIMIT 100`,
    );
    return c.json({ environments: res.rows });
  });
  adminRouter.get("/audit-events", async (c) => {
    const events = await auditService.listRecent(100);
    return c.json({ events });
  });
  adminRouter.get("/settings/hardware-limit", async (c) => {
    const status = await resourceLimitService.getStatus();
    return c.json({ limitPercent: status.limitPercent, resources: status });
  });
  adminRouter.put("/settings/hardware-limit", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        limitPercent: z.number().int().min(1).max(100),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Hardware usage limit percentage must be an integer between 1 and 100",
        },
        400,
      );
    }
    const limitPercent = await resourceLimitService.setLimitPercent(
      c.get("user"),
      parsed.data.limitPercent,
    );
    const status = await resourceLimitService.getStatus();
    return c.json({ limitPercent, resources: status });
  });
  adminRouter.get("/settings/daily-schedule", async (c) => {
    const schedule = await scheduleService.getDailySchedule();
    return c.json({ schedule });
  });
  adminRouter.put("/settings/daily-schedule", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        enabled: z.boolean(),
        startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        stopTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        keepDockerOnStop: z.boolean().default(false),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Start and stop times must be in HH:MM (24-hour) format",
        },
        400,
      );
    }
    if (parsed.data.enabled && parsed.data.startTime === parsed.data.stopTime) {
      return c.json(
        {
          error: "VALIDATION_ERROR",
          message: "Start time and stop time cannot be the same",
        },
        400,
      );
    }
    try {
      const result = await scheduleService.setDailySchedule(c.get("user"), parsed.data);
      return c.json(result);
    } catch (err) {
      return c.json(
        {
          error: "SCHEDULE_APPLY_FAILED",
          message:
            err instanceof Error ? err.message : "Failed to apply daily server schedule",
        },
        500,
      );
    }
  });
  app.route("/api/v1/admin", adminRouter);

  return {
    app,
    authService,
    auditService,
    envService,
    routeService,
    resourceLimitService,
    scheduleService,
  };
}
