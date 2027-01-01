import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("RBAC control: admin user provisioning, cross-developer isolation, and admin container management", () => {
  let pool: Pool;
  const suffix = Date.now().toString();
  const createdUserIds: string[] = [];
  const createdProjectIds: string[] = [];
  const createdEnvIds: string[] = [];

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    for (const id of createdEnvIds) {
      await pool.query("DELETE FROM remote_routes WHERE environment_id = $1", [id]);
      await pool.query("DELETE FROM applications WHERE environment_id = $1", [id]);
      await pool.query("DELETE FROM port_allocations WHERE environment_id = $1", [id]);
      await pool.query("DELETE FROM audit_events WHERE resource_id = $1::text", [id]);
      await pool.query("DELETE FROM environments WHERE id = $1", [id]);
    }
    for (const id of createdProjectIds) {
      await pool.query("DELETE FROM projects WHERE id = $1", [id]);
    }
    for (const id of createdUserIds) {
      await pool.query(
        "DELETE FROM audit_events WHERE actor_user_id = $1::uuid OR resource_id = $1::text",
        [id],
      );
      await pool.query("DELETE FROM users WHERE id = $1", [id]);
    }
    await pool.end();
  });

  it("enforces admin-only developer creation, developer isolation, and admin management of all containers", async () => {
    const mockAdapter = {
      stopEnvironment: vi.fn().mockResolvedValue(undefined),
      removeEnvironment: vi.fn().mockResolvedValue(undefined),
      execInEnvironment: vi.fn().mockResolvedValue({
        exitCode: 0,
        stdout: "ok\n",
        stderr: "",
      }),
    } as unknown as DockerHostAdapter;

    const { app, authService } = createApp({
      pool,
      dockerAdapter: mockAdapter,
      jwtSecret: "test-rbac-secret",
    });

    const admin = await authService.createUser({
      displayName: "Platform Admin",
      email: `admin-rbac-${suffix}@example.local`,
      password: "AdminPassword123!",
      role: "ADMIN",
    });
    createdUserIds.push(admin.id);

    const loginAs = async (email: string, password: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      return res;
    };

    // Public self-registration does not exist
    const registerRes = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "Stranger",
        email: `stranger-${suffix}@example.local`,
        password: "Password123!",
      }),
    });
    expect(registerRes.status).toBe(404);

    const adminLogin = await loginAs(admin.email, "AdminPassword123!");
    expect(adminLogin.status).toBe(200);
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    // Admin creates Developer A and Developer B
    const createDev = async (name: string, email: string, password: string) => {
      const res = await app.request("/api/v1/admin/developers", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          displayName: name,
          email,
          password,
          role: "DEVELOPER",
        }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as { developer: { id: string; email: string } };
      createdUserIds.push(data.developer.id);
      return data.developer;
    };

    const devA = await createDev("Dev A", `deva-${suffix}@example.local`, "DevAPass123!");
    const devB = await createDev("Dev B", `devb-${suffix}@example.local`, "DevBPass123!");

    const devALogin = await loginAs(devA.email, "DevAPass123!");
    expect(devALogin.status).toBe(200);
    const devAToken = ((await devALogin.json()) as { token: string }).token;

    const devBLogin = await loginAs(devB.email, "DevBPass123!");
    expect(devBLogin.status).toBe(200);
    const devBToken = ((await devBLogin.json()) as { token: string }).token;

    // Developer cannot create accounts or access admin endpoints
    const devCreateAttempt = await app.request("/api/v1/admin/developers", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${devAToken}`,
      },
      body: JSON.stringify({
        displayName: "Rogue",
        email: `rogue-${suffix}@example.local`,
        password: "Password123!",
        role: "DEVELOPER",
      }),
    });
    expect(devCreateAttempt.status).toBe(403);

    const devListUsersAttempt = await app.request("/api/v1/admin/developers", {
      headers: { authorization: `Bearer ${devAToken}` },
    });
    expect(devListUsersAttempt.status).toBe(403);

    // Developers can view their own audit events but not another developer's
    const devAAuditRes = await app.request("/api/v1/audit-events", {
      headers: { authorization: `Bearer ${devAToken}` },
    });
    expect(devAAuditRes.status).toBe(200);
    const devAAudit = (await devAAuditRes.json()) as {
      events: Array<{ resource_id: string }>;
    };
    expect(devAAudit.events.some((e) => e.resource_id === devA.id)).toBe(true);
    expect(devAAudit.events.some((e) => e.resource_id === devB.id)).toBe(false);

    // Seed an environment + route owned by Dev A
    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [devA.id, `rbac-proj-${suffix}`],
    );
    const projectId = projRes.rows[0]!.id;
    createdProjectIds.push(projectId);

    const slug = `rbac${suffix.slice(-6)}`;
    const envRes = await pool.query<{ id: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id, docker_container_name, state,
         requested_cpu, requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'READY', 1, 1073741824, 10737418240)
       RETURNING id`,
      [slug, devA.id, projectId, `ojiver-${slug}`],
    );
    const envId = envRes.rows[0]!.id;
    createdEnvIds.push(envId);

    const routeRes = await pool.query<{ id: string }>(
      `INSERT INTO remote_routes (environment_id, hostname, path_prefix, target, protocol, state)
       VALUES ($1, 'localhost', $2, $3, 'http', 'ACTIVE')
       RETURNING id`,
      [envId, `/env/${slug}/web`, `ojiver-${slug}:3000`],
    );
    const routeId = routeRes.rows[0]!.id;

    // Dev B cannot see Dev A's environment in list
    const devBList = await app.request("/api/v1/environments", {
      headers: { authorization: `Bearer ${devBToken}` },
    });
    expect(devBList.status).toBe(200);
    const devBEnvs = (await devBList.json()) as { environments: Array<{ id: string }> };
    expect(devBEnvs.environments.some((e) => e.id === envId)).toBe(false);

    // Dev B cannot access, start, stop, delete, exec, or manage routes on Dev A's environment
    const devBChecks = await Promise.all([
      app.request(`/api/v1/environments/${envId}`, {
        headers: { authorization: `Bearer ${devBToken}` },
      }),
      app.request(`/api/v1/environments/${envId}/stop`, {
        method: "POST",
        headers: { authorization: `Bearer ${devBToken}` },
      }),
      app.request(`/api/v1/environments/${envId}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${devBToken}` },
      }),
      app.request(`/api/v1/environments/${envId}/exec`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${devBToken}`,
        },
        body: JSON.stringify({ command: "whoami" }),
      }),
      app.request(`/api/v1/environments/${envId}/routes`, {
        headers: { authorization: `Bearer ${devBToken}` },
      }),
      app.request(`/api/v1/environments/${envId}/routes`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${devBToken}`,
        },
        body: JSON.stringify({ appName: "hijack", internalPort: 3000 }),
      }),
      app.request(`/api/v1/routes/${routeId}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${devBToken}` },
      }),
    ]);
    for (const res of devBChecks) {
      expect(res.status).toBe(403);
    }

    // Admin can see all developer containers and manage Dev A's container
    const adminEnvsRes = await app.request("/api/v1/admin/environments", {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminEnvsRes.status).toBe(200);
    const adminEnvs = (await adminEnvsRes.json()) as {
      environments: Array<{ id: string; owner_email?: string }>;
    };
    const found = adminEnvs.environments.find((e) => e.id === envId);
    expect(found).toBeDefined();
    expect(found?.owner_email).toBe(devA.email);

    const adminStop = await app.request(`/api/v1/environments/${envId}/stop`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminStop.status).toBe(200);

    const adminDelete = await app.request(`/api/v1/environments/${envId}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminDelete.status).toBe(200);

    // Deleted environment returns 404 so its Info & Setup page is removed
    const afterDeleteGet = await app.request(`/api/v1/environments/${envId}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(afterDeleteGet.status).toBe(404);

    // Disabling Dev B immediately revokes their token and blocks login
    const disableRes = await app.request(`/api/v1/admin/developers/${devB.id}/status`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "DISABLED" }),
    });
    expect(disableRes.status).toBe(200);

    const devBBlocked = await app.request("/api/v1/auth/me", {
      headers: { authorization: `Bearer ${devBToken}` },
    });
    expect(devBBlocked.status).toBe(401);

    const devBRelogin = await loginAs(devB.email, "DevBPass123!");
    expect(devBRelogin.status).toBe(401);

    // Admin cannot delete an admin account (409)
    const deleteAdminAttempt = await app.request(`/api/v1/admin/developers/${admin.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteAdminAttempt.status).toBe(409);

    // Developer cannot delete another developer account (403)
    const devDeleteAttempt = await app.request(`/api/v1/admin/developers/${devB.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${devAToken}` },
    });
    expect(devDeleteAttempt.status).toBe(403);

    // Admin can delete a developer account along with all of their active OS containers
    const devBProjRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [devB.id, `rbac-proj-b-${suffix}`],
    );
    const devBProjId = devBProjRes.rows[0]!.id;
    createdProjectIds.push(devBProjId);

    const slugB = `rbcb${suffix.slice(-6)}`;
    const devBEnvRes = await pool.query<{ id: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id, docker_container_name, state,
         requested_cpu, requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'READY', 1, 1073741824, 10737418240)
       RETURNING id`,
      [slugB, devB.id, devBProjId, `ojiver-${slugB}`],
    );
    const devBEnvId = devBEnvRes.rows[0]!.id;
    createdEnvIds.push(devBEnvId);

    const deleteDevB = await app.request(`/api/v1/admin/developers/${devB.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteDevB.status).toBe(200);

    const devBEnvAfter = await pool.query(
      "SELECT id FROM environments WHERE id = $1",
      [devBEnvId],
    );
    expect(devBEnvAfter.rowCount).toBe(0);

    // Admin can also delete a developer account with only DELETED envs / projects
    const deleteDevA = await app.request(`/api/v1/admin/developers/${devA.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteDevA.status).toBe(200);

    const devARelogin = await loginAs(devA.email, "DevAPass123!");
    expect(devARelogin.status).toBe(401);
  });
});
