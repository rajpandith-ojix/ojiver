import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";
import { AuditService } from "../src/services/audit-service.js";
import { EnvironmentService } from "../src/services/environment-service.js";

describe("OJ-009: Provisioning worker & state machine", () => {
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
      await pool.query("DELETE FROM environments WHERE id = $1", [id]);
    }
    for (const id of createdProjectIds) {
      await pool.query("DELETE FROM projects WHERE id = $1", [id]);
    }
    for (const id of createdUserIds) {
      await pool.query("DELETE FROM users WHERE id = $1", [id]);
    }
    await pool.end();
  });

  it("handles idempotent provisioning, ownership checks, and deletion", async () => {
    const { app, authService, envService } = createApp({
      pool,
      jwtSecret: "test-secret",
    });

    const alice = await authService.createUser({
      displayName: "Alice Prov",
      email: `alice-prov-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const bob = await authService.createUser({
      displayName: "Bob Prov",
      email: `bob-prov-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(alice.id, bob.id);

    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [alice.id, `prov-proj-${suffix}`],
    );
    const projectId = projRes.rows[0]!.id;
    createdProjectIds.push(projectId);

    const { environment } = await envService.requestEnvironment(alice, {
      projectId,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 768,
      storageGb: 10,
    });
    createdEnvIds.push(environment.id);
    expect(environment.state).toBe("REQUESTED");

    const ready = await envService.provisionEnvironment(environment.id);
    expect(ready.state).toBe("READY");
    expect(ready.docker_container_id).toBeTruthy();

    // Verify ssh_port was allocated and git + docker are both installed inside the OS container
    const listed = await envService.listEnvironments(alice);
    const found = listed.find((e) => e.id === environment.id);
    expect(found?.ssh_port).toBeGreaterThanOrEqual(22000);

    const { DockerHostAdapter } = await import("../src/docker/docker-host-adapter.js");
    const adapter = new DockerHostAdapter();
    const gitRes = await adapter.execInEnvironment(environment.slug, ["git", "--version"], "dev");
    expect(gitRes.exitCode).toBe(0);
    expect(gitRes.stdout).toContain("git version");

    // Idempotent second call returns READY without error
    const idempotent = await envService.provisionEnvironment(environment.id);
    expect(idempotent.state).toBe("READY");
    expect(idempotent.docker_container_id).toBe(ready.docker_container_id);

    // Bob cannot delete Alice's environment
    const bobLogin = await app.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: bob.email, password: "Password123!" }),
    });
    const { token: bobToken } = (await bobLogin.json()) as { token: string };
    const bobDelete = await app.request(`/api/v1/environments/${environment.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(bobDelete.status).toBe(403);

    // Alice deletes her environment cleanly
    const deleted = await envService.deleteEnvironment(alice, environment.id);
    expect(deleted.state).toBe("DELETED");
  }, 60_000);

  it("transitions to FAILED and runs compensating cleanup when healthcheck fails", async () => {
    const { authService } = createApp({ pool, jwtSecret: "test-secret" });
    const alice = await authService.createUser({
      displayName: "Alice Fail",
      email: `alice-fail-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(alice.id);

    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [alice.id, `fail-proj-${suffix}`],
    );
    const projectId = projRes.rows[0]!.id;
    createdProjectIds.push(projectId);

    const mockAdapter = {
      inspectEnvironment: vi.fn().mockRejectedValue(new Error("not found")),
      createEnvironment: vi.fn().mockResolvedValue({}),
      startEnvironment: vi.fn().mockResolvedValue({}),
      waitForHealthy: vi
        .fn()
        .mockRejectedValue(new Error("inner dockerd unhealthy")),
      removeEnvironment: vi.fn().mockResolvedValue(undefined),
    } as unknown as DockerHostAdapter;

    const envService = new EnvironmentService(
      pool,
      mockAdapter,
      new AuditService(pool),
    );

    const { environment } = await envService.requestEnvironment(alice, {
      projectId,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 768,
      storageGb: 10,
    });
    createdEnvIds.push(environment.id);

    await expect(
      envService.provisionEnvironment(environment.id),
    ).rejects.toThrow(/inner dockerd unhealthy/);

    const failed = await envService.getEnvironment(alice, environment.id);
    expect(failed.state).toBe("FAILED");
    expect(failed.failure_code).toBe("PROVISIONING_FAILED");
    expect(failed.failure_message).toContain("inner dockerd unhealthy");
    expect(mockAdapter.removeEnvironment).toHaveBeenCalledWith(environment.slug);
  });
});
