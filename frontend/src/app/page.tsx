"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ojiverApi,
  type AdminOverview,
  type AuditEvent,
  type DeveloperSummary,
  type Environment,
  type RemoteRoute,
  type TunnelStatus,
  type User,
} from "../lib/api";

type ViewMode = "developer" | "admin";

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>("developer");

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginPending, setLoginPending] = useState(false);

  // Developer workspace state
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);
  const [routes, setRoutes] = useState<RemoteRoute[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  // Request environment form
  const [reqCpu, setReqCpu] = useState("1");
  const [reqMem, setReqMem] = useState("768");
  const [reqStorage, setReqStorage] = useState("10");
  const [reqSshKey, setReqSshKey] = useState("");

  // Register route form
  const [routeAppName, setRouteAppName] = useState("web");
  const [routePort, setRoutePort] = useState("3000");

  // Admin state
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);
  const [adminDevelopers, setAdminDevelopers] = useState<DeveloperSummary[]>([]);
  const [adminEnvs, setAdminEnvs] = useState<Environment[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  // Admin create developer form
  const [newDevName, setNewDevName] = useState("");
  const [newDevEmail, setNewDevEmail] = useState("");
  const [newDevPassword, setNewDevPassword] = useState("");
  const [newDevRole, setNewDevRole] = useState<"DEVELOPER" | "ADMIN">("DEVELOPER");

  const loadWorkspace = useCallback(async (currentUser: User) => {
    setDataLoading(true);
    setError(null);
    try {
      const [envData, tunnelData] = await Promise.all([
        ojiverApi.listEnvironments(),
        ojiverApi.tunnelStatus(),
      ]);
      setEnvironments(envData.environments);
      setTunnel(tunnelData.tunnel);
      if (currentUser.role === "ADMIN") {
        const [ov, devs, allEnvs, audit] = await Promise.all([
          ojiverApi.adminOverview(),
          ojiverApi.adminDevelopers(),
          ojiverApi.adminEnvironments(),
          ojiverApi.adminAuditEvents(),
        ]);
        setAdminOverview(ov.overview);
        setAdminDevelopers(devs.developers);
        setAdminEnvs(allEnvs.environments);
        setAuditEvents(audit.events);
      }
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

  const loadRoutesForEnv = async (envId: string) => {
    setSelectedEnvId(envId);
    setError(null);
    try {
      const res = await ojiverApi.listRoutes(envId);
      setRoutes(res.routes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load routes");
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginPending(true);
    setError(null);
    try {
      const res = await ojiverApi.login(email, password);
      setUser(res.user);
      setPassword("");
      await loadWorkspace(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setLoginPending(false);
    }
  };

  const handleLogout = async () => {
    await ojiverApi.logout();
    setUser(null);
    setEnvironments([]);
    setRoutes([]);
    setSelectedEnvId(null);
  };

  const handleRequestEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    try {
      await ojiverApi.requestEnvironment({
        cpuCores: Number(reqCpu),
        memoryMb: Number(reqMem),
        storageGb: Number(reqStorage),
        ...(reqSshKey.trim() ? { sshPublicKey: reqSshKey.trim() } : {}),
      });
      setReqSshKey("");
      await loadWorkspace(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to request environment");
    }
  };

  const handleEnvAction = async (
    envId: string,
    action: "start" | "stop" | "delete",
  ) => {
    if (!user) return;
    if (
      action === "delete" &&
      !window.confirm("Delete this environment, its inner Docker data, and its routes?")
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
      setError(err instanceof Error ? err.message : `Failed to ${action} environment`);
    }
  };

  const handleRegisterRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEnvId) return;
    setError(null);
    try {
      await ojiverApi.registerRoute(selectedEnvId, routeAppName, Number(routePort));
      await loadRoutesForEnv(selectedEnvId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register route");
    }
  };

  const handleRemoveRoute = async (routeId: string) => {
    if (!selectedEnvId) return;
    if (!window.confirm("Remove this route from the Caddy gateway?")) return;
    setError(null);
    try {
      await ojiverApi.removeRoute(routeId);
      await loadRoutesForEnv(selectedEnvId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove route");
    }
  };

  const handleCreateDeveloper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    try {
      await ojiverApi.createDeveloper({
        displayName: newDevName,
        email: newDevEmail,
        password: newDevPassword,
        role: newDevRole,
      });
      setNewDevName("");
      setNewDevEmail("");
      setNewDevPassword("");
      await loadWorkspace(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user");
    }
  };

  const handleToggleUserStatus = async (dev: DeveloperSummary) => {
    if (!user) return;
    const nextStatus = dev.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    setError(null);
    try {
      await ojiverApi.updateDeveloperStatus(dev.id, nextStatus);
      await loadWorkspace(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user status");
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
      <main className="shell" style={{ maxWidth: 440, marginTop: 48 }}>
        <div className="panel">
          <h1 style={{ marginTop: 0, fontSize: "1.35rem" }}>Ojiver Sign In</h1>
          <p className="muted">
            Sign in with your Ojiver developer or administrator account.
          </p>
          {error && <div className="error-banner" role="alert">{error}</div>}
          <form onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="login-email">Email</label>
              <input
                id="login-email"
                type="email"
                required
                placeholder="email@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="login-password">Password</label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" type="submit" disabled={loginPending}>
              {loginPending ? "Signing in..." : "Sign in"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          <h1>Ojiver Control Plane</h1>
          <span className="muted">
            {user.displayName} ({user.role})
          </span>
        </div>
        <nav className="nav-tabs" aria-label="Primary navigation">
          <button
            type="button"
            className={`btn ${view === "developer" ? "btn-active" : ""}`}
            onClick={() => setView("developer")}
          >
            Developer Workspace
          </button>
          {user.role === "ADMIN" && (
            <button
              type="button"
              className={`btn ${view === "admin" ? "btn-active" : ""}`}
              onClick={() => setView("admin")}
            >
              Admin Overview
            </button>
          )}
          <button type="button" className="btn" onClick={() => loadWorkspace(user)}>
            {dataLoading ? "Refreshing..." : "Refresh"}
          </button>
          <button type="button" className="btn" onClick={handleLogout}>
            Sign out
          </button>
        </nav>
      </header>

      {error && <div className="error-banner" role="alert">{error}</div>}

      <section className="panel" aria-label="Gateway and tunnel status">
        <h2>Remote Gateway Status</h2>
        {tunnel ? (
          <p style={{ margin: 0 }}>
            <span className={`status-badge ${tunnel.running ? "status-READY" : ""}`}>
              {tunnel.running ? "TUNNEL ACTIVE" : "TUNNEL INACTIVE"}
            </span>{" "}
            <span className="mono">
              {tunnel.publicUrl ?? "Local gateway only (127.0.0.1:18080)"}
            </span>{" "}
            <span className="muted">({tunnel.note})</span>
          </p>
        ) : (
          <p className="muted">Loading tunnel status...</p>
        )}
      </section>

      {view === "developer" && (
        <>
          <section className="panel">
            <h2>Request Ubuntu DinD OS Container</h2>
            <form onSubmit={handleRequestEnv}>
              <div className="grid-two" style={{ gap: 12 }}>
                <div className="field">
                  <label htmlFor="env-cpu">CPU Cores</label>
                  <input
                    id="env-cpu"
                    type="number"
                    step="0.25"
                    min="0.25"
                    max="4"
                    value={reqCpu}
                    onChange={(e) => setReqCpu(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="env-mem">Memory (MB)</label>
                  <input
                    id="env-mem"
                    type="number"
                    min="256"
                    max="2048"
                    value={reqMem}
                    onChange={(e) => setReqMem(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid-two" style={{ gap: 12 }}>
                <div className="field">
                  <label htmlFor="env-storage">Storage Target (GB, soft-monitored)</label>
                  <input
                    id="env-storage"
                    type="number"
                    min="1"
                    max="50"
                    value={reqStorage}
                    onChange={(e) => setReqStorage(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="env-ssh-key">SSH Public Key (optional, for remote SSH)</label>
                  <input
                    id="env-ssh-key"
                    type="text"
                    placeholder="ssh-ed25519 AAAA... developer@laptop"
                    value={reqSshKey}
                    onChange={(e) => setReqSshKey(e.target.value)}
                  />
                </div>
              </div>
              <button className="btn btn-primary" type="submit">
                Provision Ubuntu DinD Environment
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>My Environments</h2>
            {environments.length === 0 ? (
              <p className="muted">
                No environments yet. Use the form above to provision an Ubuntu 24.04 DinD container.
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
                    {environments.map((env) => (
                      <tr key={env.id}>
                        <td>
                          <div className="mono">{env.docker_container_name}</div>
                          <div className="mono muted" style={{ fontSize: "0.8rem" }}>
                            ID: {env.id}
                          </div>
                          <div className="muted">{env.profile_id}</div>
                          {env.ssh_port && (
                            <div className="mono muted" style={{ fontSize: "0.8rem" }}>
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
                          {env.requested_cpu} vCPU /{" "}
                          {Math.round(Number(env.requested_memory_bytes) / (1024 * 1024))} MB
                        </td>
                        <td>
                          <div className="actions-row">
                            {env.state === "READY" && (
                              <a
                                className="btn btn-primary"
                                href={`${
                                  tunnel?.running && tunnel.publicUrl
                                    ? tunnel.publicUrl
                                    : "http://127.0.0.1:18080"
                                }/env/${env.slug}/terminal/`}
                                target="_blank"
                                rel="noreferrer"
                                style={{ textDecoration: "none" }}
                              >
                                Web Terminal
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn"
                              onClick={() => loadRoutesForEnv(env.id)}
                            >
                              Routes
                            </button>
                            {env.state === "STOPPED" || env.state === "FAILED" ? (
                              <button
                                type="button"
                                className="btn"
                                onClick={() => handleEnvAction(env.id, "start")}
                              >
                                Start
                              </button>
                            ) : null}
                            {env.state === "READY" ? (
                              <button
                                type="button"
                                className="btn"
                                onClick={() => handleEnvAction(env.id, "stop")}
                              >
                                Stop
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-danger"
                              onClick={() => handleEnvAction(env.id, "delete")}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedEnvId && (
            <section className="panel">
              <h2>Application Routes for Selected Environment</h2>
              <form onSubmit={handleRegisterRoute} className="actions-row" style={{ marginBottom: 16 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="route-app">App Name</label>
                  <input
                    id="route-app"
                    type="text"
                    required
                    value={routeAppName}
                    onChange={(e) => setRouteAppName(e.target.value)}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="route-port">Internal Port</label>
                  <input
                    id="route-port"
                    type="number"
                    min="1"
                    max="65535"
                    required
                    value={routePort}
                    onChange={(e) => setRoutePort(e.target.value)}
                  />
                </div>
                <div style={{ alignSelf: "flex-end" }}>
                  <button className="btn btn-primary" type="submit">
                    Register Route
                  </button>
                </div>
              </form>

              {routes.length === 0 ? (
                <p className="muted">No active HTTP routes for this environment.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Path Prefix</th>
                        <th>Target</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {routes.map((r) => (
                        <tr key={r.id}>
                          <td className="mono">{r.path_prefix}</td>
                          <td className="mono">{r.target}</td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-danger"
                              onClick={() => handleRemoveRoute(r.id)}
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {view === "admin" && user.role === "ADMIN" && (
        <>
          <section className="panel">
            <h2>Cluster & Control Plane Overview</h2>
            {adminOverview ? (
              <div className="actions-row" style={{ gap: 24 }}>
                <div>
                  <div className="muted">Users</div>
                  <strong>{adminOverview.usersCount}</strong>
                </div>
                <div>
                  <div className="muted">Projects</div>
                  <strong>{adminOverview.projectsCount}</strong>
                </div>
                <div>
                  <div className="muted">Active Routes</div>
                  <strong>{adminOverview.activeRoutesCount}</strong>
                </div>
              </div>
            ) : (
              <p className="muted">Loading overview...</p>
            )}
          </section>

          <section className="panel">
            <h2>Users &amp; Developers</h2>
            <form onSubmit={handleCreateDeveloper} className="actions-row" style={{ marginBottom: 16 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="dev-name">Name</label>
                <input
                  id="dev-name"
                  type="text"
                  required
                  minLength={2}
                  placeholder="Your Name"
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
                  placeholder="email@example.com"
                  value={newDevEmail}
                  onChange={(e) => setNewDevEmail(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="dev-pass">Password (8+ chars)</label>
                <input
                  id="dev-pass"
                  type="password"
                  required
                  minLength={8}
                  value={newDevPassword}
                  onChange={(e) => setNewDevPassword(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="dev-role">Role</label>
                <select
                  id="dev-role"
                  value={newDevRole}
                  onChange={(e) => setNewDevRole(e.target.value as "DEVELOPER" | "ADMIN")}
                >
                  <option value="DEVELOPER">DEVELOPER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>
              <div style={{ alignSelf: "flex-end" }}>
                <button className="btn btn-primary" type="submit">
                  Add User
                </button>
              </div>
            </form>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {adminDevelopers.map((dev) => (
                    <tr key={dev.id}>
                      <td>{dev.display_name}</td>
                      <td className="mono">{dev.email}</td>
                      <td>{dev.role}</td>
                      <td>
                        <span className={`status-badge ${dev.status === "ACTIVE" ? "status-READY" : "status-FAILED"}`}>
                          {dev.status}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn"
                          disabled={dev.id === user.id}
                          onClick={() => handleToggleUserStatus(dev)}
                        >
                          {dev.status === "ACTIVE" ? "Disable" : "Enable"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2>All Environments</h2>
            {adminEnvs.length === 0 ? (
              <p className="muted">No active environments across developers.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Owner</th>
                      <th>Project</th>
                      <th>Container</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adminEnvs.map((env) => (
                      <tr key={env.id}>
                        <td>{env.owner_name ?? env.owner_user_id}</td>
                        <td>{env.project_name ?? env.project_id}</td>
                        <td className="mono">{env.docker_container_name}</td>
                        <td>
                          <span className={`status-badge status-${env.state}`}>
                            {env.state}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Recent Audit Events</h2>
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
        </>
      )}
    </main>
  );
}
