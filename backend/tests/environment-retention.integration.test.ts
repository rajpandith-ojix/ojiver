import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("Environment retention (run forever vs auto-delete months)", () => {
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

  it("supports run-forever and auto-deletes expired containers along with their project", async () => {
    const removeMock = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      stopEnvironment: vi.fn().mockResolvedValue(undefined),
      removeEnvironment: removeMock,
    } as unknown as DockerHostAdapter;

    const { authService, envService } = createApp({
      pool,
      dockerAdapter: mockAdapter,
      jwtSecret: "test-retention-secret",
    });

    const dev = await authService.createUser({
      displayName: "Retention Dev",
      email: `ret-dev-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(dev.id);

    const projForever = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [dev.id, `forever-proj-${suffix}`],
    );
    const projExpiring = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [dev.id, `expiring-proj-${suffix}`],
    );
    createdProjectIds.push(projForever.rows[0]!.id, projExpiring.rows[0]!.id);

    // 1. Run forever
    const foreverReq = await envService.requestEnvironment(dev, {
      projectId: projForever.rows[0]!.id,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 512,
      storageGb: 10,
      autoDeleteMonths: null,
    });
    createdEnvIds.push(foreverReq.environment.id);
    expect(foreverReq.environment.auto_delete_months).toBeNull();
    expect(foreverReq.environment.expires_at).toBeNull();

    // 2. Auto-delete after 2 months
    const expiringReq = await envService.requestEnvironment(dev, {
      projectId: projExpiring.rows[0]!.id,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 512,
      storageGb: 10,
      autoDeleteMonths: 2,
    });
    createdEnvIds.push(expiringReq.environment.id);
    expect(expiringReq.environment.auto_delete_months).toBe(2);
    expect(expiringReq.environment.expires_at).not.toBeNull();

    // Simulate the expiring container reaching READY and passing its expires_at timestamp
    await pool.query(
      `UPDATE environments
       SET state = 'READY', expires_at = NOW() - INTERVAL '1 hour'
       WHERE id = $1`,
      [expiringReq.environment.id],
    );

    const purgedCount = await envService.purgeExpiredEnvironments();
    expect(purgedCount).toBeGreaterThanOrEqual(1);

    // Expired container and its project are both deleted
    const expEnvAfter = await pool.query(
      "SELECT id FROM environments WHERE id = $1",
      [expiringReq.environment.id],
    );
    expect(expEnvAfter.rowCount).toBe(0);

    const expProjAfter = await pool.query(
      "SELECT id FROM projects WHERE id = $1",
      [projExpiring.rows[0]!.id],
    );
    expect(expProjAfter.rowCount).toBe(0);

    // Run-forever container and its project remain intact
    const foreverEnvAfter = await pool.query(
      "SELECT id, state FROM environments WHERE id = $1",
      [foreverReq.environment.id],
    );
    expect(foreverEnvAfter.rowCount).toBe(1);
    expect(foreverEnvAfter.rows[0]?.state).toBe("REQUESTED");
  });
});
