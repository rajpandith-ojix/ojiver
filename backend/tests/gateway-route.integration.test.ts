import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { createApp } from "../src/app.js";
import { runMigrations } from "../src/db/migrate.js";
import { createPool } from "../src/db/pool.js";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

describe("OJ-010: Gateway and dynamic route manager", () => {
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

  it("registers a Caddy route for a READY environment, serves traffic, and removes it", async () => {
    const { app, authService, envService } = createApp({
      pool,
      dockerAdapter,
      jwtSecret: "test-secret",
    });

    const alice = await authService.createUser({
      displayName: "Alice Route",
      email: `alice-route-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    const bob = await authService.createUser({
      displayName: "Bob Route",
      email: `bob-route-${suffix}@example.local`,
      password: "Password123!",
      role: "DEVELOPER",
    });
    createdUserIds.push(alice.id, bob.id);

    const projRes = await pool.query<{ id: string }>(
      "INSERT INTO projects (owner_user_id, name) VALUES ($1, $2) RETURNING id",
      [alice.id, `route-proj-${suffix}`],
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

    await envService.provisionEnvironment(environment.id);

    // Run sample HTTP app inside the environment on port 3000
    const appCmd = [
      "mkdir -p /home/dev/gwapp",
      "printf 'Hello via Caddy Gateway\\n' > /home/dev/gwapp/index.html",
      "docker run -d --name gwapp -p 3000:3000 -v /home/dev/gwapp:/www:ro busybox:1.37 httpd -f -p 3000 -h /www",
    ].join(" && ");
    const execRes = await dockerAdapter.execInEnvironment(
      environment.slug,
      ["bash", "-lc", appCmd],
      "dev",
    );
    expect(execRes.exitCode).toBe(0);

    const login = async (email: string) => {
      const res = await app.request("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "Password123!" }),
      });
      return ((await res.json()) as { token: string }).token;
    };

    const aliceToken = await login(alice.email);
    const bobToken = await login(bob.email);

    // Bob cannot register a route on Alice's environment
    const bobReg = await app.request(
      `/api/v1/environments/${environment.id}/routes`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({ appName: "web", internalPort: 3000 }),
      },
    );
    expect(bobReg.status).toBe(403);

    // Alice registers the route
    const aliceReg = await app.request(
      `/api/v1/environments/${environment.id}/routes`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({ appName: "web", internalPort: 3000 }),
      },
    );
    expect(aliceReg.status).toBe(201);
    const { route } = (await aliceReg.json()) as {
      route: { id: string; path_prefix: string };
    };

    // Fetch through Caddy gateway on 127.0.0.1:18080
    const gatewayUrl = `http://127.0.0.1:18080${route.path_prefix}/`;
    const gwRes = await fetch(gatewayUrl);
    expect(gwRes.status).toBe(200);
    expect((await gwRes.text()).trim()).toBe("Hello via Caddy Gateway");

    // Remove route and verify traffic is no longer routed
    const delRes = await app.request(`/api/v1/routes/${route.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    expect(delRes.status).toBe(200);

    const afterDel = await fetch(gatewayUrl);
    expect([404, 502]).toContain(afterDel.status);
  }, 60_000);
});
