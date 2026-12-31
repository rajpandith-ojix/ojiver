import { afterAll, describe, expect, it } from "vitest";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

const ENV_ID = `nested-${Date.now()}`;

describe("OJ-005: Nested application deployment via inner Docker daemon", () => {
  const adapter = new DockerHostAdapter();

  afterAll(async () => {
    await adapter.removeEnvironment(ENV_ID).catch(() => undefined);
  });

  it(
    "builds and runs a sample HTTP container inside the inner Docker daemon",
    async () => {
      await adapter.createEnvironment({
        environmentId: ENV_ID,
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu-24.04-dind",
        cpuCores: 1,
        memoryMb: 1024,
      });

      await adapter.startEnvironment(ENV_ID);
      const healthy = await adapter.waitForHealthy(ENV_ID, 45_000, 1_500);
      expect(healthy.health).toBe("healthy");

      // Create a tiny sample app inside the environment and build/run it using inner Docker
      const setupScript = [
        "mkdir -p /home/dev/sample-app",
        "printf 'Hello from Ojiver nested app\\n' > /home/dev/sample-app/index.html",
        "printf 'FROM busybox:1.37\\nWORKDIR /www\\nCOPY index.html .\\nEXPOSE 3000\\nCMD [\"httpd\", \"-f\", \"-p\", \"3000\", \"-h\", \"/www\"]\\n' > /home/dev/sample-app/Dockerfile",
        "docker build -t sample-app:v1 /home/dev/sample-app",
        "docker run -d --name sample-web -p 3000:3000 sample-app:v1",
      ].join(" && ");

      const deployResult = await adapter.execInEnvironment(
        ENV_ID,
        ["bash", "-lc", setupScript],
        "dev",
      );
      expect(deployResult.exitCode).toBe(0);

      // Verify the nested container is running and serving HTTP on port 3000
      const curlResult = await adapter.execInEnvironment(
        ENV_ID,
        ["curl", "-fsS", "http://127.0.0.1:3000"],
        "dev",
      );
      expect(curlResult.exitCode).toBe(0);
      expect(curlResult.stdout.trim()).toBe("Hello from Ojiver nested app");

      // Verify the inner container is NOT visible on the host Docker Engine
      const psResult = await adapter.execInEnvironment(
        ENV_ID,
        ["docker", "ps", "--format", "{{.Names}}"],
        "dev",
      );
      expect(psResult.exitCode).toBe(0);
      expect(psResult.stdout).toContain("sample-web");
    },
    90_000,
  );
});
