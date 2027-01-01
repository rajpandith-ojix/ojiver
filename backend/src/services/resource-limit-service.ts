import type { Pool } from "pg";
import type { AuthenticatedUser } from "../auth/auth-service.js";
import type {
  DockerHostAdapter,
  EngineCapacityInfo,
} from "../docker/docker-host-adapter.js";
import type { AuditService } from "./audit-service.js";
import { DomainError } from "./environment-service.js";

const HARDWARE_LIMIT_SETTING_KEY = "hardware_usage_limit_percent";
const DEFAULT_HARDWARE_LIMIT_PERCENT = 80;

export interface HardwareResourceStatus {
  limitPercent: number;
  capacity: {
    cpuCores: number;
    memoryBytes: number;
    diskBytes: number;
  };
  limits: {
    cpuCores: number;
    memoryBytes: number;
    diskBytes: number;
  };
  usage: {
    infraCpuCores: number;
    infraMemoryBytes: number;
    infraDiskBytes: number;
    environmentsCpuCores: number;
    environmentsMemoryBytes: number;
    environmentsDiskBytes: number;
    totalCpuCores: number;
    totalMemoryBytes: number;
    totalDiskBytes: number;
  };
  percentUsed: {
    cpu: number;
    memory: number;
    disk: number;
  };
  limitReached: boolean;
  reachedResources: Array<"cpu" | "memory" | "disk">;
}

export class ResourceLimitService {
  constructor(
    private readonly pool: Pool,
    private readonly dockerAdapter: DockerHostAdapter,
    private readonly auditService: AuditService,
    private readonly capacityProvider?: () => Promise<EngineCapacityInfo>,
  ) {}

  async getLimitPercent(): Promise<number> {
    const res = await this.pool.query<{ value: unknown }>(
      "SELECT value FROM platform_settings WHERE key = $1",
      [HARDWARE_LIMIT_SETTING_KEY],
    );
    const raw = res.rows[0]?.value;
    const parsed = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
      return DEFAULT_HARDWARE_LIMIT_PERCENT;
    }
    return Math.round(parsed);
  }

  async setLimitPercent(
    actor: AuthenticatedUser,
    limitPercent: number,
  ): Promise<number> {
    const normalized = Math.round(limitPercent);
    if (!Number.isFinite(normalized) || normalized < 1 || normalized > 100) {
      throw new DomainError(
        400,
        "VALIDATION_ERROR",
        "Hardware usage limit percentage must be between 1 and 100",
      );
    }

    await this.pool.query(
      `INSERT INTO platform_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [HARDWARE_LIMIT_SETTING_KEY, JSON.stringify(normalized)],
    );

    await this.auditService.record({
      actorUserId: actor.id,
      action: "HARDWARE_LIMIT_UPDATED",
      resourceType: "platform_setting",
      resourceId: HARDWARE_LIMIT_SETTING_KEY,
      metadata: { limitPercent: normalized },
    });

    return normalized;
  }

  async getStatus(excludeEnvironmentId?: string): Promise<HardwareResourceStatus> {
    const [limitPercent, capacity, activeRes, diskRes] = await Promise.all([
      this.getLimitPercent(),
      this.capacityProvider
        ? this.capacityProvider()
        : this.dockerAdapter.getEngineCapacity(),
      this.pool.query<{ cpu_cores: number; memory_bytes: string }>(
        `SELECT
           COALESCE(SUM(requested_cpu), 0)::float8 AS cpu_cores,
           COALESCE(SUM(requested_memory_bytes), 0)::text AS memory_bytes
         FROM environments
         WHERE state IN ('REQUESTED', 'PROVISIONING', 'READY', 'STOPPING')
           AND ($1::uuid IS NULL OR id <> $1)`,
        [excludeEnvironmentId ?? null],
      ),
      this.pool.query<{ storage_bytes: string }>(
        `SELECT
           COALESCE(SUM(requested_storage_bytes), 0)::text AS storage_bytes
         FROM environments
         WHERE state <> 'DELETED'
           AND ($1::uuid IS NULL OR id <> $1)`,
        [excludeEnvironmentId ?? null],
      ),
    ]);

    const environmentsCpuCores = Number(activeRes.rows[0]?.cpu_cores ?? 0);
    const environmentsMemoryBytes = Number(activeRes.rows[0]?.memory_bytes ?? 0);
    const environmentsDiskBytes = Number(diskRes.rows[0]?.storage_bytes ?? 0);

    const limitRatio = limitPercent / 100;
    const limits = {
      cpuCores: Number((capacity.cpuCores * limitRatio).toFixed(2)),
      memoryBytes: Math.floor(capacity.memoryBytes * limitRatio),
      diskBytes: Math.floor(capacity.diskBytes * limitRatio),
    };

    const totalCpuCores = Number(
      (capacity.infraCpuCores + environmentsCpuCores).toFixed(2),
    );
    const totalMemoryBytes = capacity.infraMemoryBytes + environmentsMemoryBytes;
    const totalDiskBytes = capacity.infraDiskBytes + environmentsDiskBytes;

    const percentUsed = {
      cpu:
        capacity.cpuCores > 0
          ? Number(((totalCpuCores / capacity.cpuCores) * 100).toFixed(1))
          : 0,
      memory:
        capacity.memoryBytes > 0
          ? Number(((totalMemoryBytes / capacity.memoryBytes) * 100).toFixed(1))
          : 0,
      disk:
        capacity.diskBytes > 0
          ? Number(((totalDiskBytes / capacity.diskBytes) * 100).toFixed(1))
          : 0,
    };

    const reachedResources: Array<"cpu" | "memory" | "disk"> = [];
    if (totalCpuCores >= limits.cpuCores) reachedResources.push("cpu");
    if (totalMemoryBytes >= limits.memoryBytes) reachedResources.push("memory");
    if (totalDiskBytes >= limits.diskBytes) reachedResources.push("disk");

    return {
      limitPercent,
      capacity: {
        cpuCores: capacity.cpuCores,
        memoryBytes: capacity.memoryBytes,
        diskBytes: capacity.diskBytes,
      },
      limits,
      usage: {
        infraCpuCores: capacity.infraCpuCores,
        infraMemoryBytes: capacity.infraMemoryBytes,
        infraDiskBytes: capacity.infraDiskBytes,
        environmentsCpuCores,
        environmentsMemoryBytes,
        environmentsDiskBytes,
        totalCpuCores,
        totalMemoryBytes,
        totalDiskBytes,
      },
      percentUsed,
      limitReached: reachedResources.length > 0,
      reachedResources,
    };
  }

  async checkCanAllocate(request: {
    cpuCores: number;
    memoryMb: number;
    storageGb: number;
    excludeEnvironmentId?: string;
  }): Promise<void> {
    const status = await this.getStatus(request.excludeEnvironmentId);
    const reqMemBytes = request.memoryMb * 1024 * 1024;
    const reqDiskBytes = request.storageGb * 1024 * 1024 * 1024;

    const projectedCpu = status.usage.totalCpuCores + request.cpuCores;
    const projectedMem = status.usage.totalMemoryBytes + reqMemBytes;
    const projectedDisk = status.usage.totalDiskBytes + reqDiskBytes;

    if (
      projectedCpu > status.limits.cpuCores ||
      projectedMem > status.limits.memoryBytes ||
      projectedDisk > status.limits.diskBytes
    ) {
      throw new DomainError(
        409,
        "HARDWARE_LIMIT_REACHED",
        "Physical hardware limit reached. Contact administrator.",
      );
    }
  }
}
