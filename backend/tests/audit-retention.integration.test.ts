import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { AuditService } from "../src/services/audit-service.js";

describe("AuditService 3-day retention", () => {
  let pool: Pool;
  const suffix = Date.now().toString();
  const resourceOld = `test-old-${suffix}`;
  const resourceFresh = `test-fresh-${suffix}`;

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    await pool.query(
      "DELETE FROM audit_events WHERE resource_id IN ($1, $2)",
      [resourceOld, resourceFresh],
    );
    await pool.end();
  });

  it("automatically removes audit events older than 3 days while keeping recent ones", async () => {
    const auditService = new AuditService(pool, 3);

    await pool.query(
      `INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, metadata, created_at)
       VALUES (NULL, 'OLD_EVENT', 'test', $1, '{}'::jsonb, NOW() - INTERVAL '4 days')`,
      [resourceOld],
    );
    await auditService.record({
      actorUserId: null,
      action: "FRESH_EVENT",
      resourceType: "test",
      resourceId: resourceFresh,
    });

    const recent = await auditService.listRecent(100);
    expect(recent.some((e) => e.resource_id === resourceOld)).toBe(false);
    expect(recent.some((e) => e.resource_id === resourceFresh)).toBe(true);

    const dbOld = await pool.query(
      "SELECT id FROM audit_events WHERE resource_id = $1",
      [resourceOld],
    );
    expect(dbOld.rowCount).toBe(0);
  });
});
