import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";

describe("OJ-008: Authentication and cross-developer ownership authorization", () => {
  let pool: Pool;
  const suffix = Date.now().toString();
  const createdUserIds: string[] = [];
  const createdProjectIds: string[] = [];

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    for (const id of createdProjectIds) {
      await pool.query("DELETE FROM projects WHERE id = $1", [id]);
    }
    for (const id of createdUserIds) {
      await pool.query("DELETE FROM users WHERE id = $1", [id]);
    }
    await pool.end();
  });

  it("enforces login, role checks, and cross-developer project ownership", async () => {
    const { app, authService } = createApp({ pool, jwtSecret: "test-secret" });

    const alice = await authService.createUser({
      displayName: "Alice",
      email: `alice-auth-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const bob = await authService.createUser({
      displayName: "Bob",
      email: `bob-auth-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const admin = await authService.createUser({
      displayName: "Admin",
      email: `admin-auth-${suffix}@example.local`,
      password: "AdminPassword123!",
      role: "ADMIN",
    });
    createdUserIds.push(alice.id, bob.id, admin.id);

    // Unauthenticated request -> 401
    const unauthRes = await app.request("/api/v1/projects");
    expect(unauthRes.status).toBe(401);

    // Bad password -> 401
    const badLogin = await app.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: alice.email, password: "wrong" }),
    });
    expect(badLogin.status).toBe(401);

    const loginAs = async (email: string, password: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { token: string };
      return data.token;
    };

    const aliceToken = await loginAs(alice.email, "Password123!");
    const bobToken = await loginAs(bob.email, "Password123!");
    const adminToken = await loginAs(admin.email, "AdminPassword123!");

    // Alice creates a project
    const createProj = await app.request("/api/v1/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ name: `alice-proj-${suffix}` }),
    });
    expect(createProj.status).toBe(201);
    const { project } = (await createProj.json()) as { project: { id: string } };
    createdProjectIds.push(project.id);

    // Bob cannot GET or PATCH Alice's project
    const bobGet = await app.request(`/api/v1/projects/${project.id}`, {
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(bobGet.status).toBe(403);

    const bobPatch = await app.request(`/api/v1/projects/${project.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ name: "hijacked" }),
    });
    expect(bobPatch.status).toBe(403);

    // Bob's list does not include Alice's project
    const bobList = await app.request("/api/v1/projects", {
      headers: { authorization: `Bearer ${bobToken}` },
    });
    expect(bobList.status).toBe(200);
    const bobData = (await bobList.json()) as { projects: Array<{ id: string }> };
    expect(bobData.projects.some((p) => p.id === project.id)).toBe(false);

    // Developer cannot access admin endpoints
    const aliceAdmin = await app.request("/api/v1/admin/audit-events", {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    expect(aliceAdmin.status).toBe(403);

    // Admin can inspect Alice's project and audit events
    const adminGet = await app.request(`/api/v1/projects/${project.id}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminGet.status).toBe(200);

    const adminAudit = await app.request("/api/v1/admin/audit-events", {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminAudit.status).toBe(200);
  });
});
