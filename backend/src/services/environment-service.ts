import { randomUUID } from "node:crypto";
import net from "node:net";
import type { Pool } from "pg";
import {
  canAccessOwnedResource,
  type AuthenticatedUser,
} from "../auth/auth-service.js";
import { DockerHostAdapter } from "../docker/docker-host-adapter.js";
import type { ExecResult } from "../docker/types.js";
import type { AuditService } from "./audit-service.js";
import type { ResourceLimitService } from "./resource-limit-service.js";

export type EnvironmentState =
  | "REQUESTED"
  | "PROVISIONING"
  | "READY"
  | "STOPPING"
  | "STOPPED"
  | "FAILED"
  | "DELETING"
  | "DELETED";

const ALLOWED_TRANSITIONS: Record<EnvironmentState, EnvironmentState[]> = {
  REQUESTED: ["PROVISIONING", "DELETING"],
  PROVISIONING: ["READY", "FAILED", "DELETING"],
  READY: ["STOPPING", "DELETING"],
  STOPPING: ["STOPPED", "FAILED", "DELETING"],
  STOPPED: ["PROVISIONING", "DELETING"],
  FAILED: ["PROVISIONING", "DELETING"],
  DELETING: ["DELETED", "FAILED"],
  DELETED: [],
};

export interface EnvironmentRecord {
  id: string;
  slug: string;
  owner_user_id: string;
  project_id: string;
  profile_id: string;
  docker_container_id: string | null;
  docker_container_name: string;
  state: EnvironmentState;
  requested_cpu: string;
  requested_memory_bytes: string;
  requested_storage_bytes: string;
  failure_code: string | null;
  failure_message: string | null;
  ssh_port?: number | null;
  owner_name?: string;
  owner_email?: string;
  project_name?: string;
  auto_delete_months?: number | null;
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class EnvironmentService {
  constructor(
    private readonly pool: Pool,
    private readonly dockerAdapter: DockerHostAdapter,
    private readonly auditService: AuditService,
    private readonly onEnvironmentReady?: (env: EnvironmentRecord) => Promise<void>,
    private readonly resourceLimitService?: ResourceLimitService,
  ) {}

  async listEnvironments(actor: AuthenticatedUser): Promise<EnvironmentRecord[]> {
    const res =
      actor.role === "ADMIN"
        ? await this.pool.query<EnvironmentRecord>(
            `SELECT e.*, p.host_port AS ssh_port
             FROM environments e
             LEFT JOIN port_allocations p
               ON p.environment_id = e.id AND p.internal_port = 22 AND p.state = 'ALLOCATED'
             WHERE e.state <> 'DELETED'
             ORDER BY e.created_at DESC LIMIT 100`,
          )
        : await this.pool.query<EnvironmentRecord>(
            `SELECT e.*, p.host_port AS ssh_port
             FROM environments e
             LEFT JOIN port_allocations p
               ON p.environment_id = e.id AND p.internal_port = 22 AND p.state = 'ALLOCATED'
             WHERE e.owner_user_id = $1 AND e.state <> 'DELETED'
             ORDER BY e.created_at DESC LIMIT 100`,
            [actor.id],
          );
    return res.rows;
  }

  async getEnvironment(
    actor: AuthenticatedUser,
    environmentId: string,
  ): Promise<EnvironmentRecord> {
    const res = await this.pool.query<EnvironmentRecord>(
      `SELECT e.*, u.display_name AS owner_name, u.email AS owner_email, p.name AS project_name, pa.host_port AS ssh_port
       FROM environments e
       JOIN users u ON u.id = e.owner_user_id
       JOIN projects p ON p.id = e.project_id
       LEFT JOIN port_allocations pa
         ON pa.environment_id = e.id AND pa.internal_port = 22 AND pa.state = 'ALLOCATED'
       WHERE e.id = $1`,
      [environmentId],
    );
    const env = res.rows[0];
    if (!env || env.state === "DELETED") {
      throw new DomainError(404, "NOT_FOUND", "Environment not found");
    }
    if (!canAccessOwnedResource(actor, env.owner_user_id)) {
      throw new DomainError(403, "FORBIDDEN", "Access denied");
    }
    return env;
  }

  async requestEnvironment(
    actor: AuthenticatedUser,
    input: {
      projectId?: string;
      profileId: string;
      name?: string;
      cpuCores: number;
      memoryMb: number;
      storageGb: number;
      sshPublicKey?: string;
      autoDeleteMonths?: number | null;
      expiresAt?: string | null;
    },
  ): Promise<{ environment: EnvironmentRecord; operationId: string }> {
    let project: { id: string; owner_user_id: string };
    if (input.projectId) {
      const projRes = await this.pool.query<{ id: string; owner_user_id: string }>(
        "SELECT id, owner_user_id FROM projects WHERE id = $1",
        [input.projectId],
      );
      const found = projRes.rows[0];
      if (!found) {
        throw new DomainError(404, "NOT_FOUND", "Project not found");
      }
      if (!canAccessOwnedResource(actor, found.owner_user_id)) {
        throw new DomainError(403, "FORBIDDEN", "Cannot provision for another developer's project");
      }
      project = found;
    } else {
      const defaultProj = await this.pool.query<{ id: string; owner_user_id: string }>(
        `INSERT INTO projects (owner_user_id, name, description)
         VALUES ($1, 'default-workspace', 'Auto-created developer workspace')
         ON CONFLICT (owner_user_id, name)
         DO UPDATE SET updated_at = NOW()
         RETURNING id, owner_user_id`,
        [actor.id],
      );
      project = defaultProj.rows[0]!;
    }

    const profRes = await this.pool.query<{ id: string; is_enabled: boolean }>(
      "SELECT id, is_enabled FROM environment_profiles WHERE id = $1",
      [input.profileId],
    );
    const profile = profRes.rows[0];
    if (!profile || !profile.is_enabled) {
      throw new DomainError(400, "INVALID_PROFILE", "Environment profile is not enabled");
    }

    if (this.resourceLimitService) {
      await this.resourceLimitService.checkCanAllocate({
        cpuCores: input.cpuCores,
        memoryMb: input.memoryMb,
        storageGb: input.storageGb,
      });
    }

    const requestedName = input.name?.trim().toLowerCase();
    if (requestedName) {
      if (!/^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/.test(requestedName)) {
        throw new DomainError(
          400,
          "VALIDATION_ERROR",
          "Environment name must be 3-42 lowercase letters, numbers, or hyphens",
        );
      }
      const existingName = await this.pool.query<{ id: string }>(
        "SELECT id FROM environments WHERE slug = $1 AND state <> 'DELETED'",
        [requestedName],
      );
      if ((existingName.rowCount ?? 0) > 0) {
        throw new DomainError(
          409,
          "CONTAINER_NAME_TAKEN",
          `Environment name "${requestedName}" is already in use`,
        );
      }
    }

    const slug = requestedName || `e${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const containerName = DockerHostAdapter.containerName(slug);
    const memoryBytes = BigInt(input.memoryMb) * 1024n * 1024n;
    const storageBytes = BigInt(input.storageGb) * 1024n * 1024n * 1024n;

    const autoDeleteMonths = input.expiresAt ? null : (input.autoDeleteMonths ?? null);
    let explicitExpiresAt: string | null = null;
    if (input.expiresAt) {
      const parsedExpiry = new Date(input.expiresAt);
      if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
        throw new DomainError(
          400,
          "VALIDATION_ERROR",
          "Expiry date must be a valid future date",
        );
      }
      explicitExpiresAt = parsedExpiry.toISOString();
    }

    let res;
    try {
      res = await this.pool.query<EnvironmentRecord>(
        `INSERT INTO environments (
           slug, owner_user_id, project_id, profile_id,
           docker_container_name, state, requested_cpu,
           requested_memory_bytes, requested_storage_bytes,
           auto_delete_months, expires_at
         ) VALUES (
           $1, $2, $3, $4, $5, 'REQUESTED', $6, $7, $8,
           $9::int,
           COALESCE(
             $10::timestamptz,
             CASE WHEN $9::int IS NULL THEN NULL ELSE NOW() + ($9::int * INTERVAL '1 month') END
           )
         )
         RETURNING *`,
        [
          slug,
          project.owner_user_id,
          project.id,
          profile.id,
          containerName,
          input.cpuCores,
          memoryBytes.toString(),
          storageBytes.toString(),
          autoDeleteMonths,
          explicitExpiresAt,
        ],
      );
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        throw new DomainError(
          409,
          "CONTAINER_NAME_TAKEN",
          `Environment name "${slug}" is already in use`,
        );
      }
      throw err;
    }
    const env = res.rows[0]!;
    const operationId = randomUUID();

    await this.auditService.record({
      actorUserId: actor.id,
      action: "ENVIRONMENT_REQUESTED",
      resourceType: "environment",
      resourceId: env.id,
      metadata: { operationId, profileId: profile.id, slug },
    });

    return { environment: env, operationId };
  }

  /**
   * Idempotent provisioning state machine:
   * REQUESTED/STOPPED/FAILED -> PROVISIONING -> READY (or FAILED + cleanup).
   */
  async provisionEnvironment(
    environmentId: string,
    sshPublicKey?: string,
  ): Promise<EnvironmentRecord> {
    const current = await this.getByIdInternal(environmentId);
    if (current.state === "READY") {
      return current;
    }

    if (
      this.resourceLimitService &&
      (current.state === "STOPPED" || current.state === "FAILED")
    ) {
      await this.resourceLimitService.checkCanAllocate({
        cpuCores: Number(current.requested_cpu),
        memoryMb: Math.round(Number(current.requested_memory_bytes) / (1024 * 1024)),
        storageGb: Math.round(
          Number(current.requested_storage_bytes) / (1024 * 1024 * 1024),
        ),
        excludeEnvironmentId: current.id,
      });
    }

    await this.transitionState(environmentId, current.state, "PROVISIONING");

    try {
      // Check if container already exists; if not, create it
      let exists = true;
      try {
        await this.dockerAdapter.inspectEnvironment(current.slug);
      } catch {
        exists = false;
      }

      if (!exists) {
        const sshHostPort = await this.allocateSshPort(environmentId);
        await this.dockerAdapter.createEnvironment({
          environmentId: current.slug,
          developerId: current.owner_user_id,
          projectId: current.project_id,
          imageProfile: "ubuntu-24.04-dind",
          cpuCores: Number(current.requested_cpu),
          memoryMb: Math.round(Number(current.requested_memory_bytes) / (1024 * 1024)),
          sshHostPort,
          ...(sshPublicKey ? { sshPublicKey } : {}),
        });
      }

      await this.dockerAdapter.startEnvironment(current.slug);
      const healthy = await this.dockerAdapter.waitForHealthy(current.slug);

      const updated = await this.pool.query<EnvironmentRecord>(
        `UPDATE environments
         SET state = 'READY',
             docker_container_id = $2,
             failure_code = NULL,
             failure_message = NULL,
             updated_at = NOW()
         WHERE id = $1 AND state = 'PROVISIONING'
         RETURNING *`,
        [environmentId, healthy.containerId],
      );
      if (updated.rowCount !== 1) {
        throw new DomainError(409, "STATE_CONFLICT", "Concurrent state modification");
      }

      await this.auditService.record({
        actorUserId: current.owner_user_id,
        action: "ENVIRONMENT_READY",
        resourceType: "environment",
        resourceId: environmentId,
      });

      const readyEnv = updated.rows[0]!;
      if (this.onEnvironmentReady) {
        await this.onEnvironmentReady(readyEnv).catch(() => undefined);
      }

      return readyEnv;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown provisioning error";
      await this.pool.query(
        `UPDATE environments
         SET state = 'FAILED',
             failure_code = 'PROVISIONING_FAILED',
             failure_message = $2,
             updated_at = NOW()
         WHERE id = $1`,
        [environmentId, message.slice(0, 500)],
      );

      // Compensating cleanup on failure
      await this.dockerAdapter.removeEnvironment(current.slug).catch(() => undefined);
      await this.releaseSshPorts(environmentId).catch(() => undefined);

      await this.auditService.record({
        actorUserId: current.owner_user_id,
        action: "ENVIRONMENT_FAILED",
        resourceType: "environment",
        resourceId: environmentId,
        metadata: { failureCode: "PROVISIONING_FAILED" },
      });

      throw error;
    }
  }

  async stopEnvironment(
    actor: AuthenticatedUser,
    environmentId: string,
  ): Promise<EnvironmentRecord> {
    const env = await this.getEnvironment(actor, environmentId);
    if (env.state === "STOPPED") {
      return env;
    }
    await this.transitionState(environmentId, env.state, "STOPPING");
    await this.dockerAdapter.stopEnvironment(env.slug);
    return await this.transitionState(environmentId, "STOPPING", "STOPPED");
  }

  async deleteEnvironment(
    actor: AuthenticatedUser,
    environmentId: string,
  ): Promise<EnvironmentRecord> {
    const env = await this.getEnvironment(actor, environmentId);
    if (env.state === "DELETED") {
      return env;
    }
    await this.transitionState(environmentId, env.state, "DELETING");
    await this.dockerAdapter.removeEnvironment(env.slug).catch(() => undefined);
    await this.releaseSshPorts(environmentId).catch(() => undefined);

    const res = await this.pool.query<EnvironmentRecord>(
      `UPDATE environments
       SET state = 'DELETED', deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND state = 'DELETING'
       RETURNING *`,
      [environmentId],
    );
    await this.auditService.record({
      actorUserId: actor.id,
      action: "ENVIRONMENT_DELETED",
      resourceType: "environment",
      resourceId: environmentId,
    });
    return res.rows[0]!;
  }

  async execInEnvironment(
    actor: AuthenticatedUser,
    environmentId: string,
    input: { command: string; timeoutMs?: number },
  ): Promise<ExecResult> {
    const env = await this.getEnvironment(actor, environmentId);
    if (env.state !== "READY") {
      throw new DomainError(
        409,
        "ENVIRONMENT_NOT_READY",
        "Commands can only be executed in READY environments",
      );
    }

    const timeoutMs = input.timeoutMs ?? 60_000;
    try {
      const result = await this.dockerAdapter.execInEnvironment(
        env.slug,
        ["bash", "-lc", input.command],
        "dev",
        { timeoutMs },
      );

      await this.auditService.record({
        actorUserId: actor.id,
        action: "ENVIRONMENT_EXEC",
        resourceType: "environment",
        resourceId: environmentId,
        metadata: {
          commandLength: input.command.length,
          exitCode: result.exitCode,
          truncated: Boolean(result.truncated),
        },
      });

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Command execution failed";
      if (message.includes("timed out")) {
        await this.auditService.record({
          actorUserId: actor.id,
          action: "ENVIRONMENT_EXEC_TIMEOUT",
          resourceType: "environment",
          resourceId: environmentId,
          metadata: {
            commandLength: input.command.length,
            timeoutMs,
          },
        });
        throw new DomainError(504, "EXEC_TIMEOUT", message);
      }
      throw err;
    }
  }

  async purgeExpiredEnvironments(): Promise<number> {
    const expired = await this.pool.query<{
      id: string;
      owner_user_id: string;
      project_id: string;
      auto_delete_months: number | null;
    }>(
      `SELECT id, owner_user_id, project_id, auto_delete_months
       FROM environments
       WHERE expires_at IS NOT NULL AND expires_at <= NOW() AND state <> 'DELETED'`,
    );

    let purgedCount = 0;
    for (const row of expired.rows) {
      const systemActor: AuthenticatedUser = {
        id: row.owner_user_id,
        displayName: "System Retention",
        email: "system@ojiver.local",
        role: "ADMIN",
        status: "ACTIVE",
      };
      await this.deleteEnvironment(systemActor, row.id);

      const remaining = await this.pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM environments
         WHERE project_id = $1 AND state <> 'DELETED'`,
        [row.project_id],
      );
      let projectDeleted = false;
      if (Number(remaining.rows[0]?.count ?? 0) === 0) {
        const client = await this.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query(
            "DELETE FROM environments WHERE project_id = $1 AND state = 'DELETED'",
            [row.project_id],
          );
          await client.query("DELETE FROM projects WHERE id = $1", [row.project_id]);
          await client.query("COMMIT");
          projectDeleted = true;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      }

      await this.auditService.record({
        actorUserId: null,
        action: "ENVIRONMENT_AUTO_DELETED",
        resourceType: "environment",
        resourceId: row.id,
        metadata: {
          projectId: row.project_id,
          projectDeleted,
          autoDeleteMonths: row.auto_delete_months,
        },
      });
      purgedCount += 1;
    }

    return purgedCount;
  }

  private async getByIdInternal(environmentId: string): Promise<EnvironmentRecord> {
    const res = await this.pool.query<EnvironmentRecord>(
      "SELECT * FROM environments WHERE id = $1",
      [environmentId],
    );
    const env = res.rows[0];
    if (!env) {
      throw new DomainError(404, "NOT_FOUND", "Environment not found");
    }
    return env;
  }

  private async transitionState(
    environmentId: string,
    from: EnvironmentState,
    to: EnvironmentState,
  ): Promise<EnvironmentRecord> {
    if (!ALLOWED_TRANSITIONS[from].includes(to)) {
      throw new DomainError(
        409,
        "INVALID_STATE_TRANSITION",
        `Cannot transition environment from ${from} to ${to}`,
      );
    }
    const res = await this.pool.query<EnvironmentRecord>(
      `UPDATE environments
       SET state = $3, updated_at = NOW()
       WHERE id = $1 AND state = $2
       RETURNING *`,
      [environmentId, from, to],
    );
    if (res.rowCount !== 1) {
      throw new DomainError(409, "STATE_CONFLICT", "Environment state changed concurrently");
    }
    return res.rows[0]!;
  }

  private async allocateSshPort(environmentId: string): Promise<number> {
    const existing = await this.pool.query<{ host_port: number }>(
      `SELECT host_port FROM port_allocations
       WHERE environment_id = $1 AND internal_port = 22 AND state = 'ALLOCATED'
       LIMIT 1`,
      [environmentId],
    );
    if (existing.rowCount && existing.rows[0]) {
      return existing.rows[0].host_port;
    }

    for (let port = 22000; port <= 22999; port++) {
      const free = await isHostPortAvailable(port);
      if (!free) continue;
      try {
        await this.pool.query(
          `INSERT INTO port_allocations (environment_id, protocol, bind_address, host_port, internal_port, state)
           VALUES ($1, 'tcp', '0.0.0.0', $2, 22, 'ALLOCATED')`,
          [environmentId, port],
        );
        return port;
      } catch {
        // Unique constraint collision from concurrent allocation; try next port
      }
    }
    throw new DomainError(503, "NO_SSH_PORTS", "No free SSH host ports available");
  }

  private async releaseSshPorts(environmentId: string): Promise<void> {
    await this.pool.query(
      `UPDATE port_allocations
       SET state = 'RELEASED', released_at = NOW()
       WHERE environment_id = $1 AND internal_port = 22 AND state = 'ALLOCATED'`,
      [environmentId],
    );
  }
}

function isHostPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, "0.0.0.0");
  });
}
