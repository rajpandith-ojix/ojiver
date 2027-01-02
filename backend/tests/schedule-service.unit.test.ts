import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { AuthenticatedUser } from "../src/auth/auth-service.js";
import type { AuditService } from "../src/services/audit-service.js";
import { ScheduleService } from "../src/services/schedule-service.js";

const adminActor: AuthenticatedUser = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Admin",
  email: "admin@ojiver.local",
  role: "ADMIN",
  status: "ACTIVE",
};

describe("ScheduleService", () => {
  it("returns default schedule when not configured", async () => {
    const pool = {
      query: vi.fn(async () => ({ rowCount: 0, rows: [] })),
    } as unknown as Pool;
    const audit = { record: vi.fn(async () => undefined) } as unknown as AuditService;

    const service = new ScheduleService(pool, audit);
    const schedule = await service.getDailySchedule();

    expect(schedule).toEqual({
      enabled: false,
      startTime: "06:00",
      stopTime: "00:00",
      keepDockerOnStop: false,
    });
  });

  it("persists schedule and invokes runner on Windows when enabled or disabled", async () => {
    const pool = {
      query: vi.fn(async () => ({ rowCount: 1, rows: [] })),
    } as unknown as Pool;
    const audit = { record: vi.fn(async () => undefined) } as unknown as AuditService;
    const runner = vi.fn(async () => ({ stdout: "ok", stderr: "" }));

    const service = new ScheduleService(pool, audit, { runner });

    const enabledRes = await service.setDailySchedule(adminActor, {
      enabled: true,
      startTime: "06:00",
      stopTime: "00:00",
      keepDockerOnStop: true,
    });

    expect(enabledRes.schedule.enabled).toBe(true);
    expect(enabledRes.schedule.startTime).toBe("06:00");
    expect(enabledRes.schedule.stopTime).toBe("00:00");
    if (process.platform === "win32") {
      expect(runner).toHaveBeenCalledWith([
        "-StartTime",
        "06:00",
        "-StopTime",
        "00:00",
        "-KeepDockerOnStop",
      ]);
    }
    expect(audit.record).toHaveBeenCalledTimes(1);

    await service.setDailySchedule(adminActor, {
      enabled: false,
      startTime: "06:00",
      stopTime: "00:00",
      keepDockerOnStop: false,
    });

    if (process.platform === "win32") {
      expect(runner).toHaveBeenLastCalledWith(["-Unregister"]);
    }
  });

  it("rejects identical start and stop times when enabled", async () => {
    const pool = { query: vi.fn() } as unknown as Pool;
    const audit = { record: vi.fn() } as unknown as AuditService;
    const service = new ScheduleService(pool, audit);

    await expect(
      service.setDailySchedule(adminActor, {
        enabled: true,
        startTime: "06:00",
        stopTime: "06:00",
        keepDockerOnStop: false,
      }),
    ).rejects.toThrow(/cannot be the same/);
  });
});
