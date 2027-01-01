import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("Hardware usage percentage limit", () => {
  let pool: Pool;
  let originalLimit: unknown = 80;
  const suffix = Date.now().toString();
  const createdUserIds: string[] = [];
  const createdProjectIds: string[] = [];
  const createdEnvIds: string[] = [];

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
    const existing = await pool.query<{ value: unknown }>(
      "SELECT value FROM platform_settings WHERE key = 'hardware_usage_limit_percent'",
    );
    if (existing.rows[0]) {
      originalLimit = existing.rows[0].value;
    }
  });

  afterAll(async () => {
    await pool.query(
      `INSERT INTO platform_settings (key, value, updated_at)
       VALUES ('hardware_usage_limit_percent', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(originalLimit)],
    );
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
        "DELETE FROM environments WHERE owner_user_id = $1",
        [id],
      );
      await pool.query(
        "DELETE FROM projects WHERE owner_user_id = $1",
        [id],
      );
      await pool.query(
        "DELETE FROM audit_events WHERE actor_user_id = $1::uuid OR resource_id = $1::text",
        [id],
      );
      await pool.query("DELETE FROM users WHERE id = $1", [id]);
    }
    await pool.end();
  });

  it("allows admin to set percentage limit and blocks developer container creation when limit is reached", async () => {
    // Query existing DB usage so the test works even when live environments exist in Postgres
    const existingActive = await pool.query<{ cpu: number; mem: string }>(
      `SELECT COALESCE(SUM(requested_cpu), 0)::float8 AS cpu,
              COALESCE(SUM(requested_memory_bytes), 0)::text AS mem
       FROM environments
       WHERE state IN ('REQUESTED', 'PROVISIONING', 'READY', 'STOPPING')`,
    );
    const existingDisk = await pool.query<{ disk: string }>(
      `SELECT COALESCE(SUM(requested_storage_bytes), 0)::text AS disk
       FROM environments
       WHERE state <> 'DELETED'`,
    );
    const baseCpu = Number(existingActive.rows[0]?.cpu ?? 0);
    const baseMem = Number(existingActive.rows[0]?.mem ?? 0);
    const baseDisk = Number(existingDisk.rows[0]?.disk ?? 0);

    // At 50% limit, cap will be: (baseCpu + 1.5) cores, (baseMem + 1536 MiB), (baseDisk + 25 GB)
    const mockAdapter = {
      getEngineCapacity: vi.fn().mockResolvedValue({
        cpuCores: (baseCpu + 1.5) * 2,
        memoryBytes: (baseMem + 1536 * 1024 * 1024) * 2,
        diskBytes: (baseDisk + 25 * 1024 * 1024 * 1024) * 2,
        infraCpuCores: 0,
        infraMemoryBytes: 0,
        infraDiskBytes: 0,
      }),
      inspectEnvironment: vi.fn().mockRejectedValue(new Error("not found")),
      createEnvironment: vi.fn().mockResolvedValue(undefined),
      startEnvironment: vi.fn().mockResolvedValue(undefined),
      waitForHealthy: vi.fn().mockResolvedValue({ containerId: `mock-cid-${suffix}` }),
      stopEnvironment: vi.fn().mockResolvedValue(undefined),
      removeEnvironment: vi.fn().mockResolvedValue(undefined),
    } as unknown as DockerHostAdapter;

    const { app, authService } = createApp({
      pool,
      dockerAdapter: mockAdapter,
      jwtSecret: "test-hw-limit-secret",
    });

    const admin = await authService.createUser({
      displayName: "HW Admin",
      email: `hw-admin-${suffix}@example.local`,
      password: "AdminPassword123!",
      role: "ADMIN",
    });
    createdUserIds.push(admin.id);

    const dev = await authService.createUser({
      displayName: "HW Developer",
      email: `hw-dev-${suffix}@example.local`,
      password: "DevPassword123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(dev.id);

    const login = async (email: string, password: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      return ((await res.json()) as { token: string }).token;
    };

    const adminToken = await login(admin.email, "AdminPassword123!");
    const devToken = await login(dev.email, "DevPassword123!");

    // Developer cannot update hardware limit
    const devPutRes = await app.request("/api/v1/admin/settings/hardware-limit", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({ limitPercent: 90 }),
    });
    expect(devPutRes.status).toBe(403);

    // Admin sets hardware limit to 50% (cap = 2 cores, 2048 MiB RAM, 50 GB Disk)
    const adminPutRes = await app.request("/api/v1/admin/settings/hardware-limit", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ limitPercent: 50 }),
    });
    expect(adminPutRes.status).toBe(200);
    const putBody = (await adminPutRes.json()) as { limitPercent: number };
    expect(putBody.limitPercent).toBe(50);

    // Developer can read resource status
    const statusRes = await app.request("/api/v1/resources/status", {
      headers: { authorization: `Bearer ${devToken}` },
    });
    expect(statusRes.status).toBe(200);

    // Request 1: 1 CPU, 1024 MiB, 10 GB -> fits within 50% cap (0.25+1=1.25 <= 2, 512+1024=1536 <= 2048)
    const okRes = await app.request("/api/v1/environments", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        cpuCores: 1,
        memoryMb: 1024,
        storageGb: 10,
      }),
    });
    expect(okRes.status).toBe(202);
    const okBody = (await okRes.json()) as { environment_id: string; environment: { project_id: string } };
    createdEnvIds.push(okBody.environment_id);
    createdProjectIds.push(okBody.environment.project_id);

    // Request 2: another 1 CPU, 1024 MiB -> exceeds 50% RAM cap (1536 + 1024 = 2560 > 2048)
    const blockedRes = await app.request("/api/v1/environments", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        cpuCores: 1,
        memoryMb: 1024,
        storageGb: 10,
      }),
    });
    expect(blockedRes.status).toBe(409);
    const blockedBody = (await blockedRes.json()) as { error: string; message: string };
    expect(blockedBody.error).toBe("HARDWARE_LIMIT_REACHED");
    expect(blockedBody.message).toBe(
      "Physical hardware limit reached. Contact administrator.",
    );
  });
});
