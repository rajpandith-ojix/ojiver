import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { AuthService } from "../src/auth/auth-service.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { AuditService } from "../src/services/audit-service.js";
import { GatewayRouteService } from "../src/services/gateway-route-service.js";

describe("GatewayRouteService idempotent re-registration", () => {
  let pool: Pool;
  const suffix = Date.now().toString();
  let userId = "";
  let projectId = "";
  let envId = "";

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    if (envId) {
      await pool.query("DELETE FROM remote_routes WHERE environment_id = $1", [envId]);
      await pool.query("DELETE FROM applications WHERE environment_id = $1", [envId]);
      await pool.query("DELETE FROM environments WHERE id = $1", [envId]);
    }
    if (projectId) {
      await pool.query("DELETE FROM projects WHERE id = $1", [projectId]);
    }
    if (userId) {
      await pool.query(
        "DELETE FROM audit_events WHERE actor_user_id = $1::uuid OR resource_id = $1::text",
        [userId],
      );
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    }
    await pool.end();
  });

  it("updates an existing route idempotently instead of failing with duplicate key 500", async () => {
    const authService = new AuthService(pool, "test-route-idempotency");
    const auditService = new AuditService(pool);
    const routeService = new GatewayRouteService(pool, auditService);

    vi.spyOn(
      routeService as unknown as { attachGatewayToNetwork: () => Promise<void> },
      "attachGatewayToNetwork",
    ).mockResolvedValue(undefined);
    vi.spyOn(routeService, "syncCaddyRoutes").mockResolvedValue(undefined);

    const dev = await authService.createUser({
      displayName: "Route Idempotency Dev",
      email: `route-idem-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    userId = dev.id;

    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name, description) VALUES ($1, $2, '') RETURNING id",
      [userId, `proj-${suffix}`],
    );
    projectId = projRes.rows[0]!.id;

    const slug = `e${suffix.slice(-10)}`;
    const envRes = await pool.query<{ id: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id,
         docker_container_name, state, requested_cpu,
         requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'READY', 1, 1073741824, 10737418240)
       RETURNING id`,
      [slug, userId, projectId, `ojiver-env-${slug}`],
    );
    envId = envRes.rows[0]!.id;

    const first = await routeService.registerRoute(dev, {
      environmentId: envId,
      appName: "demo-project-backend",
      internalPort: 3000,
    });
    expect(first.target).toBe(`ojiver-env-${slug}:3000`);
    expect(first.state).toBe("ACTIVE");

    // Re-deploy with same appName and port -> should succeed and return the same route
    const second = await routeService.registerRoute(dev, {
      environmentId: envId,
      appName: "demo-project-backend",
      internalPort: 3000,
    });
    expect(second.id).toBe(first.id);
    expect(second.target).toBe(`ojiver-env-${slug}:3000`);

    // Re-deploy with updated port -> should update target on the same route
    const third = await routeService.registerRoute(dev, {
      environmentId: envId,
      appName: "demo-project-backend",
      internalPort: 4000,
    });
    expect(third.id).toBe(first.id);
    expect(third.target).toBe(`ojiver-env-${slug}:4000`);
  });
});
