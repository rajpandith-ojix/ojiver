import { z } from "zod";

/** Allowlisted environment image profiles mapped to pinned image references. */
export const IMAGE_PROFILE_ALLOWLIST = {
  "ubuntu-24.04-dind": "ojiver/ubuntu-dind:0.1.0-poc",
} as const;

export type ImageProfile = keyof typeof IMAGE_PROFILE_ALLOWLIST;

const safeIdentifierRegex = /^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/;

export const CreateEnvironmentSpecSchema = z.object({
  environmentId: z
    .string()
    .regex(
      safeIdentifierRegex,
      "environmentId must be 3-42 lowercase alphanumeric or hyphen chars",
    ),
  developerId: z
    .string()
    .regex(
      safeIdentifierRegex,
      "developerId must be 3-42 lowercase alphanumeric or hyphen chars",
    ),
  projectId: z
    .string()
    .regex(
      safeIdentifierRegex,
      "projectId must be 3-42 lowercase alphanumeric or hyphen chars",
    ),
  imageProfile: z.enum(["ubuntu-24.04-dind"]),
  cpuCores: z.number().min(0.25).max(1024).default(1),
  memoryMb: z.number().int().min(256).max(1048576).default(1024),
  sshHostPort: z.number().int().min(1024).max(65535).optional(),
  sshPublicKey: z
    .string()
    .trim()
    .regex(
      /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256)\s+[A-Za-z0-9+/=]+(?:\s+.*)?$/,
      "Invalid SSH public key format",
    )
    .optional(),
});

export type CreateEnvironmentSpec = z.input<typeof CreateEnvironmentSpecSchema>;
export type ValidatedEnvironmentSpec = z.output<typeof CreateEnvironmentSpecSchema>;

export type EnvironmentHealthStatus =
  | "none"
  | "starting"
  | "healthy"
  | "unhealthy";

export interface EnvironmentRuntimeState {
  environmentId: string;
  containerId: string;
  containerName: string;
  networkName: string;
  volumeName: string;
  status: string;
  running: boolean;
  health: EnvironmentHealthStatus;
  labels: Record<string, string>;
  mounts: Array<{ source: string; destination: string; type: string }>;
  createdAt: string;
}

export interface ExecOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated?: boolean;
}
