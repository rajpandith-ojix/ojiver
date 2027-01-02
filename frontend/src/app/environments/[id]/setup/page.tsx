"use client";

import {
  AlertCircle,
  ArrowLeft,
  Bot,
  GitBranch,
  KeyRound,
  MessageSquareCode,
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

function buildFullAiAgentGuide(params: {
  baseUrl: string;
  env: Environment;
  ownerEmail: string;
  workflowYaml: string;
}): string {
  const { baseUrl, env, ownerEmail, workflowYaml } = params;
  return `# Ojiver CI/CD Deployment Guide for AI Agents

Use this specification to inspect my project and set up a working CI/CD pipeline (and Dockerfile if needed) that deploys to my Ojiver OS container.

## 1. Target Ojiver Environment
- **OJIVER_BASE_URL:** \`${baseUrl}\`
- **OJIVER_ENV_ID:** \`${env.id}\`
- **Environment Slug:** \`${env.slug}\`
- **Container Name:** \`${env.docker_container_name}\`
- **Account Email (\`OJIVER_EMAIL\`):** \`${ownerEmail}\`
- **Runtime:** Ubuntu 24.04 Linux container running as user \`dev\` with its own private inner Docker daemon (\`docker build\`, \`docker run\`, \`docker compose\` are available). Deployed apps live under \`~/apps/<appName>\`.

## 2. How to Authenticate & Interact with Ojiver API
All CI/CD deployments interact with Ojiver over HTTPS/HTTP using 3 API calls:

1. **Login to obtain a short-lived Bearer JWT (\`token\`):**
   - \`POST ${baseUrl}/api/v1/auth/login\`
   - Headers: \`Content-Type: application/json\`
   - Body: \`{"email": "<OJIVER_EMAIL>", "password": "<OJIVER_PASSWORD>"}\`
   - Response: \`{"token": "<jwt>", "user": {...}}\`

2. **Execute build/deploy commands inside the OS container:**
   - \`POST ${baseUrl}/api/v1/environments/${env.id}/exec\`
   - Headers: \`Authorization: Bearer <token>\`, \`Content-Type: application/json\`
   - Body: \`{"command": "<bash script>", "timeoutMs": 180000}\`
   - Response: \`{"exitCode": 0, "stdout": "...", "stderr": "..."}\`
   - Always assert \`exitCode == 0\` so failed builds fail the CI job.

3. **Register / update the public gateway route (idempotent on re-deploys):**
   - \`POST ${baseUrl}/api/v1/environments/${env.id}/routes\`
   - Headers: \`Authorization: Bearer <token>\`, \`Content-Type: application/json\`
   - Body: \`{"appName": "<lowercase-alphanumeric-hyphen>", "internalPort": <port>}\`
   - Public URL becomes: \`${baseUrl}/env/${env.slug}/<appName>/\`
   - Calling this again with the same \`appName\` updates the existing route cleanly (no duplicate error).

## 3. Project Adaptation Rules (Follow These When Inspecting My Repo)
1. **Detect my stack:** Inspect \`package.json\`, \`Dockerfile\`, \`requirements.txt\`, \`go.mod\`, \`docker-compose.yml\`, etc. If no \`Dockerfile\` exists for a service, create a production \`Dockerfile\`.
2. **Match \`docker run -p\` to \`internalPort\`:**
   - If the app listens on port \`3000\` inside its Docker image and you publish it on OS-container port \`3001\`, run \`docker run -d ... -p 3001:3000\` and register \`internalPort: 3001\`. Never map \`-p 3001:3001\` if the app inside listens on \`3000\`.
3. **Multiple services (e.g., Frontend + Backend in one OS container):**
   - Run each service on its own unique port inside the OS container (e.g. backend on \`3000\`, frontend on \`3001\`) and register a separate \`/routes\` call for each (\`appName: "backend"\` at \`3000\`, \`appName: "frontend"\` at \`3001\`).
   - Because Caddy strips \`/env/${env.slug}/<appName>\` before forwarding, configure any browser-facing frontend API URL to call \`${baseUrl}/env/${env.slug}/backend\` (or relative \`/env/${env.slug}/backend\`), **never** \`http://localhost:3000\`.
4. **Never hardcode secrets:** Reference \`\${{ vars.OJIVER_BASE_URL }}\`, \`\${{ vars.OJIVER_ENV_ID }}\`, \`\${{ secrets.OJIVER_EMAIL }}\`, and \`\${{ secrets.OJIVER_PASSWORD }}\` in \`.github/workflows/cd.yml\`, and tell me to add those 2 Variables and 2 Secrets in **GitHub Repo -> Settings -> Secrets and variables -> Actions**.

## 4. Reference GitHub Actions Workflow (\`.github/workflows/cd.yml\`)
\`\`\`yaml
${workflowYaml.trim()}
\`\`\``;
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
  const fullAiGuide = env
    ? buildFullAiAgentGuide({
        baseUrl,
        env,
        ownerEmail,
        workflowYaml,
      })
    : "";

  const step1AiPrompt = env
    ? `I have an Ubuntu 24.04 container on Ojiver with its own inner Docker daemon. Container name: ${env.docker_container_name}. ${
        sshCommand
          ? `SSH command: ${sshCommand}`
          : `Web Terminal URL: ${terminalUrl}`
      }. Explain step-by-step how to connect, verify Docker works inside it, and run my app container.`
    : "";

  const step2AiPrompt = env
    ? `I am new to GitHub Actions. Explain the difference between \${{ vars.* }} and \${{ secrets.* }} in GitHub, and walk me through where to add these in Settings -> Secrets and variables -> Actions:\n- Variable OJIVER_BASE_URL = ${baseUrl}\n- Variable OJIVER_ENV_ID = ${env.id}\n- Secret OJIVER_EMAIL = ${ownerEmail}\n- Secret OJIVER_PASSWORD = (my Ojiver login password)`
    : "";

  const step3AiPrompt = env
    ? `I am deploying my project to Ojiver environment ${env.id} (slug: ${env.slug}) using .github/workflows/cd.yml (which calls /api/v1/auth/login, /api/v1/environments/${env.id}/exec, and /api/v1/environments/${env.id}/routes). Inspect my repository and help me customize APP_NAME, APP_PORT, and a Dockerfile for my project.`
    : "";

  const step4AiPrompt = env
    ? `My app inside Ojiver container ${env.docker_container_name} (slug: ${env.slug}) listens on port 3000. Explain how registering a route maps ${baseUrl}/env/${env.slug}/<appName>/ to my container port, and how to troubleshoot 404 or 502 errors.`
    : "";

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
                <Bot size={17} aria-hidden="true" />
                <span>AI Agent CI/CD Setup Guide (One-Click Copy)</span>
              </h2>
              <CopyButton value={fullAiGuide} label="Copy Full AI Agent Guide" />
            </div>
            <p className="muted">
              Copy and paste this complete specification into any AI coding
              agent (Cursor, Copilot, Claude, Antigravity, etc.). It gives the
              agent your exact Ojiver API endpoints, credentials usage, port
              mapping rules, and reference workflow so it can configure CI/CD
              for your specific project automatically.
            </p>
            <pre
              className="mono code-block"
              style={{ maxHeight: 280, overflowY: "auto" }}
            >
              {fullAiGuide}
            </pre>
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

            <div className="field">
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
                <strong>Syntax:</strong>{" "}
                <code className="mono">ssh -p &lt;host_port&gt; dev@127.0.0.1</code>{" "}
                — <code className="mono">-p</code> sets the mapped port,{" "}
                <code className="mono">dev</code> is your Linux username, and{" "}
                <code className="mono">127.0.0.1</code> is your local host. Uses
                the SSH public key you added when creating the container.
              </p>
            </div>

            <div className="code-block" style={{ marginTop: 12 }}>
              <div
                className="actions-row"
                style={{ justifyContent: "space-between", marginBottom: 6 }}
              >
                <span className="panel-title" style={{ fontSize: "0.86rem" }}>
                  <MessageSquareCode size={15} aria-hidden="true" />
                  <span>Ask AI Prompt (Terminal &amp; SSH Help)</span>
                </span>
                <CopyButton value={step1AiPrompt} label="Copy AI Prompt" />
              </div>
              <div className="muted" style={{ whiteSpace: "pre-wrap" }}>
                {step1AiPrompt}
              </div>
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
              <strong>Secrets</strong>.
            </p>
            <p className="muted" style={{ marginTop: -4 }}>
              <strong>Syntax &amp; general usage:</strong> In GitHub Actions
              YAML, non-sensitive config is read with{" "}
              <code className="mono">{"${{ vars.NAME }}"}</code> (Variables tab)
              and passwords/tokens are read with{" "}
              <code className="mono">{"${{ secrets.NAME }}"}</code> (Secrets tab,
              automatically masked in workflow logs).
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

            <div className="code-block" style={{ marginTop: 14 }}>
              <strong style={{ display: "block", marginBottom: 6 }}>
                How Your CI/CD Pipeline Uses These Credentials with Ojiver
              </strong>
              <ol
                className="muted"
                style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}
              >
                <li>
                  <strong>Authenticate:</strong> Your pipeline sends{" "}
                  <code className="mono">OJIVER_EMAIL</code> and{" "}
                  <code className="mono">OJIVER_PASSWORD</code> to{" "}
                  <code className="mono">
                    POST {"<OJIVER_BASE_URL>"}/api/v1/auth/login
                  </code>{" "}
                  to get a short-lived Bearer JWT (<code className="mono">token</code>).
                </li>
                <li>
                  <strong>Deploy inside the OS container:</strong> Using{" "}
                  <code className="mono">Authorization: Bearer {"<token>"}</code>,
                  your pipeline calls{" "}
                  <code className="mono">
                    POST {"<OJIVER_BASE_URL>"}/api/v1/environments/{"<OJIVER_ENV_ID>"}/exec
                  </code>{" "}
                  to pull code, run <code className="mono">docker build</code>,
                  and start your app container on its internal port.
                </li>
                <li>
                  <strong>Publish the app route:</strong> Using the same{" "}
                  <code className="mono">Bearer {"<token>"}</code>, your
                  pipeline calls{" "}
                  <code className="mono">
                    POST {"<OJIVER_BASE_URL>"}/api/v1/environments/{"<OJIVER_ENV_ID>"}/routes
                  </code>{" "}
                  with <code className="mono">appName</code> and{" "}
                  <code className="mono">internalPort</code> (safe to re-run on
                  every deploy) to expose{" "}
                  <code className="mono">
                    {"<OJIVER_BASE_URL>"}/env/{env.slug}/{"<appName>"}/
                  </code>.
                </li>
                <li>
                  <strong>Keep credentials out of source control:</strong> Always
                  store <code className="mono">OJIVER_EMAIL</code> and{" "}
                  <code className="mono">OJIVER_PASSWORD</code> in your CI
                  provider&apos;s encrypted Secrets—never commit them into{" "}
                  <code className="mono">.github/workflows/cd.yml</code>.
                </li>
              </ol>
            </div>

            <div className="code-block" style={{ marginTop: 14 }}>
              <div
                className="actions-row"
                style={{ justifyContent: "space-between", marginBottom: 6 }}
              >
                <span className="panel-title" style={{ fontSize: "0.86rem" }}>
                  <MessageSquareCode size={15} aria-hidden="true" />
                  <span>Ask AI Prompt (GitHub Secrets &amp; Variables Help)</span>
                </span>
                <CopyButton value={step2AiPrompt} label="Copy AI Prompt" />
              </div>
              <div className="muted" style={{ whiteSpace: "pre-wrap" }}>
                {step2AiPrompt}
              </div>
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
              your repository and paste this file.
            </p>
            <p className="muted" style={{ marginTop: -4 }}>
              <strong>Syntax &amp; general usage:</strong>{" "}
              <code className="mono">on.push.branches</code> runs on every push
              to <code className="mono">main</code>;{" "}
              <code className="mono">POST /api/v1/auth/login</code> gets a JWT
              token;{" "}
              <code className="mono">POST /api/v1/environments/&lt;id&gt;/exec</code>{" "}
              runs <code className="mono">docker build</code> &amp;{" "}
              <code className="mono">docker run</code> inside your container; and{" "}
              <code className="mono">POST /api/v1/environments/&lt;id&gt;/routes</code>{" "}
              exposes <code className="mono">APP_PORT</code> at{" "}
              <code className="mono">/env/&lt;slug&gt;/&lt;APP_NAME&gt;/</code>.
            </p>
            <pre className="mono code-block">{workflowYaml}</pre>

            <div className="code-block" style={{ marginTop: 14 }}>
              <div
                className="actions-row"
                style={{ justifyContent: "space-between", marginBottom: 6 }}
              >
                <span className="panel-title" style={{ fontSize: "0.86rem" }}>
                  <MessageSquareCode size={15} aria-hidden="true" />
                  <span>Ask AI Prompt (Customize Workflow &amp; Dockerfile)</span>
                </span>
                <CopyButton value={step3AiPrompt} label="Copy AI Prompt" />
              </div>
              <div className="muted" style={{ whiteSpace: "pre-wrap" }}>
                {step3AiPrompt}
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <span>Step 4: Expose &amp; Visit Application Routes</span>
              </h2>
            </div>
            <p className="muted" style={{ marginTop: 0 }}>
              <strong>Syntax &amp; general usage:</strong> Enter a lowercase{" "}
              <code className="mono">appName</code> (e.g.{" "}
              <code className="mono">web</code>,{" "}
              <code className="mono">api</code>) and the{" "}
              <code className="mono">internalPort</code> your app listens on
              inside this container (e.g. <code className="mono">3000</code>).
              Ojiver publishes it at{" "}
              <code className="mono">
                {baseUrl}/env/{env.slug}/&lt;appName&gt;/
              </code>
              .
            </p>
            <div className="code-block" style={{ marginBottom: 14 }}>
              <div
                className="actions-row"
                style={{ justifyContent: "space-between", marginBottom: 6 }}
              >
                <span className="panel-title" style={{ fontSize: "0.86rem" }}>
                  <MessageSquareCode size={15} aria-hidden="true" />
                  <span>Ask AI Prompt (Routing &amp; Troubleshooting)</span>
                </span>
                <CopyButton value={step4AiPrompt} label="Copy AI Prompt" />
              </div>
              <div className="muted" style={{ whiteSpace: "pre-wrap" }}>
                {step4AiPrompt}
              </div>
            </div>
            <EnvironmentRoutesPanel
              environmentId={env.id}
              environmentName={env.docker_container_name}
              tunnel={tunnel}
              embedded
              onError={setError}
            />
          </section>
        </>
      )}
    </main>
  );
}
