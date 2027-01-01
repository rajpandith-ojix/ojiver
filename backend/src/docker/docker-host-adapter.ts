import Docker from "dockerode";
import { statfs } from "node:fs/promises";
import os from "node:os";
import { PassThrough } from "node:stream";
import {
  CreateEnvironmentSpecSchema,
  IMAGE_PROFILE_ALLOWLIST,
  type CreateEnvironmentSpec,
  type EnvironmentHealthStatus,
  type EnvironmentRuntimeState,
  type ExecOptions,
  type ExecResult,
} from "./types.js";

export const OJIVER_MANAGED_LABEL = "ojiver.managed";
export const OJIVER_ENV_ID_LABEL = "ojiver.environment_id";
export const OJIVER_DEV_ID_LABEL = "ojiver.developer_id";
export const OJIVER_PROJECT_ID_LABEL = "ojiver.project_id";
export const OJIVER_PROFILE_LABEL = "ojiver.image_profile";

export interface DockerHostAdapterOptions {
  /** Explicit Dockerode options; defaults to platform-appropriate local socket/pipe. */
  dockerOptions?: Docker.DockerOptions;
  /** Optional injected Dockerode instance for unit testing. */
  dockerClient?: Docker;
}

export interface EngineCapacityInfo {
  cpuCores: number;
  memoryBytes: number;
  diskBytes: number;
  infraCpuCores: number;
  infraMemoryBytes: number;
  infraDiskBytes: number;
}

/**
 * Trusted host-side Docker Engine adapter.
 * Only this adapter may communicate with the host Docker Engine.
 */
export class DockerHostAdapter {
  private readonly docker: Docker;
  private cachedCapacity: { value: EngineCapacityInfo; expiresAt: number } | null = null;

  constructor(options: DockerHostAdapterOptions = {}) {
    if (options.dockerClient) {
      this.docker = options.dockerClient;
    } else if (options.dockerOptions) {
      this.docker = new Docker(options.dockerOptions);
    } else {
      this.docker = new Docker(DockerHostAdapter.defaultDockerOptions());
    }
  }

  static defaultDockerOptions(): Docker.DockerOptions {
    if (process.env.DOCKER_HOST) {
      return {};
    }
    if (process.platform === "win32") {
      return { socketPath: "//./pipe/dockerDesktopLinuxEngine" };
    }
    return { socketPath: "/var/run/docker.sock" };
  }

  static containerName(environmentId: string): string {
    return `ojiver-env-${environmentId}`;
  }

  static networkName(environmentId: string): string {
    return `ojiver-net-${environmentId}`;
  }

  static volumeName(environmentId: string): string {
    return `ojiver-vol-${environmentId}`;
  }

  async ping(): Promise<void> {
    await this.docker.ping();
  }

  /**
   * Inspect Docker Engine capacity (NCPU, MemTotal), host disk size, and
   * running Ojiver infrastructure footprint (cached briefly to keep status fast).
   */
  async getEngineCapacity(): Promise<EngineCapacityInfo> {
    if (this.cachedCapacity && Date.now() < this.cachedCapacity.expiresAt) {
      return this.cachedCapacity.value;
    }

    let cpuCores = os.cpus().length || 1;
    let memoryBytes = os.totalmem();

    try {
      const info = (await this.docker.info()) as {
        NCPU?: number;
        MemTotal?: number;
      };
      if (typeof info.NCPU === "number" && info.NCPU > 0) {
        cpuCores = info.NCPU;
      }
      if (typeof info.MemTotal === "number" && info.MemTotal > 0) {
        memoryBytes = info.MemTotal;
      }
    } catch {
      // Fall back to OS-reported capacity if Docker info is unavailable
    }

    let diskBytes = 50 * 1024 * 1024 * 1024;
    try {
      const fsStats = await statfs(process.cwd());
      const total = Number(fsStats.blocks) * Number(fsStats.bsize);
      if (Number.isFinite(total) && total > 0) {
        diskBytes = total;
      }
    } catch {
      // Fallback if statfs is unsupported
    }

    // Measure Ojiver control-plane RSS + non-environment ojiver-* infra containers
    let infraMemoryBytes = process.memoryUsage().rss;
    let infraCpuCores = 0.1;
    const infraDiskBytes = 0;

    try {
      const running = await this.docker.listContainers({
        filters: { status: ["running"] },
      });
      const infraContainers = running.filter((c) =>
        (c.Names ?? []).some(
          (name) =>
            name.startsWith("/ojiver-") && !name.startsWith("/ojiver-env-"),
        ),
      );

      const statsList = await Promise.all(
        infraContainers.map(async (c) => {
          try {
            const stats = (await this.docker
              .getContainer(c.Id)
              .stats({ stream: false })) as {
              memory_stats?: { usage?: number };
              cpu_stats?: {
                cpu_usage?: { total_usage?: number };
                system_cpu_usage?: number;
                online_cpus?: number;
              };
              precpu_stats?: {
                cpu_usage?: { total_usage?: number };
                system_cpu_usage?: number;
              };
            };
            const mem = stats.memory_stats?.usage ?? 0;
            const cpuDelta =
              (stats.cpu_stats?.cpu_usage?.total_usage ?? 0) -
              (stats.precpu_stats?.cpu_usage?.total_usage ?? 0);
            const sysDelta =
              (stats.cpu_stats?.system_cpu_usage ?? 0) -
              (stats.precpu_stats?.system_cpu_usage ?? 0);
            const onlineCpus = stats.cpu_stats?.online_cpus ?? cpuCores;
            const cpu =
              sysDelta > 0 && cpuDelta > 0
                ? (cpuDelta / sysDelta) * onlineCpus
                : 0;
            return { mem, cpu };
          } catch {
            return { mem: 0, cpu: 0 };
          }
        }),
      );

      for (const s of statsList) {
        infraMemoryBytes += s.mem;
        infraCpuCores += s.cpu;
      }
    } catch {
      // Ignore infra container stats errors if Docker is unavailable
    }

    const value: EngineCapacityInfo = {
      cpuCores,
      memoryBytes,
      diskBytes,
      infraCpuCores: Number(infraCpuCores.toFixed(2)),
      infraMemoryBytes,
      infraDiskBytes,
    };

    this.cachedCapacity = {
      value,
      expiresAt: Date.now() + 10_000,
    };
    return value;
  }

  /**
   * Create a dedicated network, dedicated inner-Docker volume, and privileged DinD container.
   * Never mounts the host Docker socket.
   */
  async createEnvironment(
    rawSpec: CreateEnvironmentSpec,
  ): Promise<EnvironmentRuntimeState> {
    const spec = CreateEnvironmentSpecSchema.parse(rawSpec);
    const image = IMAGE_PROFILE_ALLOWLIST[spec.imageProfile];
    const containerName = DockerHostAdapter.containerName(spec.environmentId);
    const networkName = DockerHostAdapter.networkName(spec.environmentId);
    const volumeName = DockerHostAdapter.volumeName(spec.environmentId);

    const labels: Record<string, string> = {
      [OJIVER_MANAGED_LABEL]: "true",
      [OJIVER_ENV_ID_LABEL]: spec.environmentId,
      [OJIVER_DEV_ID_LABEL]: spec.developerId,
      [OJIVER_PROJECT_ID_LABEL]: spec.projectId,
      [OJIVER_PROFILE_LABEL]: spec.imageProfile,
    };

    let createdNetwork = false;
    let createdVolume = false;

    try {
      await this.ensureNetwork(networkName, labels);
      createdNetwork = true;

      await this.ensureVolume(volumeName, labels);
      createdVolume = true;

      const envVars: string[] = [];
      if (spec.sshPublicKey) {
        envVars.push(`OJIVER_SSH_PUBLIC_KEY=${spec.sshPublicKey}`);
      }

      await this.docker.createContainer({
        name: containerName,
        Image: image,
        Env: envVars,
        Labels: labels,
        ...(spec.sshHostPort ? { ExposedPorts: { "22/tcp": {} } } : {}),
        HostConfig: {
          // Standard privileged DinD per ADR-001 & ADR-004 (trusted team MVP).
          Privileged: true,
          Memory: spec.memoryMb * 1024 * 1024,
          NanoCpus: Math.round(spec.cpuCores * 1_000_000_000),
          Binds: [`${volumeName}:/var/lib/docker`],
          ...(spec.sshHostPort
            ? {
                PortBindings: {
                  "22/tcp": [{ HostIp: "0.0.0.0", HostPort: String(spec.sshHostPort) }],
                },
              }
            : {}),
          NetworkMode: networkName,
          RestartPolicy: { Name: "unless-stopped" },
        },
      });

      return await this.inspectEnvironment(spec.environmentId);
    } catch (error) {
      // Compensating cleanup on partial creation failure
      if (createdVolume) {
        await this.safeRemoveVolume(volumeName).catch(() => undefined);
      }
      if (createdNetwork) {
        await this.safeRemoveNetwork(networkName).catch(() => undefined);
      }
      throw error;
    }
  }

  async startEnvironment(environmentId: string): Promise<EnvironmentRuntimeState> {
    const container = await this.getVerifiedManagedContainer(environmentId);
    const info = await container.inspect();
    if (!info.State.Running) {
      await container.start();
    }
    return await this.inspectEnvironment(environmentId);
  }

  async inspectEnvironment(environmentId: string): Promise<EnvironmentRuntimeState> {
    const container = await this.getVerifiedManagedContainer(environmentId);
    const info = await container.inspect();
    const healthRaw = info.State.Health?.Status ?? "none";
    const health: EnvironmentHealthStatus =
      healthRaw === "starting" ||
      healthRaw === "healthy" ||
      healthRaw === "unhealthy"
        ? healthRaw
        : "none";

    return {
      environmentId,
      containerId: info.Id,
      containerName: info.Name.replace(/^\//, ""),
      networkName: DockerHostAdapter.networkName(environmentId),
      volumeName: DockerHostAdapter.volumeName(environmentId),
      status: info.State.Status,
      running: info.State.Running,
      health,
      labels: info.Config.Labels ?? {},
      mounts: (info.Mounts ?? []).map((m) => ({
        source: m.Source ?? m.Name ?? "",
        destination: m.Destination,
        type: m.Type,
      })),
      createdAt: info.Created,
    };
  }

  async waitForHealthy(
    environmentId: string,
    timeoutMs = 45_000,
    pollIntervalMs = 1_500,
  ): Promise<EnvironmentRuntimeState> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const state = await this.inspectEnvironment(environmentId);
      if (state.health === "healthy") {
        return state;
      }
      if (state.health === "unhealthy" || !state.running) {
        throw new Error(
          `Environment ${environmentId} failed health check (running=${state.running}, health=${state.health})`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
    throw new Error(
      `Timed out waiting for environment ${environmentId} to become healthy after ${timeoutMs}ms`,
    );
  }

  async stopEnvironment(
    environmentId: string,
    timeoutSec = 15,
  ): Promise<EnvironmentRuntimeState> {
    const container = await this.getVerifiedManagedContainer(environmentId);
    const info = await container.inspect();
    if (info.State.Running) {
      await container.stop({ t: timeoutSec });
    }
    return await this.inspectEnvironment(environmentId);
  }

  async removeEnvironment(
    environmentId: string,
    options: { removeVolume?: boolean } = {},
  ): Promise<void> {
    const removeVolume = options.removeVolume ?? true;
    const container = await this.getVerifiedManagedContainer(environmentId);
    await container.remove({ force: true, v: false });

    if (removeVolume) {
      await this.safeRemoveVolume(DockerHostAdapter.volumeName(environmentId));
    }
    await this.safeRemoveNetwork(DockerHostAdapter.networkName(environmentId));
  }

  async execInEnvironment(
    environmentId: string,
    cmd: string[],
    user = "dev",
    options?: ExecOptions,
  ): Promise<ExecResult> {
    const container = await this.getVerifiedManagedContainer(environmentId);
    const exec = await container.exec({
      Cmd: cmd,
      AttachStdout: true,
      AttachStderr: true,
      User: user,
    });

    const stream = await exec.start({ hijack: true, stdin: false });
    const stdoutStream = new PassThrough();
    const stderrStream = new PassThrough();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const maxOutputBytes = options?.maxOutputBytes ?? 1024 * 1024;
    let totalBytes = 0;
    let truncated = false;

    const collectChunk = (target: Buffer[]) => (chunk: Buffer) => {
      if (totalBytes >= maxOutputBytes) {
        truncated = true;
        return;
      }
      const remaining = maxOutputBytes - totalBytes;
      if (chunk.length > remaining) {
        target.push(chunk.subarray(0, remaining));
        totalBytes += remaining;
        truncated = true;
        return;
      }
      target.push(chunk);
      totalBytes += chunk.length;
    };

    stdoutStream.on("data", collectChunk(stdoutChunks));
    stderrStream.on("data", collectChunk(stderrChunks));

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = options?.timeoutMs
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            stream.destroy();
            reject(new Error(`Command timed out after ${options.timeoutMs}ms`));
          }, options.timeoutMs)
        : undefined;

      this.docker.modem.demuxStream(stream, stdoutStream, stderrStream);
      stream.on("end", () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve();
      });
      stream.on("error", (err: Error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(err);
      });
    });

    const inspectData = await exec.inspect();
    return {
      exitCode: inspectData.ExitCode ?? -1,
      stdout: Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: Buffer.concat(stderrChunks).toString("utf8"),
      ...(truncated ? { truncated: true } : {}),
    };
  }

  private async getVerifiedManagedContainer(
    environmentId: string,
  ): Promise<Docker.Container> {
    const containerName = DockerHostAdapter.containerName(environmentId);
    const container = this.docker.getContainer(containerName);
    const info = await container.inspect();
    const labels = info.Config?.Labels ?? {};

    if (
      labels[OJIVER_MANAGED_LABEL] !== "true" ||
      labels[OJIVER_ENV_ID_LABEL] !== environmentId
    ) {
      throw new Error(
        `Refusing operation: container ${containerName} is not managed by Ojiver`,
      );
    }
    return container;
  }

  private async ensureNetwork(
    name: string,
    labels: Record<string, string>,
  ): Promise<void> {
    try {
      await this.docker.getNetwork(name).inspect();
    } catch {
      await this.docker.createNetwork({
        Name: name,
        Driver: "bridge",
        Labels: labels,
      });
    }
  }

  private async ensureVolume(
    name: string,
    labels: Record<string, string>,
  ): Promise<void> {
    try {
      await this.docker.getVolume(name).inspect();
    } catch {
      await this.docker.createVolume({
        Name: name,
        Labels: labels,
      });
    }
  }

  private async safeRemoveVolume(name: string): Promise<void> {
    const volume = this.docker.getVolume(name);
    const info = await volume.inspect();
    if (info.Labels?.[OJIVER_MANAGED_LABEL] !== "true") {
      throw new Error(`Refusing to remove unmanaged volume ${name}`);
    }
    await volume.remove({ force: true });
  }

  private async safeRemoveNetwork(name: string): Promise<void> {
    const network = this.docker.getNetwork(name);
    const info = (await network.inspect()) as {
      Labels?: Record<string, string>;
    };
    if (info.Labels?.[OJIVER_MANAGED_LABEL] !== "true") {
      throw new Error(`Refusing to remove unmanaged network ${name}`);
    }
    await network.remove();
  }
}
