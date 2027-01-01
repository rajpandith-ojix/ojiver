"use client";

import {
  AlertCircle,
  ArrowLeft,
  GitBranch,
  KeyRound,
  Server,
  Terminal,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  ControlPlaneHeader,
  TunnelStatusBanner,
} from "../../../../components/ControlPlaneHeader";
import { CopyButton } from "../../../../components/CopyButton";
import { EnvironmentRoutesPanel } from "../../../../components/EnvironmentRoutesPanel";
import { LoginPanel } from "../../../../components/LoginPanel";
import {
  ojiverApi,
  type Environment,
  type TunnelStatus,
  type User,
} from "../../../../lib/api";

function buildStarterCdWorkflow(): string {
  return `name: Deploy to Ojiver

on:
  push:
    branches: [main, master]
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      contents: read

    steps:
      - name: Deploy app inside Ojiver OS container
        env:
          OJIVER_BASE_URL: \${{ vars.OJIVER_BASE_URL }}
          OJIVER_ENV_ID: \${{ vars.OJIVER_ENV_ID }}
          OJIVER_EMAIL: \${{ secrets.OJIVER_EMAIL }}
          OJIVER_PASSWORD: \${{ secrets.OJIVER_PASSWORD }}
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          REPO_URL: https://github.com/\${{ github.repository }}.git
          REPO_BRANCH: \${{ github.ref_name }}
          APP_NAME: my-app
          APP_PORT: "3000"
        run: |
          set -euo pipefail
          BASE="\${OJIVER_BASE_URL%/}"

          # 1. Sign in to Ojiver to get a short-lived API token
          LOGIN_JSON=\$(jq -n --arg e "\$OJIVER_EMAIL" --arg p "\$OJIVER_PASSWORD" '{email:\$e,password:\$p}')
          TOKEN=\$(curl -fsS -X POST "\${BASE}/api/v1/auth/login" \\
            -H "Content-Type: application/json" \\
            -d "\$LOGIN_JSON" | jq -r '.token')

          # 2. Clone/pull repo and start your container inside the Ojiver OS
          AUTH_URL="https://x-access-token:\${GH_TOKEN}@github.com/\${{ github.repository }}.git"
          CMD=\$(cat <<EOF
          set -euo pipefail
          mkdir -p ~/apps
          if [ -d ~/apps/\${APP_NAME}/.git ]; then
            cd ~/apps/\${APP_NAME}
            git remote set-url origin "\${AUTH_URL}"
            git fetch origin "\${REPO_BRANCH}"
            git checkout "\${REPO_BRANCH}"
            git reset --hard "origin/\${REPO_BRANCH}"
            git remote set-url origin "\${REPO_URL}"
          else
            git clone --branch "\${REPO_BRANCH}" --depth 1 "\${AUTH_URL}" ~/apps/\${APP_NAME}
            cd ~/apps/\${APP_NAME}
            git remote set-url origin "\${REPO_URL}"
          fi
          docker build -t \${APP_NAME}:latest .
          docker rm -f \${APP_NAME} 2>/dev/null || true
          docker run -d --name \${APP_NAME} --restart unless-stopped -p \${APP_PORT}:\${APP_PORT} \${APP_NAME}:latest
          EOF
          )

          EXEC_JSON=\$(jq -n --arg cmd "\$CMD" '{command:\$cmd,timeoutMs:180000}')
          EXEC_RESP=\$(curl -fsS -X POST "\${BASE}/api/v1/environments/\${OJIVER_ENV_ID}/exec" \\
            -H "Authorization: Bearer \${TOKEN}" \\
            -H "Content-Type: application/json" \\
            -d "\$EXEC_JSON")
          echo "\$EXEC_RESP" | jq -r '.stdout'
          test "\$(echo "\$EXEC_RESP" | jq -r '.exitCode')" = "0"

          # 3. Expose your app through the Ojiver gateway
          ROUTE_JSON=\$(jq -n --arg name "\$APP_NAME" --argjson port "\$APP_PORT" '{appName:\$name,internalPort:\$port}')
          curl -fsS -X POST "\${BASE}/api/v1/environments/\${OJIVER_ENV_ID}/routes" \\
            -H "Authorization: Bearer \${TOKEN}" \\
            -H "Content-Type: application/json" \\
            -d "\$ROUTE_JSON"
`;
}

export default function EnvironmentSetupPage() {
  const params = useParams<{ id: string }>();
  const envId = params?.id ?? "";

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [env, setEnv] = useState<Environment | null>(null);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);

  const loadSetup = useCallback(async () => {
    if (!envId) return;
    setDataLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [envRes, tunnelRes] = await Promise.all([
        ojiverApi.getEnvironment(envId),
        ojiverApi.tunnelStatus(),
      ]);
      setEnv(envRes.environment);
      setTunnel(tunnelRes.tunnel);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load environment";
      if (msg.toLowerCase().includes("not found")) {
        setNotFound(true);
        setEnv(null);
      } else {
        setError(msg);
      }
    } finally {
      setDataLoading(false);
    }
  }, [envId]);

  useEffect(() => {
    ojiverApi
      .me()
      .then((res) => {
        setUser(res.user);
        return loadSetup();
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setAuthLoading(false));
  }, [loadSetup]);

  const handleLogout = async () => {
    await ojiverApi.logout();
    setUser(null);
    setEnv(null);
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
        title="Sign In to View Container Setup"
        subtitle="Sign in with your Ojiver credentials to view this OS container's access and CI/CD setup guide."
        onSuccess={async (signedInUser) => {
          setUser(signedInUser);
          await loadSetup();
        }}
      />
    );
  }

  const backHref = user.role === "ADMIN" ? "/admin" : "/developer";
  const baseUrl =
    tunnel?.running && tunnel.publicUrl
      ? tunnel.publicUrl.replace(/\/$/, "")
      : "http://127.0.0.1:18080";

  if (notFound) {
    return (
      <main className="shell">
        <ControlPlaneHeader
          user={user}
          activeRoute={user.role === "ADMIN" ? "admin" : "developer"}
          refreshing={dataLoading}
          onRefresh={loadSetup}
          onLogout={handleLogout}
        />
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <AlertCircle size={18} color="var(--danger)" aria-hidden="true" />
              <span>OS Container Not Found or Deleted</span>
            </h2>
          </div>
          <p className="muted">
            This environment does not exist or has been deleted. Its setup page
            is no longer active.
          </p>
          <Link href={backHref} className="btn btn-primary">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>
              Back to {user.role === "ADMIN" ? "Admin Console" : "Developer Workspace"}
            </span>
          </Link>
        </section>
      </main>
    );
  }

  const terminalUrl = env ? `${baseUrl}/env/${env.slug}/terminal/` : "";
  const sshCommand = env?.ssh_port
    ? `ssh -p ${env.ssh_port} dev@127.0.0.1`
    : null;
  const ownerEmail = env?.owner_email ?? user.email;
  const workflowYaml = buildStarterCdWorkflow();

  return (
    <main className="shell">
      <ControlPlaneHeader
        user={user}
        activeRoute={user.role === "ADMIN" ? "admin" : "developer"}
        refreshing={dataLoading}
        onRefresh={loadSetup}
        onLogout={handleLogout}
      />

      <div className="actions-row" style={{ marginBottom: 16 }}>
        <Link href={backHref} className="btn btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>
            Back to {user.role === "ADMIN" ? "Admin Console" : "Developer Workspace"}
          </span>
        </Link>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <TunnelStatusBanner tunnel={tunnel} />

      {!env ? (
        <section className="panel">
          <p className="muted">Loading container details...</p>
        </section>
      ) : (
        <>
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Server size={17} aria-hidden="true" />
                <span>OS Container Info &amp; Quick Access</span>
              </h2>
            </div>
            <div className="table-wrap">
              <table>
                <tbody>
                  <tr>
                    <th>Container Name</th>
                    <td className="mono">{env.docker_container_name}</td>
                  </tr>
                  <tr>
                    <th>Environment ID (UUID)</th>
                    <td>
                      <div className="actions-row">
                        <span className="mono">{env.id}</span>
                        <CopyButton value={env.id} label="Copy ID" />
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <th>State</th>
                    <td>
                      <span className={`status-badge status-${env.state}`}>
                        {env.state}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <th>Owner</th>
                    <td>
                      {env.owner_name ?? user.displayName}{" "}
                      <span className="mono muted">({ownerEmail})</span>
                    </td>
                  </tr>
                  <tr>
                    <th>OS / Resources</th>
                    <td className="mono">
                      {env.profile_id} — {env.requested_cpu} vCPU /{" "}
                      {Math.round(
                        Number(env.requested_memory_bytes) / (1024 * 1024),
                      )}{" "}
                      MB RAM
                    </td>
                  </tr>
                  <tr>
                    <th>Retention Policy</th>
                    <td className="mono">
                      {env.expires_at
                        ? `Auto-deletes on ${new Date(env.expires_at).toLocaleString()} (${env.auto_delete_months ?? "?"} month(s)) — also deletes its project`
                        : "Run forever"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Terminal size={17} aria-hidden="true" />
                <span>Step 1: Access Your OS Container (Terminal &amp; SSH)</span>
              </h2>
            </div>
            <p className="muted">
              You are logged into this Ubuntu 24.04 container as user{" "}
              <code className="mono">dev</code>. It already has its own private
              Docker daemon so you can run <code className="mono">docker build</code>{" "}
              and <code className="mono">docker run</code> directly.
            </p>

            <div className="field">
              <label>Option A: Browser Web Terminal (no setup needed)</label>
              <div className="actions-row">
                {env.state === "READY" ? (
                  <a
                    href={terminalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-primary btn-sm"
                  >
                    <Terminal size={14} aria-hidden="true" />
                    <span>Open Web Terminal</span>
                  </a>
                ) : (
                  <span className="muted">
                    Container must be READY to open the Web Terminal.
                  </span>
                )}
                <CopyButton value={terminalUrl} label="Copy Terminal URL" />
              </div>
              <div
                className="mono muted"
                style={{ fontSize: "0.82rem", wordBreak: "break-all" }}
              >
                {terminalUrl}
              </div>
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label>Option B: SSH from Your Computer</label>
              {sshCommand ? (
                <div className="actions-row">
                  <code className="mono">{sshCommand}</code>
                  <CopyButton value={sshCommand} label="Copy SSH Command" />
                </div>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  SSH port will appear here once the container finishes provisioning.
                </p>
              )}
              <p className="muted" style={{ margin: "4px 0 0" }}>
                SSH uses the public key you entered when requesting this container.
              </p>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <KeyRound size={17} aria-hidden="true" />
                <span>Step 2: GitHub Repository Secrets &amp; Variables (for CI/CD)</span>
              </h2>
            </div>
            <p className="muted">
              In your GitHub repository, open{" "}
              <strong>Settings &rarr; Secrets and variables &rarr; Actions</strong>.
              Add these two <strong>Variables</strong> and two{" "}
              <strong>Secrets</strong> using the copy buttons below:
            </p>

            <h3 style={{ fontSize: "0.92rem", marginBottom: 8 }}>
              Actions &rarr; Variables tab (New repository variable)
            </h3>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead>
                  <tr>
                    <th>Variable Name</th>
                    <th>Value</th>
                    <th>Copy</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">OJIVER_BASE_URL</td>
                    <td className="mono" style={{ wordBreak: "break-all" }}>
                      {baseUrl}
                    </td>
                    <td>
                      <div className="actions-row">
                        <CopyButton value="OJIVER_BASE_URL" label="Copy Name" />
                        <CopyButton value={baseUrl} label="Copy Value" />
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">OJIVER_ENV_ID</td>
                    <td className="mono">{env.id}</td>
                    <td>
                      <div className="actions-row">
                        <CopyButton value="OJIVER_ENV_ID" label="Copy Name" />
                        <CopyButton value={env.id} label="Copy Value" />
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {!tunnel?.running && (
              <p className="muted" style={{ marginTop: -8, marginBottom: 16 }}>
                Note: GitHub Actions runs on the internet, so{" "}
                <code className="mono">OJIVER_BASE_URL</code> must be your active
                Cloudflare Tunnel <code className="mono">https://...</code> URL
                (not <code className="mono">127.0.0.1</code>).
              </p>
            )}

            <h3 style={{ fontSize: "0.92rem", marginBottom: 8 }}>
              Actions &rarr; Secrets tab (New repository secret)
            </h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Secret Name</th>
                    <th>Value</th>
                    <th>Copy</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">OJIVER_EMAIL</td>
                    <td className="mono">{ownerEmail}</td>
                    <td>
                      <div className="actions-row">
                        <CopyButton value="OJIVER_EMAIL" label="Copy Name" />
                        <CopyButton value={ownerEmail} label="Copy Value" />
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">OJIVER_PASSWORD</td>
                    <td className="muted">
                      Your Ojiver account password (provided by your admin; not
                      stored in plaintext)
                    </td>
                    <td>
                      <CopyButton value="OJIVER_PASSWORD" label="Copy Name" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <GitBranch size={17} aria-hidden="true" />
                <span>Step 3: Starter GitHub Actions Deploy Workflow</span>
              </h2>
              <CopyButton value={workflowYaml} label="Copy Workflow YAML" />
            </div>
            <p className="muted">
              Create <code className="mono">.github/workflows/cd.yml</code> in
              your repository and paste this file. Every push to{" "}
              <code className="mono">main</code> will build your{" "}
              <code className="mono">Dockerfile</code> inside this OS container
              and register its public route automatically. (Adjust{" "}
              <code className="mono">APP_NAME</code> and{" "}
              <code className="mono">APP_PORT</code> if needed.)
            </p>
            <pre className="mono code-block">{workflowYaml}</pre>
          </section>

          <EnvironmentRoutesPanel
            environmentId={env.id}
            environmentName={env.docker_container_name}
            tunnel={tunnel}
            onError={setError}
          />
        </>
      )}
    </main>
  );
}
