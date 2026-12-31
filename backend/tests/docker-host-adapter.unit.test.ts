import { describe, expect, it, vi } from "vitest";
import type Docker from "dockerode";
import { DockerHostAdapter } from "../src/docker/docker-host-adapter.js";
import { CreateEnvironmentSpecSchema } from "../src/docker/types.js";

describe("CreateEnvironmentSpecSchema", () => {
  it("accepts valid allowlisted environment spec", () => {
    const parsed = CreateEnvironmentSpecSchema.parse({
      environmentId: "env-001",
      developerId: "dev-alice",
      projectId: "proj-alpha",
      imageProfile: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 1024,
    });

    expect(parsed.imageProfile).toBe("ubuntu-24.04-dind");
    expect(parsed.memoryMb).toBe(1024);
  });

  it("rejects non-allowlisted image profiles", () => {
    expect(() =>
      CreateEnvironmentSpecSchema.parse({
        environmentId: "env-001",
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu:latest",
      }),
    ).toThrow();
  });

  it("rejects out-of-bounds memory or CPU requests", () => {
    expect(() =>
      CreateEnvironmentSpecSchema.parse({
        environmentId: "env-001",
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu-24.04-dind",
        memoryMb: 16384,
      }),
    ).toThrow();

    expect(() =>
      CreateEnvironmentSpecSchema.parse({
        environmentId: "env-001",
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu-24.04-dind",
        cpuCores: 16,
      }),
    ).toThrow();
  });

  it("rejects malformed identifiers", () => {
    expect(() =>
      CreateEnvironmentSpecSchema.parse({
        environmentId: "../bad-id",
        developerId: "dev-alice",
        projectId: "proj-alpha",
        imageProfile: "ubuntu-24.04-dind",
      }),
    ).toThrow();
  });
});

describe("DockerHostAdapter ownership & socket guardrails", () => {
  it("refuses to inspect, stop, or remove a container lacking Ojiver labels", async () => {
    const fakeContainer = {
      inspect: vi.fn().mockResolvedValue({
        Id: "unmanaged-123",
        Name: "/ojiver-env-env-999",
        Config: { Labels: {} },
        State: { Status: "running", Running: true },
        Mounts: [],
        Created: "2026-12-31T00:00:00Z",
      }),
      stop: vi.fn(),
      remove: vi.fn(),
    };

    const fakeDocker = {
      getContainer: vi.fn().mockReturnValue(fakeContainer),
    } as unknown as Docker;

    const adapter = new DockerHostAdapter({ dockerClient: fakeDocker });

    await expect(adapter.inspectEnvironment("env-999")).rejects.toThrow(
      /not managed by Ojiver/,
    );
    await expect(adapter.stopEnvironment("env-999")).rejects.toThrow(
      /not managed by Ojiver/,
    );
    await expect(adapter.removeEnvironment("env-999")).rejects.toThrow(
      /not managed by Ojiver/,
    );
    expect(fakeContainer.stop).not.toHaveBeenCalled();
    expect(fakeContainer.remove).not.toHaveBeenCalled();
  });

  it("never binds host docker socket when creating an environment", async () => {
    const createContainer = vi.fn().mockResolvedValue({});
    const fakeDocker = {
      getNetwork: vi.fn().mockReturnValue({
        inspect: vi.fn().mockRejectedValue(new Error("not found")),
      }),
      createNetwork: vi.fn().mockResolvedValue({}),
      getVolume: vi.fn().mockReturnValue({
        inspect: vi.fn().mockRejectedValue(new Error("not found")),
      }),
      createVolume: vi.fn().mockResolvedValue({}),
      createContainer,
      getContainer: vi.fn().mockReturnValue({
        inspect: vi.fn().mockResolvedValue({
          Id: "cid-1",
          Name: "/ojiver-env-env-001",
          Config: {
            Labels: {
              "ojiver.managed": "true",
              "ojiver.environment_id": "env-001",
            },
          },
          State: { Status: "created", Running: false },
          Mounts: [
            {
              Source: "ojiver-vol-env-001",
              Destination: "/var/lib/docker",
              Type: "volume",
            },
          ],
          Created: "2026-12-31T00:00:00Z",
        }),
      }),
    } as unknown as Docker;

    const adapter = new DockerHostAdapter({ dockerClient: fakeDocker });
    await adapter.createEnvironment({
      environmentId: "env-001",
      developerId: "dev-alice",
      projectId: "proj-alpha",
      imageProfile: "ubuntu-24.04-dind",
      cpuCores: 1,
      memoryMb: 1024,
    });

    expect(createContainer).toHaveBeenCalledTimes(1);
    const callArg = createContainer.mock.calls[0]?.[0] as {
      HostConfig: { Binds: string[] };
    };
    const binds = callArg.HostConfig.Binds;
    expect(binds).toEqual(["ojiver-vol-env-001:/var/lib/docker"]);
    expect(binds.some((b) => b.includes("docker.sock") || b.includes("pipe"))).toBe(
      false,
    );
  });
});
