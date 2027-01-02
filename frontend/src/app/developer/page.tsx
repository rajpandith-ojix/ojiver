"use client";

import {
  Activity,
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Globe,
  Play,
  Plus,
  Server,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import {
  ControlPlaneHeader,
  TunnelStatusBanner,
} from "../../components/ControlPlaneHeader";
import { EnvironmentRoutesPanel } from "../../components/EnvironmentRoutesPanel";
import { LoginPanel } from "../../components/LoginPanel";
import {
  ojiverApi,
  type AuditEvent,
  type Environment,
  type HardwareResourceStatus,
  type TunnelStatus,
  type User,
} from "../../lib/api";

export default function DeveloperPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [resourceStatus, setResourceStatus] =
    useState<HardwareResourceStatus | null>(null);
  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [namingMode, setNamingMode] = useState<"random" | "custom">("random");
  const [reqName, setReqName] = useState("");
  const [reqCpu, setReqCpu] = useState("1");
  const [reqMem, setReqMem] = useState("768");
  const [memUnit, setMemUnit] = useState<"MB" | "GB">("MB");
  const [reqStorage, setReqStorage] = useState("10");
  const [reqSshKey, setReqSshKey] = useState("");
  const [retentionMode, setRetentionMode] = useState<"forever" | "date">("forever");
  const [expiryDate, setExpiryDate] = useState("");

  const loadWorkspace = useCallback(async (currentUser: User) => {
    setDataLoading(true);
    setError(null);
    try {
      const [envData, tunnelData, auditData, hwData] = await Promise.all([
        ojiverApi.listEnvironments(),
        ojiverApi.tunnelStatus(),
        ojiverApi.listAuditEvents(),
        ojiverApi.resourceStatus(),
      ]);
      setEnvironments(
        envData.environments.filter((e) => e.owner_user_id === currentUser.id),
      );
      setTunnel(tunnelData.tunnel);
      setAuditEvents(auditData.events);
      setResourceStatus(hwData.resources);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workspace");
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    ojiverApi
      .me()
      .then((res) => {
        setUser(res.user);
        return loadWorkspace(res.user);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setAuthLoading(false));
  }, [loadWorkspace]);

  const handleLogout = async () => {
    await ojiverApi.logout();
    setUser(null);
    setEnvironments([]);
    setSelectedEnvId(null);
  };

  const handleMemUnitChange = (nextUnit: "MB" | "GB") => {
    if (nextUnit === memUnit) return;
    const current = Number(reqMem);
    if (Number.isFinite(current) && current > 0) {
      if (nextUnit === "GB") {
        setReqMem(Number((current / 1024).toFixed(2)).toString());
      } else {
        setReqMem(String(Math.round(current * 1024)));
      }
    }
    setMemUnit(nextUnit);
  };

  const handleRequestEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    const parsedMem = Number(reqMem);
    const memoryMb =
      memUnit === "GB" ? Math.round(parsedMem * 1024) : Math.round(parsedMem);
    try {
      await ojiverApi.requestEnvironment({
        ...(namingMode === "custom" && reqName.trim()
          ? { name: reqName.trim().toLowerCase() }
          : {}),
        cpuCores: Number(reqCpu),
        memoryMb,
        storageGb: Number(reqStorage),
        ...(reqSshKey.trim() ? { sshPublicKey: reqSshKey.trim() } : {}),
        expiresAt:
          retentionMode === "date" && expiryDate
            ? new Date(`${expiryDate}T23:59:59`).toISOString()
            : null,
      });
      setReqName("");
      setReqSshKey("");
      setExpiryDate("");
      await loadWorkspace(user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to request environment",
      );
    }
  };

  const handleEnvAction = async (
    envId: string,
    action: "start" | "stop" | "delete",
  ) => {
    if (!user) return;
    if (
      action === "delete" &&
      !window.confirm(
        "Delete this environment, its inner Docker data, and its routes?",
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
      await loadWorkspace(user);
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
        title="Developer Sign In"
        subtitle="Sign in with the email and password created by your Ojiver administrator."
        onSuccess={async (signedInUser) => {
          setUser(signedInUser);
          await loadWorkspace(signedInUser);
        }}
      />
    );
  }

  const toggleExpandEnv = (envId: string) => {
    setSelectedEnvId((prev) => (prev === envId ? null : envId));
  };

  return (
    <main className="shell">
      <ControlPlaneHeader
        user={user}
        activeRoute="developer"
        refreshing={dataLoading}
        onRefresh={() => loadWorkspace(user)}
        onLogout={handleLogout}
      />

      {error && (
        <div className="error-banner" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <TunnelStatusBanner tunnel={tunnel} />

      <div className="workspace-split">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Plus size={17} aria-hidden="true" />
              <span>Request Ubuntu environment</span>
            </h2>
          </div>
          <form onSubmit={handleRequestEnv}>
            <div className="field">
              <label htmlFor="env-naming-mode">Environment Naming</label>
              <select
                id="env-naming-mode"
                value={namingMode}
                onChange={(e) =>
                  setNamingMode(e.target.value as "random" | "custom")
                }
              >
                <option value="random">Random name (auto-generated)</option>
                <option value="custom">Custom name</option>
              </select>
            </div>
            {namingMode === "custom" && (
              <div className="field">
                <label htmlFor="env-name">Environment Name</label>
                <input
                  id="env-name"
                  type="text"
                  placeholder="e.g. my-ubuntu-dev"
                  minLength={3}
                  maxLength={42}
                  pattern="[a-z0-9][a-z0-9-]{1,40}[a-z0-9]"
                  title="3-42 lowercase letters, numbers, or hyphens (must start and end with a letter or number)"
                  required
                  value={reqName}
                  onChange={(e) =>
                    setReqName(
                      e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                    )
                  }
                />
                <p className="muted" style={{ marginTop: 4, marginBottom: 0 }}>
                  Docker container:{" "}
                  <span className="mono">
                    ojiver-env-{reqName.trim() || "<name>"}
                  </span>{" "}
                  · 3–42 lowercase letters, numbers, or hyphens
                </p>
              </div>
            )}
            <div className="grid-two" style={{ gap: 12 }}>
              <div className="field">
                <label htmlFor="env-cpu">CPU Cores</label>
                <input
                  id="env-cpu"
                  type="number"
                  step="0.25"
                  min="0.25"
                  max={
                    resourceStatus
                      ? Math.max(
                          0.25,
                          Number(
                            (
                              resourceStatus.limits.cpuCores -
                              resourceStatus.usage.totalCpuCores
                            ).toFixed(2),
                          ),
                        )
                      : undefined
                  }
                  value={reqCpu}
                  onChange={(e) => setReqCpu(e.target.value)}
                />
              </div>
              <div className="field">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <label htmlFor="env-mem" style={{ marginBottom: 0 }}>
                    Memory ({memUnit})
                  </label>
                  <select
                    aria-label="Memory unit"
                    value={memUnit}
                    onChange={(e) =>
                      handleMemUnitChange(e.target.value as "MB" | "GB")
                    }
                    style={{
                      width: "auto",
                      padding: "2px 6px",
                      fontSize: "0.78rem",
                      marginBottom: 4,
                    }}
                  >
                    <option value="MB">MB</option>
                    <option value="GB">GB</option>
                  </select>
                </div>
                <input
                  id="env-mem"
                  type="number"
                  step={memUnit === "GB" ? "any" : "1"}
                  min={memUnit === "GB" ? "0.25" : "256"}
                  max={
                    resourceStatus
                      ? memUnit === "GB"
                        ? Math.max(
                            0.25,
                            Math.floor(
                              ((resourceStatus.limits.memoryBytes -
                                resourceStatus.usage.totalMemoryBytes) /
                                (1024 * 1024 * 1024)) *
                                100,
                            ) / 100,
                          )
                        : Math.max(
                            256,
                            Math.floor(
                              (resourceStatus.limits.memoryBytes -
                                resourceStatus.usage.totalMemoryBytes) /
                                (1024 * 1024),
                            ),
                          )
                      : undefined
                  }
                  value={reqMem}
                  onChange={(e) => setReqMem(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="env-storage">
                Storage Target (GB, soft-monitored)
              </label>
              <input
                id="env-storage"
                type="number"
                min="1"
                max={
                  resourceStatus
                    ? Math.max(
                        1,
                        Math.floor(
                          (resourceStatus.limits.diskBytes -
                            resourceStatus.usage.totalDiskBytes) /
                            (1024 * 1024 * 1024),
                        ),
                      )
                    : undefined
                }
                value={reqStorage}
                onChange={(e) => setReqStorage(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="env-ssh-key">
                SSH Public Key (optional, for remote SSH)
              </label>
              <input
                id="env-ssh-key"
                type="text"
                placeholder="ssh-ed25519 AAAA... developer@laptop"
                value={reqSshKey}
                onChange={(e) => setReqSshKey(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="env-retention-mode">Auto-Delete Policy</label>
              <select
                id="env-retention-mode"
                value={retentionMode}
                onChange={(e) =>
                  setRetentionMode(e.target.value as "forever" | "date")
                }
              >
                <option value="forever">Run Forever</option>
                <option value="date">Select expiry date</option>
              </select>
            </div>
            {retentionMode === "date" && (
              <>
                <div className="field">
                  <label htmlFor="env-expiry-date">Expiry Date</label>
                  <input
                    id="env-expiry-date"
                    type="date"
                    min={new Date(Date.now() + 86_400_000)
                      .toISOString()
                      .slice(0, 10)}
                    required
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                  />
                </div>
                <p className="muted" style={{ marginTop: -4, marginBottom: 14 }}>
                  When this expiry date passes, Ojiver automatically deletes the
                  environment, its inner Docker data, routes, and the associated
                  project.
                </p>
              </>
            )}
            {resourceStatus?.limitReached && (
              <div
                className="error-banner"
                role="alert"
                style={{ marginBottom: 14 }}
              >
                <AlertCircle size={16} aria-hidden="true" />
                <span>
                  Physical hardware limit reached. Contact administrator.
                </span>
              </div>
            )}
            {resourceStatus && (
              <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
                Cluster limit: {resourceStatus.limitPercent}% · CPU{" "}
                {resourceStatus.usage.totalCpuCores}/
                {resourceStatus.limits.cpuCores} cores · RAM{" "}
                {(
                  resourceStatus.usage.totalMemoryBytes /
                  (1024 * 1024 * 1024)
                ).toFixed(2)}
                /
                {(
                  resourceStatus.limits.memoryBytes /
                  (1024 * 1024 * 1024)
                ).toFixed(2)}{" "}
                GiB · Disk{" "}
                {(
                  resourceStatus.usage.totalDiskBytes /
                  (1024 * 1024 * 1024)
                ).toFixed(1)}
                /
                {(
                  resourceStatus.limits.diskBytes /
                  (1024 * 1024 * 1024)
                ).toFixed(1)}{" "}
                GB
              </p>
            )}
            <button
              className="btn btn-primary"
              type="submit"
              disabled={Boolean(resourceStatus?.limitReached)}
              style={{ width: "100%" }}
            >
              <Server size={15} aria-hidden="true" />
              <span>Provision Ubuntu environment</span>
            </button>
          </form>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Server size={17} aria-hidden="true" />
              <span>My Environments</span>
            </h2>
            <span className="muted">Click an environment to expand routes</span>
          </div>
          {environments.length === 0 ? (
            <p className="muted">
              No environments yet. Use the form on the left to provision an
              Ubuntu 24.04 DinD container.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Container / Slug</th>
                    <th>State</th>
                    <th>Resources</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {environments.map((env) => {
                    const isExpanded = selectedEnvId === env.id;
                    return (
                      <Fragment key={env.id}>
                        <tr
                          className="env-row-clickable"
                          onClick={() => toggleExpandEnv(env.id)}
                          aria-expanded={isExpanded}
                        >
                          <td>
                            <div className="mono" style={{ fontWeight: 600 }}>
                              {env.docker_container_name}
                            </div>
                            <div className="mono muted" style={{ fontSize: "0.78rem" }}>
                              ID: {env.id}
                            </div>
                            <div className="muted">{env.profile_id}</div>
                            {env.ssh_port && (
                              <div className="mono muted" style={{ fontSize: "0.78rem" }}>
                                ssh -p {env.ssh_port} dev@127.0.0.1
                              </div>
                            )}
                            {env.failure_message && (
                              <div className="muted" style={{ color: "var(--danger)" }}>
                                {env.failure_message}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className={`status-badge status-${env.state}`}>
                              {env.state}
                            </span>
                          </td>
                          <td className="mono">
                            <div>
                              {env.requested_cpu} vCPU /{" "}
                              {Math.round(
                                Number(env.requested_memory_bytes) / (1024 * 1024),
                              )}{" "}
                              MB
                            </div>
                            <div className="muted" style={{ fontSize: "0.78rem" }}>
                              {env.expires_at
                                ? `Auto-delete: ${new Date(env.expires_at).toLocaleDateString()}${env.auto_delete_months ? ` (${env.auto_delete_months} mo)` : ""}`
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
                                  <Terminal size={14} aria-hidden="true" />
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
                                  <ChevronUp size={14} aria-hidden="true" />
                                ) : (
                                  <ChevronDown size={14} aria-hidden="true" />
                                )}
                              </button>
                              {env.state === "STOPPED" || env.state === "FAILED" ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => handleEnvAction(env.id, "start")}
                                >
                                  <Play size={14} aria-hidden="true" />
                                  <span>Start</span>
                                </button>
                              ) : null}
                              {env.state === "READY" ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => handleEnvAction(env.id, "stop")}
                                >
                                  <Square size={14} aria-hidden="true" />
                                  <span>Stop</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => handleEnvAction(env.id, "delete")}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={4} className="env-expanded-cell">
                              <EnvironmentRoutesPanel
                                environmentId={env.id}
                                environmentName={env.docker_container_name}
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
      </div>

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
    </main>
  );
}
