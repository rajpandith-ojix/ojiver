"use client";

import {
  Activity,
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  FolderKanban,
  Gauge,
  Globe,
  KeyRound,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import {
  ControlPlaneHeader,
  TunnelStatusBanner,
} from "../../components/ControlPlaneHeader";
import { CopyButton } from "../../components/CopyButton";
import { EnvironmentRoutesPanel } from "../../components/EnvironmentRoutesPanel";
import { LoginPanel } from "../../components/LoginPanel";
import {
  ojiverApi,
  type AdminOverview,
  type AuditEvent,
  type DeveloperSummary,
  type Environment,
  type HardwareResourceStatus,
  type TunnelStatus,
  type User,
} from "../../lib/api";

function generateStrongPassword(length = 16): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_=+";
  const all = upper + lower + digits + symbols;
  const pick = (charset: string) => {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return charset[buf[0]! % charset.length]!;
  };
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    const j = buf[0]! % (i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

export default function AdminPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [adminDevelopers, setAdminDevelopers] = useState<DeveloperSummary[]>([]);
  const [adminEnvs, setAdminEnvs] = useState<Environment[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "environments" | "accounts" | "audit" | "settings"
  >("environments");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [envFilter, setEnvFilter] = useState("");
  const [debouncedEnvFilter, setDebouncedEnvFilter] = useState("");
  const [envStateFilter, setEnvStateFilter] = useState("ALL");

  const [newDevName, setNewDevName] = useState("");
  const [newDevEmail, setNewDevEmail] = useState("");
  const [newDevPassword, setNewDevPassword] = useState("");
  const [showNewDevPassword, setShowNewDevPassword] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [newDevRole, setNewDevRole] = useState<"DEVELOPER" | "ADMIN">(
    "DEVELOPER",
  );
  const [deleteTarget, setDeleteTarget] = useState<DeveloperSummary | null>(
    null,
  );
  const [deletePending, setDeletePending] = useState(false);
  const [resourceStatus, setResourceStatus] =
    useState<HardwareResourceStatus | null>(null);
  const [limitPercentInput, setLimitPercentInput] = useState("80");
  const [limitSaving, setLimitSaving] = useState(false);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleStartTime, setScheduleStartTime] = useState("06:00");
  const [scheduleStopTime, setScheduleStopTime] = useState("00:00");
  const [scheduleKeepDocker, setScheduleKeepDocker] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);

  const loadAdminData = useCallback(async (currentUser: User) => {
    if (currentUser.role !== "ADMIN") return;
    setDataLoading(true);
    setError(null);
    try {
      const [tunnelData, ov, devs, allEnvs, audit, hw, sched] = await Promise.all([
        ojiverApi.tunnelStatus(),
        ojiverApi.adminOverview(),
        ojiverApi.adminDevelopers(),
        ojiverApi.adminEnvironments(),
        ojiverApi.adminAuditEvents(),
        ojiverApi.adminHardwareLimit(),
        ojiverApi.adminDailySchedule(),
      ]);
      setTunnel(tunnelData.tunnel);
      setAdminOverview(ov.overview);
      setAdminDevelopers(devs.developers);
      setAdminEnvs(allEnvs.environments);
      setAuditEvents(audit.events);
      setResourceStatus(hw.resources);
      setLimitPercentInput(String(hw.limitPercent));
      setScheduleEnabled(sched.schedule.enabled);
      setScheduleStartTime(sched.schedule.startTime);
      setScheduleStopTime(sched.schedule.stopTime);
      setScheduleKeepDocker(sched.schedule.keepDockerOnStop);
      if (sched.schedule.lastAppliedStatus) {
        setScheduleMessage(sched.schedule.lastAppliedStatus);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load admin console",
      );
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    ojiverApi
      .me()
      .then((res) => {
        setUser(res.user);
        return loadAdminData(res.user);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setAuthLoading(false));
  }, [loadAdminData]);

  const handleLogout = async () => {
    await ojiverApi.logout();
    setUser(null);
    setAdminEnvs([]);
    setAdminDevelopers([]);
    setSelectedEnvId(null);
  };

  const handleCreateDeveloper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    const createdEmail = newDevEmail.trim();
    const createdPassword = newDevPassword;
    try {
      await ojiverApi.createDeveloper({
        displayName: newDevName,
        email: createdEmail,
        password: createdPassword,
        role: newDevRole,
      });
      setCreatedCredentials({ email: createdEmail, password: createdPassword });
      setNewDevName("");
      setNewDevEmail("");
      setNewDevPassword("");
      setShowNewDevPassword(false);
      await loadAdminData(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  };

  const handleConfirmDeleteDeveloper = async () => {
    if (!user || !deleteTarget || deleteTarget.role === "ADMIN") return;
    setDeletePending(true);
    setError(null);
    try {
      await ojiverApi.deleteDeveloper(deleteTarget.id);
      if (
        selectedEnvId &&
        adminEnvs.some(
          (e) => e.id === selectedEnvId && e.owner_user_id === deleteTarget.id,
        )
      ) {
        setSelectedEnvId(null);
      }
      setDeleteTarget(null);
      await loadAdminData(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete developer");
    } finally {
      setDeletePending(false);
    }
  };

  useEffect(() => {
    if (!envFilter.trim()) {
      setDebouncedEnvFilter("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedEnvFilter(envFilter);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [envFilter]);

  useEffect(() => {
    if (!deleteTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deletePending) {
        setDeleteTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deletePending]);

  const handleSaveHardwareLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const parsed = Number(limitPercentInput);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      setError("Hardware usage limit must be a whole percentage between 1 and 100.");
      return;
    }
    setLimitSaving(true);
    setError(null);
    setLimitMessage(null);
    try {
      const res = await ojiverApi.updateHardwareLimit(parsed);
      setResourceStatus(res.resources);
      setLimitPercentInput(String(res.limitPercent));
      setLimitMessage(`Hardware usage limit updated to ${res.limitPercent}%.`);
      await loadAdminData(user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update hardware limit",
      );
    } finally {
      setLimitSaving(false);
    }
  };

  const handleSaveDailySchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (scheduleEnabled && scheduleStartTime === scheduleStopTime) {
      setError("Daily start time and stop time cannot be the same.");
      return;
    }
    setScheduleSaving(true);
    setError(null);
    setScheduleMessage(null);
    try {
      const res = await ojiverApi.updateDailySchedule({
        enabled: scheduleEnabled,
        startTime: scheduleStartTime,
        stopTime: scheduleStopTime,
        keepDockerOnStop: scheduleKeepDocker,
      });
      setScheduleEnabled(res.schedule.enabled);
      setScheduleStartTime(res.schedule.startTime);
      setScheduleStopTime(res.schedule.stopTime);
      setScheduleKeepDocker(res.schedule.keepDockerOnStop);
      setScheduleMessage(res.appliedMessage);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to save daily server schedule",
      );
    } finally {
      setScheduleSaving(false);
    }
  };

  const handleToggleUserStatus = async (dev: DeveloperSummary) => {
    if (!user) return;
    const nextStatus = dev.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    setError(null);
    try {
      await ojiverApi.updateDeveloperStatus(dev.id, nextStatus);
      await loadAdminData(user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update user status",
      );
    }
  };

  const handleAdminEnvAction = async (
    envId: string,
    action: "start" | "stop" | "delete",
  ) => {
    if (!user) return;
    if (
      action === "delete" &&
      !window.confirm(
        "Delete this developer environment, its inner Docker data, and its routes?",
      )
    ) {
      return;
    }
    setError(null);
    try {
      if (action === "start") await ojiverApi.startEnvironment(envId);
      if (action === "stop") await ojiverApi.stopEnvironment(envId);
      if (action === "delete") {
        await ojiverApi.deleteEnvironment(envId);
        if (selectedEnvId === envId) setSelectedEnvId(null);
      }
      await loadAdminData(user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Failed to ${action} environment`,
      );
    }
  };

  if (authLoading) {
    return (
      <main className="shell">
        <p className="muted">Checking Ojiver session...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <LoginPanel
        title="Administrator Sign In"
        subtitle="Sign in with an Ojiver administrator account to manage developers and containers."
        onSuccess={async (signedInUser) => {
          setUser(signedInUser);
          await loadAdminData(signedInUser);
        }}
      />
    );
  }

  if (user.role !== "ADMIN") {
    return (
      <main className="shell" style={{ maxWidth: 520, marginTop: 48 }}>
        <div className="panel">
          <div className="panel-header">
            <h1 className="panel-title" style={{ fontSize: "1.2rem" }}>
              <ShieldAlert size={20} color="var(--danger)" aria-hidden="true" />
              <span>Administrator Access Required</span>
            </h1>
          </div>
          <p className="muted">
            Signed in as <strong>{user.email}</strong> ({user.role}).
            Developers cannot access the Admin Console or other developers&apos;
            accounts and containers.
          </p>
          <div className="actions-row">
            <Link href="/developer" className="btn btn-primary">
              <Terminal size={15} aria-hidden="true" />
              <span>Go to Developer Workspace</span>
            </Link>
            <button type="button" className="btn" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        </div>
      </main>
    );
  }

  const toggleExpandEnv = (envId: string) => {
    setSelectedEnvId((prev) => (prev === envId ? null : envId));
  };

  const visibleDevelopers = adminDevelopers.filter(
    (dev) => dev.email !== "admin@ojiver.local",
  );
  const normalizedFilter = debouncedEnvFilter.trim().toLowerCase();
  const filteredEnvs = adminEnvs.filter((env) => {
    if (envStateFilter !== "ALL" && env.state !== envStateFilter) {
      return false;
    }
    if (!normalizedFilter) return true;
    return (
      env.docker_container_name.toLowerCase().includes(normalizedFilter) ||
      env.id.toLowerCase().includes(normalizedFilter) ||
      env.slug.toLowerCase().includes(normalizedFilter) ||
      (env.owner_name ?? "").toLowerCase().includes(normalizedFilter) ||
      (env.owner_email ?? "").toLowerCase().includes(normalizedFilter)
    );
  });

  return (
    <main className="shell">
      <ControlPlaneHeader
        user={user}
        activeRoute="admin"
        refreshing={dataLoading}
        onRefresh={() => loadAdminData(user)}
        onLogout={handleLogout}
      />

      {error && (
        <div className="error-banner" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <TunnelStatusBanner tunnel={tunnel} />

      <div
        className={`admin-shell ${sidebarOpen ? "" : "admin-shell-collapsed"}`}
      >
        <aside className="admin-sidebar" aria-label="Admin sections">
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-expanded={sidebarOpen}
            title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            {sidebarOpen && <span>Admin Menu</span>}
            {sidebarOpen ? (
              <PanelLeftClose size={16} aria-hidden="true" />
            ) : (
              <PanelLeftOpen size={16} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className={`sidebar-tab ${activeTab === "environments" ? "sidebar-tab-active" : ""}`}
            onClick={() => setActiveTab("environments")}
            title="All Developer Environments"
          >
            <Server size={16} aria-hidden="true" />
            {sidebarOpen && (
              <>
                <span>Environments</span>
                <span className="sidebar-tab-count">{adminEnvs.length}</span>
              </>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-tab ${activeTab === "accounts" ? "sidebar-tab-active" : ""}`}
            onClick={() => setActiveTab("accounts")}
            title="Manage Accounts"
          >
            <Users size={16} aria-hidden="true" />
            {sidebarOpen && (
              <>
                <span>Manage Accounts</span>
                <span className="sidebar-tab-count">
                  {visibleDevelopers.length}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-tab ${activeTab === "audit" ? "sidebar-tab-active" : ""}`}
            onClick={() => setActiveTab("audit")}
            title="Recent Audit Events"
          >
            <Activity size={16} aria-hidden="true" />
            {sidebarOpen && (
              <>
                <span>Audit Events</span>
                <span className="sidebar-tab-count">
                  {Math.min(auditEvents.length, 20)}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-tab ${activeTab === "settings" ? "sidebar-tab-active" : ""}`}
            onClick={() => setActiveTab("settings")}
            title="Settings"
          >
            <Settings size={16} aria-hidden="true" />
            {sidebarOpen && (
              <>
                <span>Settings</span>
                {resourceStatus && (
                  <span className="sidebar-tab-count">
                    {resourceStatus.limitPercent}%
                  </span>
                )}
              </>
            )}
          </button>
        </aside>

        <div className="admin-main">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <LayoutDashboard size={17} aria-hidden="true" />
                <span>Cluster &amp; Control Plane Overview</span>
              </h2>
            </div>
            {adminOverview ? (
              <div className="stat-grid">
                <div className="stat-card">
                  <div className="stat-icon" aria-hidden="true">
                    <Users size={18} />
                  </div>
                  <div>
                    <div className="muted">Users</div>
                    <div className="stat-value">{adminOverview.usersCount}</div>
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-icon" aria-hidden="true">
                    <FolderKanban size={18} />
                  </div>
                  <div>
                    <div className="muted">Projects</div>
                    <div className="stat-value">
                      {adminOverview.projectsCount}
                    </div>
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-icon" aria-hidden="true">
                    <Globe size={18} />
                  </div>
                  <div>
                    <div className="muted">Active Routes</div>
                    <div className="stat-value">
                      {adminOverview.activeRoutesCount}
                    </div>
                  </div>
                </div>
                <div className="stat-card">
                  <div className="stat-icon" aria-hidden="true">
                    <Server size={18} />
                  </div>
                  <div>
                    <div className="muted">Active Environments</div>
                    <div className="stat-value">{adminEnvs.length}</div>
                  </div>
                </div>
              </div>
            ) : (
              <p className="muted">Loading overview...</p>
            )}
          </section>

          {activeTab === "settings" && (
            <>
            <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Gauge size={17} aria-hidden="true" />
                <span>Physical Hardware Usage Limit</span>
              </h2>
              {resourceStatus?.limitReached && (
                <span className="badge badge-failed">Limit Reached</span>
              )}
            </div>
            <form
              onSubmit={handleSaveHardwareLimit}
              className="actions-row"
              style={{ alignItems: "flex-end", marginBottom: 14 }}
            >
              <div className="field" style={{ marginBottom: 0, maxWidth: 280 }}>
                <label htmlFor="hw-limit-percent">
                  Set physical hardware usage limit (%)
                </label>
                <input
                  id="hw-limit-percent"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  required
                  value={limitPercentInput}
                  onChange={(e) => setLimitPercentInput(e.target.value)}
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={limitSaving}
              >
                {limitSaving ? "Saving..." : "Save Limit"}
              </button>
              {limitMessage && (
                <span className="muted" role="status">
                  {limitMessage}
                </span>
              )}
            </form>
            {resourceStatus && (
              <div className="stat-grid">
                <div className="stat-card">
                  <div>
                    <div className="muted">CPU Usage vs Cap</div>
                    <div className="stat-value" style={{ fontSize: "1.1rem" }}>
                      {resourceStatus.usage.totalCpuCores} /{" "}
                      {resourceStatus.limits.cpuCores} cores
                    </div>
                    <div className="muted">
                      {resourceStatus.percentUsed.cpu}% of{" "}
                      {resourceStatus.capacity.cpuCores} host cores
                    </div>
                  </div>
                </div>
                <div className="stat-card">
                  <div>
                    <div className="muted">Memory Usage vs Cap</div>
                    <div className="stat-value" style={{ fontSize: "1.1rem" }}>
                      {(
                        resourceStatus.usage.totalMemoryBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(2)}{" "}
                      /{" "}
                      {(
                        resourceStatus.limits.memoryBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(2)}{" "}
                      GiB
                    </div>
                    <div className="muted">
                      {resourceStatus.percentUsed.memory}% of{" "}
                      {(
                        resourceStatus.capacity.memoryBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(2)}{" "}
                      GiB Docker RAM
                    </div>
                  </div>
                </div>
                <div className="stat-card">
                  <div>
                    <div className="muted">Disk Usage vs Cap</div>
                    <div className="stat-value" style={{ fontSize: "1.1rem" }}>
                      {(
                        resourceStatus.usage.totalDiskBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(1)}{" "}
                      /{" "}
                      {(
                        resourceStatus.limits.diskBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(1)}{" "}
                      GB
                    </div>
                    <div className="muted">
                      {resourceStatus.percentUsed.disk}% of{" "}
                      {(
                        resourceStatus.capacity.diskBytes /
                        (1024 * 1024 * 1024)
                      ).toFixed(1)}{" "}
                      GB disk
                    </div>
                  </div>
                </div>
              </div>
            )}
            </section>

            <section className="panel" style={{ marginTop: 18 }}>
              <div className="panel-header">
                <h2 className="panel-title">
                  <Clock size={17} aria-hidden="true" />
                  <span>Server Running Mode (Docker, Backend &amp; Frontend)</span>
                </h2>
                <span className="muted">
                  {scheduleEnabled
                    ? `Schedule-Based: ${scheduleStartTime} – ${scheduleStopTime}`
                    : "Run Every Time (Always On)"}
                </span>
              </div>
              <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
                Choose whether Ojiver runs continuously or starts and stops
                automatically on a daily schedule. Clicking Save immediately
                updates Windows Task Scheduler.
              </p>
              <form onSubmit={handleSaveDailySchedule}>
                <div
                  className="field"
                  style={{ marginBottom: 14 }}
                  role="group"
                  aria-label="Server running mode"
                >
                  <label style={{ marginBottom: 6 }}>Running Mode</label>
                  <div className="actions-row" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${!scheduleEnabled ? "btn-primary" : ""}`}
                      aria-pressed={!scheduleEnabled}
                      onClick={() => setScheduleEnabled(false)}
                    >
                      Run Every Time (Always On)
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${scheduleEnabled ? "btn-primary" : ""}`}
                      aria-pressed={scheduleEnabled}
                      onClick={() => setScheduleEnabled(true)}
                    >
                      Schedule-Based (Daily)
                    </button>
                  </div>
                </div>

                {scheduleEnabled ? (
                  <>
                    <div
                      className="grid-two"
                      style={{ gap: 12, maxWidth: 480, marginBottom: 12 }}
                    >
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label htmlFor="schedule-start-time">
                          Start Time (Daily)
                        </label>
                        <input
                          id="schedule-start-time"
                          type="time"
                          required
                          value={scheduleStartTime}
                          onChange={(e) => setScheduleStartTime(e.target.value)}
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label htmlFor="schedule-stop-time">
                          Stop Time (Daily)
                        </label>
                        <input
                          id="schedule-stop-time"
                          type="time"
                          required
                          value={scheduleStopTime}
                          onChange={(e) => setScheduleStopTime(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="field" style={{ marginBottom: 14 }}>
                      <label
                        htmlFor="schedule-keep-docker"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 8,
                          cursor: "pointer",
                          marginBottom: 0,
                        }}
                      >
                        <input
                          id="schedule-keep-docker"
                          type="checkbox"
                          checked={scheduleKeepDocker}
                          onChange={(e) =>
                            setScheduleKeepDocker(e.target.checked)
                          }
                          style={{ width: "auto" }}
                        />
                        <span>Keep Docker Desktop running after stop time</span>
                      </label>
                    </div>
                  </>
                ) : (
                  <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
                    Ojiver stays running continuously without daily auto-start
                    or auto-stop tasks.
                  </p>
                )}

                <div className="actions-row">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={scheduleSaving}
                  >
                    {scheduleSaving ? "Applying Mode..." : "Save Mode & Schedule"}
                  </button>
                  {scheduleMessage && (
                    <span className="muted" role="status">
                      {scheduleMessage}
                    </span>
                  )}
                </div>
              </form>
            </section>
            </>
          )}

          {activeTab === "accounts" && (
            <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <Users size={17} aria-hidden="true" />
            <span>Create &amp; Manage Developer Accounts</span>
          </h2>
        </div>
        <form
          onSubmit={handleCreateDeveloper}
          className="actions-row"
          style={{ marginBottom: 16, alignItems: "flex-end" }}
        >
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="dev-name">Name</label>
            <input
              id="dev-name"
              type="text"
              required
              minLength={2}
              placeholder="Developer Name"
              value={newDevName}
              onChange={(e) => setNewDevName(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="dev-email">Email</label>
            <input
              id="dev-email"
              type="email"
              required
              placeholder="developer@example.com"
              value={newDevEmail}
              onChange={(e) => setNewDevEmail(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="dev-pass">Password (8+ chars)</label>
            <div className="actions-row">
              <input
                id="dev-pass"
                type={showNewDevPassword ? "text" : "password"}
                required
                minLength={8}
                value={newDevPassword}
                onChange={(e) => setNewDevPassword(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setNewDevPassword(generateStrongPassword());
                  setShowNewDevPassword(true);
                }}
              >
                <KeyRound size={14} aria-hidden="true" />
                <span>Auto-generate</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowNewDevPassword((v) => !v)}
              >
                {showNewDevPassword ? (
                  <EyeOff size={14} aria-hidden="true" />
                ) : (
                  <Eye size={14} aria-hidden="true" />
                )}
                <span>{showNewDevPassword ? "Hide" : "Show"}</span>
              </button>
              {newDevPassword && (
                <CopyButton value={newDevPassword} label="Copy" />
              )}
            </div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="dev-role">Role</label>
            <select
              id="dev-role"
              value={newDevRole}
              onChange={(e) =>
                setNewDevRole(e.target.value as "DEVELOPER" | "ADMIN")
              }
            >
              <option value="DEVELOPER">DEVELOPER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
          </div>
          <div>
            <button className="btn btn-primary" type="submit">
              <UserPlus size={15} aria-hidden="true" />
              <span>Create Account</span>
            </button>
          </div>
        </form>

        {createdCredentials && (
          <div className="success-banner">
            <div
              className="actions-row"
              style={{ justifyContent: "space-between", alignItems: "center" }}
            >
              <div>
                <strong>Account created.</strong> Share these credentials with
                the developer:
                <div className="mono" style={{ marginTop: 6, fontSize: "0.85rem" }}>
                  Email: {createdCredentials.email} | Password:{" "}
                  {createdCredentials.password}
                </div>
              </div>
              <div className="actions-row">
                <CopyButton
                  value={`Email: ${createdCredentials.email}\nPassword: ${createdCredentials.password}`}
                  label="Copy Credentials"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setCreatedCredentials(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>OS Containers</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleDevelopers.map((dev) => (
                  <tr key={dev.id}>
                    <td style={{ fontWeight: 500 }}>{dev.display_name}</td>
                    <td className="mono">{dev.email}</td>
                    <td>
                      <span className="role-pill">{dev.role}</span>
                    </td>
                    <td className="mono">{dev.environments_count ?? 0}</td>
                    <td>
                      <span
                        className={`status-badge ${dev.status === "ACTIVE" ? "status-READY" : "status-FAILED"}`}
                      >
                        {dev.status}
                      </span>
                    </td>
                    <td>
                      <div className="actions-row">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={dev.id === user.id}
                          onClick={() => handleToggleUserStatus(dev)}
                        >
                          {dev.status === "ACTIVE" ? (
                            <UserX size={14} aria-hidden="true" />
                          ) : (
                            <UserCheck size={14} aria-hidden="true" />
                          )}
                          <span>
                            {dev.status === "ACTIVE" ? "Disable" : "Enable"}
                          </span>
                        </button>
                        {dev.role !== "ADMIN" && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setDeleteTarget(dev)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
            </section>
          )}

          {activeTab === "environments" && (
            <>
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    <Server size={17} aria-hidden="true" />
                    <span>All Developer Environments</span>
                  </h2>
                  <span className="muted">
                    Showing {filteredEnvs.length} of {adminEnvs.length} — Click an
                    environment to expand routes
                  </span>
                </div>

                <div className="actions-row" style={{ marginBottom: 14 }}>
                  <div
                    className="field"
                    style={{ marginBottom: 0, flex: "1 1 280px" }}
                  >
                    <label htmlFor="admin-env-filter">
                      Filter by Container Name, ID, or Owner
                    </label>
                    <div className="actions-row">
                      <Search
                        size={16}
                        color="var(--muted)"
                        aria-hidden="true"
                      />
                      <input
                        id="admin-env-filter"
                        type="text"
                        placeholder="e.g. ojiver-env-e39ca349cf9"
                        value={envFilter}
                        onChange={(e) => setEnvFilter(e.target.value)}
                        style={{ flex: 1, minWidth: 200 }}
                      />
                      {envFilter && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setEnvFilter("");
                            setDebouncedEnvFilter("");
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label htmlFor="admin-env-state-filter">State</label>
                    <select
                      id="admin-env-state-filter"
                      value={envStateFilter}
                      onChange={(e) => setEnvStateFilter(e.target.value)}
                    >
                      <option value="ALL">All states</option>
                      <option value="READY">READY</option>
                      <option value="PROVISIONING">PROVISIONING</option>
                      <option value="STOPPED">STOPPED</option>
                      <option value="FAILED">FAILED</option>
                    </select>
                  </div>
                </div>

                {filteredEnvs.length === 0 ? (
                  <p className="muted">
                    {adminEnvs.length === 0
                      ? "No active environments across developers."
                      : "No environments match your filter."}
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Owner</th>
                          <th>Container</th>
                          <th>State</th>
                          <th>Resources</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredEnvs.map((env) => {
                          const isExpanded = selectedEnvId === env.id;
                          return (
                            <Fragment key={env.id}>
                              <tr
                                className="env-row-clickable"
                                onClick={() => toggleExpandEnv(env.id)}
                                aria-expanded={isExpanded}
                              >
                                <td>
                                  <div style={{ fontWeight: 500 }}>
                                    {env.owner_name ?? env.owner_user_id}
                                  </div>
                                  {env.owner_email && (
                                    <div
                                      className="mono muted"
                                      style={{ fontSize: "0.78rem" }}
                                    >
                                      {env.owner_email}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <div
                                    className="mono"
                                    style={{ fontWeight: 600 }}
                                  >
                                    {env.docker_container_name}
                                  </div>
                                  <div
                                    className="mono muted"
                                    style={{ fontSize: "0.78rem" }}
                                  >
                                    ID: {env.id}
                                  </div>
                                  {env.ssh_port && (
                                    <div
                                      className="mono muted"
                                      style={{ fontSize: "0.78rem" }}
                                    >
                                      ssh -p {env.ssh_port} dev@127.0.0.1
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <span
                                    className={`status-badge status-${env.state}`}
                                  >
                                    {env.state}
                                  </span>
                                </td>
                                <td className="mono">
                                  <div>
                                    {env.requested_cpu} vCPU /{" "}
                                    {Math.round(
                                      Number(env.requested_memory_bytes) /
                                        (1024 * 1024),
                                    )}{" "}
                                    MB
                                  </div>
                                  <div
                                    className="muted"
                                    style={{ fontSize: "0.78rem" }}
                                  >
                                    {env.expires_at
                                      ? `Auto-delete: ${new Date(env.expires_at).toLocaleDateString()} (${env.auto_delete_months ?? "?"} mo)`
                                      : "Run forever"}
                                  </div>
                                </td>
                                <td onClick={(e) => e.stopPropagation()}>
                                  <div className="actions-row">
                                    {env.state === "READY" && (
                                      <a
                                        className="btn btn-primary btn-sm"
                                        href={`${
                                          tunnel?.running && tunnel.publicUrl
                                            ? tunnel.publicUrl
                                            : "http://127.0.0.1:18080"
                                        }/env/${env.slug}/terminal/`}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        <Terminal
                                          size={14}
                                          aria-hidden="true"
                                        />
                                        <span>Web Terminal</span>
                                      </a>
                                    )}
                                    <Link
                                      href={`/environments/${env.id}/setup`}
                                      className="btn btn-sm"
                                    >
                                      <BookOpen size={14} aria-hidden="true" />
                                      <span>Info &amp; Setup</span>
                                    </Link>
                                    <button
                                      type="button"
                                      className={`btn btn-sm ${isExpanded ? "btn-active" : ""}`}
                                      onClick={() => toggleExpandEnv(env.id)}
                                    >
                                      <Globe size={14} aria-hidden="true" />
                                      <span>Routes</span>
                                      {isExpanded ? (
                                        <ChevronUp
                                          size={14}
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <ChevronDown
                                          size={14}
                                          aria-hidden="true"
                                        />
                                      )}
                                    </button>
                                    {env.state === "STOPPED" ||
                                    env.state === "FAILED" ? (
                                      <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() =>
                                          handleAdminEnvAction(env.id, "start")
                                        }
                                      >
                                        <Play size={14} aria-hidden="true" />
                                        <span>Start</span>
                                      </button>
                                    ) : null}
                                    {env.state === "READY" ? (
                                      <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() =>
                                          handleAdminEnvAction(env.id, "stop")
                                        }
                                      >
                                        <Square size={14} aria-hidden="true" />
                                        <span>Stop</span>
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      className="btn btn-danger btn-sm"
                                      onClick={() =>
                                        handleAdminEnvAction(env.id, "delete")
                                      }
                                    >
                                      <Trash2 size={14} aria-hidden="true" />
                                      <span>Delete</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr>
                                  <td colSpan={5} className="env-expanded-cell">
                                    <EnvironmentRoutesPanel
                                      environmentId={env.id}
                                      environmentName={
                                        env.docker_container_name
                                      }
                                      tunnel={tunnel}
                                      embedded
                                      onError={setError}
                                    />
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {activeTab === "audit" && (
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Activity size={17} aria-hidden="true" />
                  <span>Recent Audit Events</span>
                </h2>
                <span className="muted">Auto-expires after 3 days</span>
              </div>
              {auditEvents.length === 0 ? (
                <p className="muted">No audit events recorded yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Action</th>
                        <th>Resource</th>
                        <th>Timestamp</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditEvents.slice(0, 20).map((ev) => (
                        <tr key={ev.id}>
                          <td className="mono">{ev.action}</td>
                          <td className="mono">
                            {ev.resource_type}:{ev.resource_id}
                          </td>
                          <td className="muted">{ev.created_at}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dev-title"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            zIndex: 50,
          }}
        >
          <div
            className="panel"
            style={{
              maxWidth: 460,
              width: "100%",
              margin: 0,
              boxShadow: "0 20px 40px rgba(15, 23, 42, 0.18)",
            }}
          >
            <div className="panel-header">
              <h2 id="delete-dev-title" className="panel-title">
                <Trash2 size={18} color="var(--danger)" aria-hidden="true" />
                <span>Confirm Developer Account Deletion</span>
              </h2>
            </div>
            <p style={{ marginTop: 0 }}>
              Are you sure you want to delete{" "}
              <strong>{deleteTarget.display_name}</strong> (
              <span className="mono">{deleteTarget.email}</span>)?
            </p>
            <p className="muted">
              This will permanently remove their account and delete{" "}
              <strong>
                {
                  adminEnvs.filter((e) => e.owner_user_id === deleteTarget.id)
                    .length
                }
              </strong>{" "}
              OS container(s), including inner Docker data and gateway routes.
            </p>
            <div className="actions-row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn"
                disabled={deletePending}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deletePending}
                onClick={handleConfirmDeleteDeveloper}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>
                  {deletePending ? "Deleting..." : "Delete Account & Containers"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
