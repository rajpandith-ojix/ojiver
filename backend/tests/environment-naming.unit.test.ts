import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { AuthenticatedUser } from "../src/auth/auth-service.js";
import type { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";
import { createEnvironmentRoutes } from "../src/routes/environment-routes.js";
import type { AuditService } from "../src/services/audit-service.js";
import { DomainError, EnvironmentService } from "../src/services/environment-service.js";

const actor: AuthenticatedUser = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Dev User",
  email: "dev@example.local",
  role: "DEVELOPER",
  status: "ACTIVE",
};

function createMockPool(options?: { existingSlugRows?: Array<{ id: string }> }) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("INSERT INTO projects")) {
      return {
        rowCount: 1,
        rows: [{ id: "22222222-2222-4222-8222-222222222222", owner_user_id: actor.id }],
      };
    }
    if (sql.includes("FROM environment_profiles")) {
      return {
        rowCount: 1,
        rows: [{ id: "ubuntu-24.04-dind", is_enabled: true }],
      };
    }
    if (sql.includes("FROM environments WHERE slug = $1 AND state <> 'DELETED'")) {
      const rows = options?.existingSlugRows ?? [];
      return { rowCount: rows.length, rows };
    }
    if (sql.includes("INSERT INTO environments")) {
      return {
        rowCount: 1,
        rows: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            slug: params?.[0],
            owner_user_id: params?.[1],
            project_id: params?.[2],
            profile_id: params?.[3],
            docker_container_name: params?.[4],
            state: "REQUESTED",
            requested_cpu: String(params?.[5]),
            requested_memory_bytes: params?.[6],
            requested_storage_bytes: params?.[7],
            failure_code: null,
            failure_message: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            deleted_at: null,
          },
        ],
      };
    }
    return { rowCount: 0, rows: [] };
  });

  return { query } as unknown as Pool;
}

describe("Container naming on environment request", () => {
  const auditService = { record: vi.fn(async () => undefined) } as unknown as AuditService;
  const dockerAdapter = {} as DockerHostAdapter;

  it("generates a random slug and container name when name is omitted", async () => {
    const pool = createMockPool();
    const service = new EnvironmentService(pool, dockerAdapter, auditService);

    const { environment } = await service.requestEnvironment(actor, {
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 1024,
      storageGb: 10,
    });

    expect(environment.slug).toMatch(/^e[0-9a-f]{10}$/);
    expect(environment.docker_container_name).toBe(`ojiver-env-${environment.slug}`);
  });

  it("uses the requested custom name when provided", async () => {
    const pool = createMockPool();
    const service = new EnvironmentService(pool, dockerAdapter, auditService);

    const { environment } = await service.requestEnvironment(actor, {
      profileId: "ubuntu-24.04-dind",
      name: "  My-Ubuntu-Dev  ",
      cpuCores: 1,
      memoryMb: 1024,
      storageGb: 10,
    });

    expect(environment.slug).toBe("my-ubuntu-dev");
    expect(environment.docker_container_name).toBe("ojiver-env-my-ubuntu-dev");
  });

  it("rejects duplicate active custom container names with 409", async () => {
    const pool = createMockPool({
      existingSlugRows: [{ id: "44444444-4444-4444-8444-444444444444" }],
    });
    const service = new EnvironmentService(pool, dockerAdapter, auditService);

    await expect(
      service.requestEnvironment(actor, {
        profileId: "ubuntu-24.04-dind",
        name: "my-ubuntu-dev",
        cpuCores: 1,
        memoryMb: 1024,
        storageGb: 10,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONTAINER_NAME_TAKEN",
    } satisfies Partial<DomainError>);
  });

  it("validates custom container name in POST /environments route", async () => {
    const pool = createMockPool();
    const service = new EnvironmentService(pool, dockerAdapter, auditService);
    const router = createEnvironmentRoutes(service);

    const badRes = await router.request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "-bad!",
        cpuCores: 1,
        memoryMb: 1024,
        storageGb: 10,
      }),
    });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { error: string; message: string };
    expect(badJson.error).toBe("VALIDATION_ERROR");
    expect(badJson.message).toContain("3-42 lowercase letters");
  });

  it("supports explicit future expiresAt and rejects past expiry dates", async () => {
    const pool = createMockPool();
    const service = new EnvironmentService(pool, dockerAdapter, auditService);
    const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();

    await service.requestEnvironment(actor, {
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 1024,
      storageGb: 10,
      expiresAt: futureIso,
    });

    const insertCall = (pool.query as ReturnType<typeof vi.fn>).mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO environments"),
    );
    expect(insertCall?.[1]?.[8]).toBeNull();
    expect(insertCall?.[1]?.[9]).toBe(futureIso);

    await expect(
      service.requestEnvironment(actor, {
        profileId: "ubuntu-24.04-dind",
        cpuCores: 1,
        memoryMb: 1024,
        storageGb: 10,
        expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    } satisfies Partial<DomainError>);
  });
});
