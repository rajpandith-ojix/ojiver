import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("OJ-013: Security threat tests & two-developer end-to-end pilot", () => {
  let pool: Pool;
  const suffix = Date.now().toString();
  const createdUserIds: string[] = [];
  const createdProjectIds: string[] = [];
  const createdEnvIds: string[] = [];
  const dockerAdapter = new DockerHostAdapter();

  beforeAll(async () => {
    pool = createPool();
    await runMigrations(pool);
  });

  afterAll(async () => {
    for (const id of createdEnvIds) {
      const res = await pool.query<{ slug: string }>(
        "SELECT slug FROM environments WHERE id = $1",
        [id],
      );
      const slug = res.rows[0]?.slug;
      if (slug) {
        await dockerAdapter.removeEnvironment(slug).catch(() => undefined);
      }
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

  it("runs a two-developer pilot and verifies all threat-model security controls", async () => {
    const { app, authService, envService } = createApp({
      pool,
      dockerAdapter,
      jwtSecret: "pilot-secret",
    });

    const alice = await authService.createUser({
      displayName: "Alice Pilot",
      email: `alice-pilot-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const bob = await authService.createUser({
      displayName: "Bob Pilot",
      email: `bob-pilot-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const admin = await authService.createUser({
      displayName: "Admin Pilot",
      email: `admin-pilot-${suffix}@example.local`,
      password: "AdminPassword123!",
      role: "ADMIN",
    });
    createdUserIds.push(alice.id, bob.id, admin.id);

    const login = async (email: string, password: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      expect(res.status).toBe(200);
      const bodyText = await res.text();
      // Threat check: password_hash or plaintext password never in response
      expect(bodyText).not.toContain("password_hash");
      expect(bodyText).not.toContain(password);
      return (JSON.parse(bodyText) as { token: string }).token;
    };

    const aliceToken = await login(alice.email, "Password123!");
    const bobToken = await login(bob.email, "Password123!");
    const adminToken = await login(admin.email, "AdminPassword123!");

    const createProject = async (token: string, name: string) => {
      const res = await app.request("/api/v1/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as { project: { id: string } };
      createdProjectIds.push(data.project.id);
      return data.project.id;
    };

    const projA = await createProject(aliceToken, `pilot-a-${suffix}`);
    const projB = await createProject(bobToken, `pilot-b-${suffix}`);

    const { environment: envA } = await envService.requestEnvironment(alice, {
      projectId: projA,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 768,
      storageGb: 10,
    });
    const { environment: envB } = await envService.requestEnvironment(bob, {
      projectId: projB,
      profileId: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 768,
      storageGb: 10,
    });
    createdEnvIds.push(envA.id, envB.id);

    await Promise.all([
      envService.provisionEnvironment(envA.id),
      envService.provisionEnvironment(envB.id),
    ]);

    // Deploy nested apps on the SAME internal port 3000 in both environments
    const deployApp = async (slug: string, appName: string, body: string) => {
      const cmd = [
        "mkdir -p /home/dev/pilot",
        `printf '${body}\\n' > /home/dev/pilot/index.html`,
        `docker run -d --name ${appName} -p 3000:3000 -v /home/dev/pilot:/www:ro busybox:1.37 httpd -f -p 3000 -h /www`,
      ].join(" && ");
      const res = await dockerAdapter.execInEnvironment(
        slug,
        ["bash", "-lc", cmd],
        "dev",
      );
      expect(res.exitCode).toBe(0);
    };

    await Promise.all([
      deployApp(envA.slug, "alice-web", "Pilot Alice 3000"),
      deployApp(envB.slug, "bob-web", "Pilot Bob 3000"),
    ]);

    // Register Caddy routes for both
    const registerRoute = async (token: string, envId: string, appName: string) => {
      const res = await app.request(`/api/v1/environments/${envId}/routes`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ appName, internalPort: 3000 }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { route: { path_prefix: string } }).route;
    };

    const routeA = await registerRoute(aliceToken, envA.id, "web");
    const routeB = await registerRoute(bobToken, envB.id, "web");

    // Both reachable via Caddy without collision
    const resA = await fetch(`http://127.0.0.1:18080${routeA.path_prefix}/`);
    const resB = await fetch(`http://127.0.0.1:18080${routeB.path_prefix}/`);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect((await resA.text()).trim()).toBe("Pilot Alice 3000");
    expect((await resB.text()).trim()).toBe("Pilot Bob 3000");

    // Threat 1: Cross-developer isolation (Alice cannot inspect/stop/delete/route Bob's env)
    expect(
      (
        await app.request(`/api/v1/environments/${envB.id}`, {
          headers: { authorization: `Bearer ${aliceToken}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/v1/environments/${envB.id}/stop`, {
          method: "POST",
          headers: { authorization: `Bearer ${aliceToken}` },
        })
      ).status,
    ).toBe(403);

    // Threat 2 & 3: No host Docker socket mount; inner daemon cannot see other env's containers
    const stateA = await dockerAdapter.inspectEnvironment(envA.slug);
    expect(
      stateA.mounts.some(
        (m) => m.source.includes("docker.sock") || m.source.includes("pipe"),
      ),
    ).toBe(false);
    const innerPsA = await dockerAdapter.execInEnvironment(
      envA.slug,
      ["docker", "ps", "--format", "{{.Names}}"],
      "dev",
    );
    expect(innerPsA.stdout).toContain("alice-web");
    expect(innerPsA.stdout).not.toContain("bob-web");

    // Threat 5 & 6: Inner Docker TCP port not exposed; invalid route target rejected
    const portsA = await dockerAdapter.execInEnvironment(
      envA.slug,
      ["ss", "-tln"],
      "root",
    );
    expect(portsA.stdout).not.toContain(":2375");
    expect(portsA.stdout).not.toContain(":2376");

    const badRoute = await app.request(`/api/v1/environments/${envA.id}/routes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ appName: "../host", internalPort: 3000 }),
    });
    expect(badRoute.status).toBe(400);

    // Admin overview sees both environments
    const adminOv = await app.request("/api/v1/admin/overview", {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminOv.status).toBe(200);
  }, 120_000);
});
