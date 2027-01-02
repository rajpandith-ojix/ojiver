import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Pool } from "pg";
import type { AuthenticatedUser } from "../auth/auth-service.js";
import type { AuditService } from "./audit-service.js";

const execFileAsync = promisify(execFile);
const DAILY_SCHEDULE_KEY = "daily_server_schedule";
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface DailyScheduleConfig {
  enabled: boolean;
  startTime: string;
  stopTime: string;
  keepDockerOnStop: boolean;
  updatedAt?: string;
  lastAppliedStatus?: string;
}

const DEFAULT_SCHEDULE: DailyScheduleConfig = {
  enabled: false,
  startTime: "06:00",
  stopTime: "00:00",
  keepDockerOnStop: false,
};

export type ScheduleRunner = (args: string[]) => Promise<{ stdout: string; stderr: string }>;

function resolveRegisterScriptPath(): string {
  const candidates = [
    path.resolve(process.cwd(), "scripts", "register-ojiver-schedule.ps1"),
    path.resolve(process.cwd(), "..", "scripts", "register-ojiver-schedule.ps1"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[1]!;
}

async function defaultScheduleRunner(
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const scriptPath = resolveRegisterScriptPath();
  if (!existsSync(scriptPath)) {
    throw new Error(`Schedule registration script not found at ${scriptPath}`);
  }
  return execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...args],
    { timeout: 30_000, windowsHide: true },
  );
}

export class ScheduleService {
  private readonly runner: ScheduleRunner;

  constructor(
    private readonly pool: Pool,
    private readonly auditService: AuditService,
    options?: { runner?: ScheduleRunner },
  ) {
    this.runner = options?.runner ?? defaultScheduleRunner;
  }

  async getDailySchedule(): Promise<DailyScheduleConfig> {
    const res = await this.pool.query<{ value: Partial<DailyScheduleConfig> }>(
      "SELECT value FROM platform_settings WHERE key = $1",
      [DAILY_SCHEDULE_KEY],
    );
    const saved = res.rows[0]?.value;
    if (!saved || typeof saved !== "object") {
      return { ...DEFAULT_SCHEDULE };
    }
    return {
      enabled: Boolean(saved.enabled),
      startTime:
        typeof saved.startTime === "string" && TIME_HHMM_REGEX.test(saved.startTime)
          ? saved.startTime
          : DEFAULT_SCHEDULE.startTime,
      stopTime:
        typeof saved.stopTime === "string" && TIME_HHMM_REGEX.test(saved.stopTime)
          ? saved.stopTime
          : DEFAULT_SCHEDULE.stopTime,
      keepDockerOnStop: Boolean(saved.keepDockerOnStop),
      ...(typeof saved.updatedAt === "string" ? { updatedAt: saved.updatedAt } : {}),
      ...(typeof saved.lastAppliedStatus === "string"
        ? { lastAppliedStatus: saved.lastAppliedStatus }
        : {}),
    };
  }

  async setDailySchedule(
    actor: AuthenticatedUser,
    input: {
      enabled: boolean;
      startTime: string;
      stopTime: string;
      keepDockerOnStop: boolean;
    },
  ): Promise<{ schedule: DailyScheduleConfig; appliedMessage: string }> {
    if (!TIME_HHMM_REGEX.test(input.startTime) || !TIME_HHMM_REGEX.test(input.stopTime)) {
      throw new Error("Start and stop times must be in HH:MM (24-hour) format");
    }
    if (input.enabled && input.startTime === input.stopTime) {
      throw new Error("Start time and stop time cannot be the same");
    }

    let appliedMessage: string;
    if (process.platform === "win32") {
      const args = input.enabled
        ? [
            "-StartTime",
            input.startTime,
            "-StopTime",
            input.stopTime,
            ...(input.keepDockerOnStop ? ["-KeepDockerOnStop"] : []),
          ]
        : ["-Unregister"];

      await this.runner(args);
      appliedMessage = input.enabled
        ? `Scheduled daily run: ${input.startTime} to ${input.stopTime} (Windows Task Scheduler updated).`
        : "Daily auto-start/stop schedule disabled and removed from Windows Task Scheduler.";
    } else {
      appliedMessage =
        "Schedule saved in database (Windows Task Scheduler only runs on Windows hosts).";
    }

    const schedule: DailyScheduleConfig = {
      enabled: input.enabled,
      startTime: input.startTime,
      stopTime: input.stopTime,
      keepDockerOnStop: input.keepDockerOnStop,
      updatedAt: new Date().toISOString(),
      lastAppliedStatus: appliedMessage,
    };

    await this.pool.query(
      `INSERT INTO platform_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [DAILY_SCHEDULE_KEY, JSON.stringify(schedule)],
    );

    await this.auditService.record({
      actorUserId: actor.id,
      action: "PLATFORM_DAILY_SCHEDULE_UPDATED",
      resourceType: "platform_settings",
      resourceId: DAILY_SCHEDULE_KEY,
      metadata: {
        enabled: schedule.enabled,
        startTime: schedule.startTime,
        stopTime: schedule.stopTime,
        keepDockerOnStop: schedule.keepDockerOnStop,
      },
    });

    return { schedule, appliedMessage };
  }
}
