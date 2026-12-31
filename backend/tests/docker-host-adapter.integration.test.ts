import { afterAll, describe, expect, it } from "vitest";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

const ENV_ID = `test-${Date.now()}`;

describe("DockerHostAdapter integration (real host Docker Engine)", () => {
  const adapter = new DockerHostAdapter();

  afterAll(async () => {
    await adapter.removeEnvironment(ENV_ID).catch(() => undefined);
  });

  it(
    "creates, starts, waits for healthy, inspects, executes inner docker, stops, and removes an environment",
    async () => {
      await adapter.ping();

      const created = await adapter.createEnvironment({
        environmentId: ENV_ID,
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu-24.04-dind",
        cpuCores: 1,
        memoryMb: 1024,
      });

      expect(created.running).toBe(false);
      expect(created.labels["ojiver.managed"]).toBe("true");
      expect(created.labels["ojiver.environment_id"]).toBe(ENV_ID);
      expect(
        created.mounts.some(
          (m) =>
            m.destination === "/var/lib/docker" &&
            m.type === "volume",
        ),
      ).toBe(true);
      expect(
        created.mounts.some(
          (m) =>
            m.source.includes("docker.sock") || m.source.includes("pipe"),
        ),
      ).toBe(false);

      await adapter.startEnvironment(ENV_ID);
      const healthy = await adapter.waitForHealthy(ENV_ID, 45_000, 1_500);
      expect(healthy.running).toBe(true);
      expect(healthy.health).toBe("healthy");

      // Verify inner Docker daemon works as dev user
      const execResult = await adapter.execInEnvironment(
        ENV_ID,
        ["docker", "info", "--format", "{{.ServerVersion}}"],
        "dev",
      );
      expect(execResult.exitCode).toBe(0);
      expect(execResult.stdout.trim()).not.toBe("");

      const stopped = await adapter.stopEnvironment(ENV_ID);
      expect(stopped.running).toBe(false);

      await adapter.removeEnvironment(ENV_ID);
      await expect(adapter.inspectEnvironment(ENV_ID)).rejects.toThrow();
    },
    60_000,
  );
});
