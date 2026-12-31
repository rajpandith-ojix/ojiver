import Docker from "dockerode";
import { DockerHostAdapter } from "../docker/docker-host-adapter.js";

export interface TunnelStatus {
  mode: "named-tunnel" | "quick-tunnel" | "disabled";
  running: boolean;
  publicUrl: string | null;
  note: string;
}

const QUICK_TUNNEL_URL_REGEX = /https:\/\/[a-z0-9.-]+\.trycloudflare\.com/gi;

export function extractQuickTunnelUrl(logs: string): string | null {
  const matches = logs.match(QUICK_TUNNEL_URL_REGEX);
  return matches && matches.length > 0 ? matches[matches.length - 1]! : null;
}

export class TunnelService {
  private readonly docker: Docker;
  private readonly quickContainerName: string;
  private readonly namedContainerName: string;

  constructor(options?: {
    dockerClient?: Docker;
    containerName?: string;
    namedContainerName?: string;
  }) {
    this.docker =
      options?.dockerClient ?? new Docker(DockerHostAdapter.defaultDockerOptions());
    this.quickContainerName =
      options?.containerName ??
      process.env.CLOUDFLARED_CONTAINER_NAME ??
      "ojiver-cloudflared-quick";
    this.namedContainerName =
      options?.namedContainerName ??
      process.env.CLOUDFLARED_NAMED_CONTAINER_NAME ??
      "ojiver-cloudflared-named";
  }

  async getStatus(): Promise<TunnelStatus> {
    // Prefer Named Tunnel if running
    try {
      const named = this.docker.getContainer(this.namedContainerName);
      const namedInfo = await named.inspect();
      if (namedInfo.State.Running) {
        return {
          mode: "named-tunnel",
          running: true,
          publicUrl: process.env.OJIVER_PUBLIC_BASE_URL ?? null,
          note: "Named Cloudflare Tunnel is active.",
        };
      }
    } catch {
      // Named tunnel container not present; check Quick Tunnel
    }

    try {
      const container = this.docker.getContainer(this.quickContainerName);
      const info = await container.inspect();
      if (!info.State.Running) {
        return {
          mode: "disabled",
          running: false,
          publicUrl: null,
          note: "Quick Tunnel container is stopped.",
        };
      }

      const rawLogs = (await container.logs({
        stdout: true,
        stderr: true,
        tail: 100,
      })) as unknown as Buffer;

      const text = rawLogs.toString("utf8");
      const publicUrl = extractQuickTunnelUrl(text);

      return {
        mode: "quick-tunnel",
        running: true,
        publicUrl,
        note: "Development Quick Tunnel URL is temporary and HTTP-only.",
      };
    } catch {
      return {
        mode: "disabled",
        running: false,
        publicUrl: null,
        note: "Quick Tunnel is not running. Start with: docker compose --profile quick-tunnel up -d",
      };
    }
  }
}
