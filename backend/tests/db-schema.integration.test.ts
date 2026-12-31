import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createPool } from "../src/db/pool.js";
import { runMigrations } from "../src/db/migrate.js";

describe("OJ-007: PostgreSQL schema, migrations, and uniqueness constraints", () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("applies migrations idempotently and seeds ubuntu-24.04-dind profile", async () => {
    const secondRun = await runMigrations(pool);
    expect(secondRun).toEqual([]);

    const profileRes = await pool.query<{ id: string; image_reference: string }>(
      "SELECT id, image_reference FROM environment_profiles WHERE id = $1",
      ["ubuntu-24.04-dind"],
    );
    expect(profileRes.rowCount).toBe(1);
    expect(profileRes.rows[0]?.image_reference).toBe(
      "ojiver/ubuntu-dind:0.1.0-poc",
    );
  });

  it("enforces unique active port allocations and route identities while allowing released ports to be reused", async () => {
    const suffix = Date.now().toString();
    const userRes = await pool.query<{ id: string }>(
      `INSERT INTO users (display_name, email, password_hash, role)
       VALUES ($1, $2, $3, 'DEVELOPER') RETURNING id`,
      ["Alice", `alice-${suffix}@example.local`, "hash"],
    );
    const userId = userRes.rows[0]!.id;

    const projRes = await pool.query<{ id: string }>(
      `INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id`,
      [userId, `proj-${suffix}`],
    );
    const projectId = projRes.rows[0]!.id;

    const envRes = await pool.query<{ id: string }>(
      `INSERT INTO environments (
         slug, owner_user_id, project_id, profile_id,
         docker_container_name, state, requested_cpu, requested_memory_bytes, requested_storage_bytes
       ) VALUES ($1, $2, $3, 'ubuntu-24.04-dind', $4, 'READY', 1, 1073741824, 10737418240)
       RETURNING id`,
      [`env-${suffix}`, userId, projectId, `ojiver-env-${suffix}`],
    );
    const envId = envRes.rows[0]!.id;

    try {
      const testPort = 20000 + (Number(suffix.slice(-4)) % 10000);

      // Allocate port once
      const allocRes = await pool.query<{ id: string }>(
        `INSERT INTO port_allocations (environment_id, protocol, bind_address, host_port, internal_port, state)
         VALUES ($1, 'tcp', '127.0.0.1', $2, 3000, 'ALLOCATED') RETURNING id`,
        [envId, testPort],
      );

      // Duplicate active allocation must fail
      await expect(
        pool.query(
          `INSERT INTO port_allocations (environment_id, protocol, bind_address, host_port, internal_port, state)
           VALUES ($1, 'tcp', '127.0.0.1', $2, 3000, 'ALLOCATED')`,
          [envId, testPort],
        ),
      ).rejects.toThrow(/uq_port_allocations_active_binding/);

      // Releasing the first allocation allows re-allocation
      await pool.query(
        `UPDATE port_allocations SET state = 'RELEASED', released_at = NOW() WHERE id = $1`,
        [allocRes.rows[0]!.id],
      );
      await expect(
        pool.query(
          `INSERT INTO port_allocations (environment_id, protocol, bind_address, host_port, internal_port, state)
           VALUES ($1, 'tcp', '127.0.0.1', $2, 3000, 'ALLOCATED')`,
          [envId, testPort],
        ),
      ).resolves.toBeDefined();

      // Route identity uniqueness
      await pool.query(
        `INSERT INTO remote_routes (environment_id, hostname, path_prefix, target, protocol, state)
         VALUES ($1, 'localhost', $2, 'ojiver-env-1:3000', 'http', 'ACTIVE')`,
        [envId, `/env/${suffix}`],
      );
      await expect(
        pool.query(
          `INSERT INTO remote_routes (environment_id, hostname, path_prefix, target, protocol, state)
           VALUES ($1, 'localhost', $2, 'ojiver-env-2:3000', 'http', 'ACTIVE')`,
          [envId, `/env/${suffix}`],
        ),
      ).rejects.toThrow(/uq_remote_routes_active_identity/);
    } finally {
      await pool.query("DELETE FROM environments WHERE id = $1", [envId]);
      await pool.query("DELETE FROM projects WHERE id = $1", [projectId]);
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    }
  });
});
