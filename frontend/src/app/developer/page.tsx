"use client";

import {
  AlertCircle,
  BookOpen,
  Globe,
  Play,
  Plus,
  Server,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ControlPlaneHeader,
  TunnelStatusBanner,
} from "../../components/ControlPlaneHeader";
import { EnvironmentRoutesPanel } from "../../components/EnvironmentRoutesPanel";
import { LoginPanel } from "../../components/LoginPanel";
import {
  ojiverApi,
  type Environment,
  type TunnelStatus,
  type User,
} from "../../lib/api";

export default function DeveloperPage() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [selectedEnvId, setSelectedEnvId] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [reqCpu, setReqCpu] = useState("1");
  const [reqMem, setReqMem] = useState("768");
  const [reqStorage, setReqStorage] = useState("10");
  const [reqSshKey, setReqSshKey] = useState("");

  const loadWorkspace = useCallback(async (currentUser: User) => {
    setDataLoading(true);
    setError(null);
    try {
      const [envData, tunnelData] = await Promise.all([
        ojiverApi.listEnvironments(),
        ojiverApi.tunnelStatus(),
      ]);
      setEnvironments(
        envData.environments.filter((e) => e.owner_user_id === currentUser.id),
      );
      setTunnel(tunnelData.tunnel);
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

  const selectedEnv = environments.find((e) => e.id === selectedEnvId);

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

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <Plus size={17} aria-hidden="true" />
            <span>Request Ubuntu DinD OS Container</span>
          </h2>
        </div>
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
              <label htmlFor="env-storage">
                Storage Target (GB, soft-monitored)
              </label>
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
          </div>
          <button className="btn btn-primary" type="submit">
            <Server size={15} aria-hidden="true" />
            <span>Provision Ubuntu DinD Environment</span>
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            <Server size={17} aria-hidden="true" />
            <span>My Environments</span>
          </h2>
        </div>
        {environments.length === 0 ? (
          <p className="muted">
            No environments yet. Use the form above to provision an Ubuntu 24.04
            DinD container.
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
                      {env.requested_cpu} vCPU /{" "}
                      {Math.round(
                        Number(env.requested_memory_bytes) / (1024 * 1024),
                      )}{" "}
                      MB
                    </td>
                    <td>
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
                          className="btn btn-sm"
                          onClick={() => setSelectedEnvId(env.id)}
                        >
                          <Globe size={14} aria-hidden="true" />
                          <span>Routes</span>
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedEnvId && (
        <EnvironmentRoutesPanel
          environmentId={selectedEnvId}
          environmentName={selectedEnv?.docker_container_name}
          tunnel={tunnel}
          onError={setError}
        />
      )}
    </main>
  );
}
