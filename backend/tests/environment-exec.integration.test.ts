import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("Environment exec endpoint (/api/v1/environments/:id/exec)", () => {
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
      await pool.query("DELETE FROM audit_events WHERE resource_id = $1", [id]);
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

  it("enforces auth, ownership, READY state, timeout handling, and audit redaction", async () => {
    const execMock = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: "deployed ok\n",
      stderr: "",
    });

    const mockAdapter = {
      execInEnvironment: execMock,
    } as unknown as DockerHostAdapter;

    const { app, authService } = createApp({
      pool,
      dockerAdapter: mockAdapter,
      jwtSecret: "test-secret",
    });

    const alice = await authService.createUser({
      displayName: "Alice Exec",
      email: `alice-exec-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const bob = await authService.createUser({
      displayName: "Bob Exec",
      email: `bob-exec-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(alice.id, bob.id);

    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [alice.id, `exec-proj-${suffix}`],
    );
    const projectId = projRes.rows[0]!.id;
    createdProjectIds.push(projectId);

    const readyEnvRes = await pool.query<{ id: string; slug: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id, docker_container_name, state,
         requested_cpu, requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'READY', 1, 1073741824, 10737418240)
       RETURNING id, slug`,
      [
        `exec-ready-${suffix.slice(-6)}`,
        alice.id,
        projectId,
        `ojiver-env-exec-ready-${suffix.slice(-6)}`,
      ],
    );
    const readyEnv = readyEnvRes.rows[0]!;
    createdEnvIds.push(readyEnv.id);

    const stoppedEnvRes = await pool.query<{ id: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id, docker_container_name, state,
         requested_cpu, requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'STOPPED', 1, 1073741824, 10737418240)
       RETURNING id`,
      [
        `exec-stop-${suffix.slice(-6)}`,
        alice.id,
        projectId,
        `ojiver-env-exec-stop-${suffix.slice(-6)}`,
      ],
    );
    const stoppedEnvId = stoppedEnvRes.rows[0]!.id;
    createdEnvIds.push(stoppedEnvId);

    const loginAs = async (email: string, password: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { token: string }).token;
    };

    const aliceToken = await loginAs(alice.email, "Password123!");
    const bobToken = await loginAs(bob.email, "Password123!");

    // 1. Unauthenticated -> 401
    const unauthRes = await app.request(`/api/v1/environments/${readyEnv.id}/exec`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "echo hi" }),
    });
    expect(unauthRes.status).toBe(401);

    // 2. Invalid UUID -> 400
    const badIdRes = await app.request("/api/v1/environments/not-a-uuid/exec", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ command: "echo hi" }),
    });
    expect(badIdRes.status).toBe(400);

    // 3. Empty command -> 400
    const emptyCmdRes = await app.request(`/api/v1/environments/${readyEnv.id}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ command: "   " }),
    });
    expect(emptyCmdRes.status).toBe(400);

    // 4. Cross-developer access -> 403
    const bobRes = await app.request(`/api/v1/environments/${readyEnv.id}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ command: "whoami" }),
    });
    expect(bobRes.status).toBe(403);
    expect(execMock).not.toHaveBeenCalled();

    // 5. Non-READY environment -> 409
    const stoppedRes = await app.request(`/api/v1/environments/${stoppedEnvId}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ command: "whoami" }),
    });
    expect(stoppedRes.status).toBe(409);

    // 6. Valid execution by owner -> 200
    const secretCommand = "API_KEY=super-secret-token ./deploy.sh";
    const okRes = await app.request(`/api/v1/environments/${readyEnv.id}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ command: secretCommand, timeoutMs: 15000 }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      exitCode: number;
      stdout: string;
      stderr: string;
    };
    expect(okBody).toEqual({
      exitCode: 0,
      stdout: "deployed ok\n",
      stderr: "",
    });
    expect(execMock).toHaveBeenCalledWith(
      readyEnv.slug,
      ["bash", "-lc", secretCommand],
      "dev",
      { timeoutMs: 15000 },
    );

    // Audit log must not store raw command secrets
    const auditRes = await pool.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_events
       WHERE resource_id = $1 AND action = 'ENVIRONMENT_EXEC'`,
      [readyEnv.id],
    );
    expect(auditRes.rows.length).toBe(1);
    expect(JSON.stringify(auditRes.rows[0]!.metadata)).not.toContain("super-secret-token");

    // 7. Timeout -> 504
    execMock.mockRejectedValueOnce(new Error("Command timed out after 1000ms"));
    const timeoutRes = await app.request(`/api/v1/environments/${readyEnv.id}/exec`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ command: "sleep 10", timeoutMs: 1000 }),
    });
    expect(timeoutRes.status).toBe(504);
  });
});
