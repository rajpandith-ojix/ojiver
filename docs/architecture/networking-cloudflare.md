# Networking and Cloudflare Remote Access

## Goals

- Remote access to Ojiver dashboard.
- Remote developer access to their assigned environment.
- Remote access to developer application services.
- No collisions between environments.
- No public access to host or inner Docker daemon APIs.

## Network model

Each developer environment should have a dedicated network namespace and isolated network membership. Internal application ports may repeat across environments.

Example:
- Environment A: application listens on internal port 3000.
- Environment B: application listens on internal port 3000.

This is valid because the environments have separate network namespaces. External access must be routed by a unique hostname/path or a unique host IP:port binding.

## Preferred HTTP application routing

Cloudflare Tunnel -> NGINX gateway -> environment/application target.

Prefer stable hostname-based routing for production-like use:
- `app-a.<configured-domain>` -> Environment A application port 3000
- `app-b.<configured-domain>` -> Environment B application port 3000

A route must be bound to an Ojiver-owned environment/application record, not to arbitrary developer input.

For a single Quick Tunnel URL, the Quick Tunnel exposes one local origin. A local gateway can multiplex dashboard and application traffic using host/path routing. Quick Tunnel URLs are temporary and are not a stable per-environment identity.

## SSH access

SSH is not ordinary HTTP. Do not assume that `cloudflared tunnel --url http://localhost:PORT` exposes raw SSH.

For remote SSH, evaluate Cloudflare Access SSH with a named tunnel and client-side `cloudflared` configuration, or another explicitly supported TCP/SSH access method. Apply identity policies and per-developer authorization. Do not publish SSH ports directly to the internet by default.

## Port allocation

- Internal port: port listened to inside an environment; can repeat between environments.
- Host port: host-side published port; must be unique for the same host IP/protocol.
- Public route: hostname/path mapping; must be unique and authorization-aware.

Port allocation algorithm:
1. Start a database transaction.
2. Select a candidate from configured range.
3. Insert allocation under a unique constraint on protocol + bind address + host port.
4. Attempt runtime binding.
5. If Docker reports conflict, release candidate and retry.
6. Persist route only after successful binding.
7. On environment deletion, remove route and release allocation after confirming runtime cleanup.

Prefer gateway routing over large numbers of public host ports.

## Cloudflare Quick Tunnel command

Development example only:

```bash
cloudflared tunnel --url http://localhost:8080
```

Here port 8080 should be the Ojiver gateway, not an arbitrary developer app. The generated trycloudflare URL is temporary and can change. Do not promise that each environment gets a permanent dedicated Quick Tunnel URL.

## Production-like setup

Use a named tunnel with explicit ingress rules, configured DNS hostnames, Cloudflare Access policies, and host-side secret management. Document separate ingress/access policies for dashboard, applications, and SSH.
