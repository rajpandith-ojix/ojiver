import Docker from "dockerode";
import { afterAll, describe, expect, it } from "vitest";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";

const SUFFIX = Date.now().toString().slice(-6);
const ENV_A = `porta-${SUFFIX}`;
const ENV_B = `portb-${SUFFIX}`;
const GATEWAY_NAME = `ojiver-poc-gw-${SUFFIX}`;
const GATEWAY_HOST_PORT = 18080 + (Number(SUFFIX) % 1000);

describe("OJ-006: Two environments using the same internal port (3000)", () => {
  const adapter = new DockerHostAdapter();
  const docker = new Docker(DockerHostAdapter.defaultDockerOptions());

  afterAll(async () => {
    await docker
      .getContainer(GATEWAY_NAME)
      .remove({ force: true })
      .catch(() => undefined);
    await adapter.removeEnvironment(ENV_A).catch(() => undefined);
    await adapter.removeEnvironment(ENV_B).catch(() => undefined);
  });

  it(
    "routes both environments on internal port 3000 to separate path routes without collision",
    async () => {
      await Promise.all([
        adapter.createEnvironment({
          environmentId: ENV_A,
          developerId: "dev-alice",
          projectId: "proj-a",
          imageProfile: "ubuntu-24.04-dind",
          cpuCores: 1,
          memoryMb: 768,
        }),
        adapter.createEnvironment({
          environmentId: ENV_B,
          developerId: "dev-bob",
          projectId: "proj-b",
          imageProfile: "ubuntu-24.04-dind",
          cpuCores: 1,
          memoryMb: 768,
        }),
      ]);

      await Promise.all([
        adapter.startEnvironment(ENV_A),
        adapter.startEnvironment(ENV_B),
      ]);

      await Promise.all([
        adapter.waitForHealthy(ENV_A, 45_000, 1_500),
        adapter.waitForHealthy(ENV_B, 45_000, 1_500),
      ]);

      // Start an HTTP app on internal port 3000 inside BOTH environments
      const startApp = async (envId: string, body: string) => {
        const cmd = [
          "mkdir -p /home/dev/app",
          `printf '${body}\\n' > /home/dev/app/index.html`,
          "docker run -d --name app3000 -p 3000:3000 -v /home/dev/app:/www:ro busybox:1.37 httpd -f -p 3000 -h /www",
        ].join(" && ");
        const res = await adapter.execInEnvironment(
          envId,
          ["bash", "-lc", cmd],
          "dev",
        );
        expect(res.exitCode).toBe(0);
      };

      await Promise.all([
        startApp(ENV_A, "Response from ENV_A"),
        startApp(ENV_B, "Response from ENV_B"),
      ]);

      // Pull caddy:2.9-alpine if not present, then launch a PoC Caddy gateway attached to both env networks
      await new Promise<void>((resolve, reject) => {
        docker.pull("caddy:2.9-alpine", (err: unknown, stream: NodeJS.ReadableStream) => {
          if (err) return reject(err);
          docker.modem.followProgress(stream, (followErr: unknown) =>
            followErr ? reject(followErr) : resolve(),
          );
        });
      });

      const caddyfile = [
        ":80 {",
        `  handle_path /env/${ENV_A}/* {`,
        `    reverse_proxy ${DockerHostAdapter.containerName(ENV_A)}:3000`,
        "  }",
        `  handle_path /env/${ENV_B}/* {`,
        `    reverse_proxy ${DockerHostAdapter.containerName(ENV_B)}:3000`,
        "  }",
        "}",
      ].join("\n");

      const gwContainer = await docker.createContainer({
        name: GATEWAY_NAME,
        Image: "caddy:2.9-alpine",
        Cmd: [
          "sh",
          "-c",
          `cat <<'EOF' > /etc/caddy/Caddyfile\n${caddyfile}\nEOF\ncaddy run --config /etc/caddy/Caddyfile`,
        ],
        HostConfig: {
          PortBindings: {
            "80/tcp": [{ HostPort: String(GATEWAY_HOST_PORT) }],
          },
          NetworkMode: DockerHostAdapter.networkName(ENV_A),
        },
      });

      await docker
        .getNetwork(DockerHostAdapter.networkName(ENV_B))
        .connect({ Container: gwContainer.id });
      await gwContainer.start();

      // Poll gateway until Caddy responds on both routes
      const fetchRoute = async (path: string): Promise<string> => {
        const url = `http://127.0.0.1:${GATEWAY_HOST_PORT}${path}`;
        for (let i = 0; i < 15; i++) {
          try {
            const res = await fetch(url);
            if (res.ok) {
              return (await res.text()).trim();
            }
          } catch {
            // retry while Caddy starts
          }
          await new Promise((r) => setTimeout(r, 500));
        }
        throw new Error(`Timed out fetching ${url}`);
      };

      const [respA, respB] = await Promise.all([
        fetchRoute(`/env/${ENV_A}/`),
        fetchRoute(`/env/${ENV_B}/`),
      ]);

      expect(respA).toBe("Response from ENV_A");
      expect(respB).toBe("Response from ENV_B");
    },
    120_000,
  );
});
