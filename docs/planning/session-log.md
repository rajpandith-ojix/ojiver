# Ojiver Session Log

This file is the durable handoff record for human and AI-agent development sessions.

## 2026-12-31 — Documentation bootstrap

### Summary
Created initial project documentation for Ojiver based on the agreed concept: host Docker Engine provisions Linux-based developer environments, each intended to run an inner Docker daemon; Ojiver tracks developers/projects/environments and provides controlled remote access through a gateway and Cloudflare Tunnel.

### Decisions captured
- Docker Engine API is the host integration boundary.
- Backend is the only component allowed to control the host Docker Engine.
- Internal ports can repeat across environment network namespaces.
- External routes/host bindings must be unique and allocated safely.
- Quick Tunnel is for development; named tunnel + Access is the stable access direction.
- Standard privileged DinD has significant security risks; MVP is restricted to trusted developers pending security review.

### Files created
- Root README and AGENTS instructions.
- Product requirements.
- Architecture, backend, frontend, infrastructure, networking docs.
- Initial data model and API contract.
- Security threat model.
- Four proposed ADRs.
- Roadmap, status, and task tracker.
- Agent rules and implementation workflow.

### Verification
Documentation-only bootstrap. No application code, Docker image, tunnel, database, or runtime environment has been created or tested.

### Next handoff
Start with `OJ-001`: inspect the actual host OS and Docker Engine mode/version. Do not implement a host-specific Docker adapter until this is known.

## 2026-12-31 — Design Alignment & `OJ-001` Host Inspection

### Decisions aligned with Project Owner
- Host target: Windows 11 PC running Docker Desktop (WSL2).
- DinD isolation: Standard privileged DinD for a trusted team (`ADR-001`, `ADR-004` ready for `OJ-002` acceptance).
- Base image (`OJ-003`): Custom Ubuntu 24.04 LTS with `dockerd` and `openssh-server`.
- Access: SSH + HTTP app routing; start with Cloudflare Quick Tunnel (path-based HTTP routing) + local SSH until a Cloudflare domain is configured for Named Tunnel + Cloudflare Access.
- Stack: TypeScript (Node + Fastify/Hono) backend, Next.js/React frontend, PostgreSQL (via Docker), local auth (email/password + HTTP-only session/JWT), Caddy (Admin API) as HTTP gateway.
- Storage quotas: Soft monitoring + alerts.

### `OJ-001` Host Inspection Results
- OS: Microsoft Windows 11 Home Single Language (`10.0.26300`, 64-bit)
- CPU: 11th Gen Intel Core i5-11320H (4 cores / 8 logical processors)
- RAM: 7.79 GB total physical memory
- Disk (`C:`): 75.16 GB free (399.55 GB used)
- WSL: Default distribution `docker-desktop`, WSL version `2`
- Docker CLI: `28.3.2` (API `1.51`), active context `desktop-linux` (`npipe:////./pipe/dockerDesktopLinuxEngine`)
- Docker Engine status: Daemon not running (`//./pipe/dockerDesktopLinuxEngine` not found); live engine `docker version` / `docker info` verification pending Docker Desktop startup.

## 2026-12-31 — `OJ-001` & `OJ-002` Completed

### Verification (`OJ-001`)
- Named pipes verified: `\\.\pipe\docker_engine` (`True`), `\\.\pipe\dockerDesktopLinuxEngine` (`True`)
- `docker version`: Client `28.3.2`, Server `Docker Desktop 4.44.3 (202357)`, Engine `28.3.2` (API `1.51`, `linux/amd64`, `containerd 1.7.27`, `runc 1.2.5`)
- `docker info`: `KernelVersion=6.6.87.2-microsoft-standard-WSL2`, `NCPU=8`, `MemTotal=3991101440` (~3.72 GiB), `Driver=overlayfs`, `CgroupDriver=cgroupfs`, `CgroupVersion=2`, `SecurityOptions=[name=seccomp,profile=builtin name=cgroupns]`

### Decisions (`OJ-002`)
- Marked `ADR-001`, `ADR-002`, `ADR-003`, and `ADR-004` as `Accepted`.

### Next handoff
Proceed to `OJ-003`: build the Ubuntu 24.04 LTS DinD proof-of-concept image and verify inner `dockerd` startup.

## 2026-12-31 — `OJ-003` Completed

### Summary
Created the Ubuntu 24.04 LTS DinD proof-of-concept image (`images/ubuntu-dind/Dockerfile`, `entrypoint.sh`, `healthcheck.sh`) with `tini`, `docker-ce` (`29.10.2`), `openssh-server` (key-only auth), and non-root `dev` user in the `docker` group.

### Files created
- `images/ubuntu-dind/Dockerfile`
- `images/ubuntu-dind/entrypoint.sh`
- `images/ubuntu-dind/healthcheck.sh`

### Verification
- `docker build -t ojiver/ubuntu-dind:0.1.0-poc .\images\ubuntu-dind` — exited 0 in 53s (`ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09`).
- `docker run -d --name ojiver-poc-003 --privileged --memory=1g --cpus=1 -v ojiver-poc-003-docker:/var/lib/docker ojiver/ubuntu-dind:0.1.0-poc` — container became `healthy` on attempt 3 (~6s).
- `docker exec -u dev ojiver-poc-003 docker info ...` — confirmed inner daemon `ServerVersion=29.10.2` (distinct from host `28.3.2`), `Driver=overlay2`, `CgroupDriver=cgroupfs`.
- `docker exec ojiver-poc-003 ss -tlnp` — confirmed only `:22` (`sshd`) listening; no Docker TCP port exposed.
- Cleanup: `docker rm -f ojiver-poc-003` and `docker volume rm ojiver-poc-003-docker` succeeded.

### Next handoff
Proceed to `OJ-004`: implement the TypeScript Docker adapter to create/start/inspect/stop/remove DinD environments.

## 2026-12-31 — `OJ-004` Completed

### Summary
Implemented `backend/` TypeScript project with `DockerHostAdapter` (`dockerode` + `zod`) enforcing allowlisted image profiles, bounded CPU/memory limits, `ojiver.*` ownership labels, dedicated per-environment Docker network and volume, and zero host Docker socket mounts.

### Files created
- `backend/package.json`
- `backend/tsconfig.json`
- `backend/src/docker/types.ts`
- `backend/src/docker/docker-host-adapter.ts`
- `backend/tests/docker-host-adapter.unit.test.ts`
- `backend/tests/docker-host-adapter.integration.test.ts`

### Verification
- `cd backend; npm run typecheck` (`tsc --noEmit`) — exited 0.
- `cd backend; npm test` (`vitest run`) — 2 test files passed, 7 tests passed (6 unit tests + 1 live Docker Desktop Engine integration test covering `create`, `start`, `waitForHealthy`, `inspect`, `execInEnvironment`, `stop`, `remove`).

### Next handoff
Proceed to `OJ-005`: verify nested application deployment through the inner Docker daemon.

## 2026-12-31 — `OJ-005` Completed

### Summary
Verified nested application deployment inside the DinD environment using `backend/tests/nested-app.integration.test.ts`: built a `busybox:1.37` HTTP server image as `dev`, ran it on internal port `3000`, and verified HTTP response `Hello from Ojiver nested app`.

### Verification
- `cd backend; npx vitest run tests/nested-app.integration.test.ts` — 1 passed (`12.38s`).

## 2026-12-31 — `OJ-006` Completed

### Summary
Verified two concurrent DinD environments (`porta-*`, `portb-*`) can both bind internal port `3000` while a Caddy gateway routes `/env/<id>/` to each environment without collision (`backend/tests/multi-env-routing.integration.test.ts`).

### Verification
- `cd backend; npx vitest run tests/multi-env-routing.integration.test.ts` — 1 passed (`18.54s`).

## 2026-12-31 — `OJ-007` Completed

### Summary
Added `docker-compose.yml` (`postgres:16-alpine` on `127.0.0.1:15432` to avoid Windows excluded port `5432`), `backend/src/db/migrations/001_initial_schema.sql`, `backend/src/db/pool.ts`, and `backend/src/db/migrate.ts`.

### Verification
- `cd backend; npx vitest run tests/db-schema.integration.test.ts` — 2 passed (`294ms`), verifying idempotent migrations, `ubuntu-24.04-dind` seed, and partial unique indexes on `port_allocations` and `remote_routes`.

## 2026-12-31 — `OJ-008` Completed

### Summary
Implemented `AuditService`, `AuthService` (bcryptjs + HS256 JWT via `jose`), Hono auth/admin middleware, `/api/v1/auth/*`, `/api/v1/projects/*`, and `/api/v1/admin/*` routes.

### Verification
- `cd backend; npm run typecheck` — exited 0.
- `cd backend; npx vitest run tests/auth-ownership.integration.test.ts` — 1 passed (`548ms`), verifying unauthenticated `401`, invalid credentials `401`, cross-developer `403` on GET/PATCH/list, developer `403` on admin routes, and admin `200` access.

## 2026-12-31 — `OJ-009` Completed

### Summary
Implemented `EnvironmentService` with explicit state-transition validation (`REQUESTED`, `PROVISIONING`, `READY`, `STOPPING`, `STOPPED`, `FAILED`, `DELETING`, `DELETED`), idempotent provisioning, compensating cleanup on healthcheck failure, and `/api/v1/environments/*` + `/api/v1/admin/environments` routes.

### Verification
- `cd backend; npm run typecheck` — exited 0.
- `cd backend; npx vitest run tests/provisioning.integration.test.ts` — 2 passed (`7.78s`), testing live provisioning idempotency, cross-developer 403 rejection, clean deletion, and compensating cleanup on `FAILED`.

## 2026-12-31 — `OJ-010` Completed

### Summary
Added `ojiver-caddy` (`caddy:2.9-alpine`) to `docker-compose.yml`, implemented `GatewayRouteService` (with Caddy Admin API `/load` sync, explicit `404` fallback, and per-environment network bridging), and wired `/api/v1/environments/:id/routes` and `/api/v1/routes/:id`.

### Verification
- `cd backend; npx vitest run tests/gateway-route.integration.test.ts` — 1 passed (`10.16s`), verifying cross-developer 403, route registration, HTTP proxying via `127.0.0.1:18080`, route removal, and 404 after removal.

## 2026-12-31 — `OJ-011` Completed

### Summary
Added `cloudflared-quick` (`cloudflare/cloudflared:2025.2.0`) under `quick-tunnel` profile in `docker-compose.yml`, implemented `TunnelService` (`backend/src/services/tunnel-service.ts`), and exposed `GET /api/v1/tunnel/status`.

### Verification
- Live Quick Tunnel `https://lesser-hook-regulations-elevation.z1.trycloudflare.com` reached `ojiver-caddy` (`Status=404`), then stopped cleanly.
- `cd backend; npm run typecheck` and `npx vitest run tests/tunnel-service.unit.test.ts` — 2 passed.

## 2026-12-31 — `OJ-012` Completed

### Summary
Implemented `backend/src/server.ts` (with CORS + `/api/v1/admin/overview`) and the Next.js 15 App Router frontend (`frontend/`) covering Sign In, Developer Workspace (projects, environment provisioning/start/stop/delete, per-environment Caddy routes, Quick Tunnel status), and Admin Overview (cluster summary, all environments, audit events).

### Verification
- `cd backend; npm run typecheck` — exited 0.
- `cd frontend; npm run typecheck` — exited 0.
- `cd frontend; npm run build` (`next build`) — exited 0 (4/4 static pages generated, 0 errors).

## 2026-12-31 — `OJ-013` Completed (All MVP Tasks Done)

### Summary
Completed security threat tests and two-developer end-to-end pilot (`backend/tests/security-pilot.integration.test.ts`) covering Alice & Bob provisioning DinD environments, deploying nested apps on the same internal port `3000`, routing via Caddy without collision, cross-developer `403` isolation, zero host Docker socket mounts, zero inner Docker TCP exposure, invalid route rejection, and password/secret redaction.

### Verification
- `cd backend; npm run typecheck; npm test` — 10 test files passed, 18 tests passed (`19.44s`).
- `cd frontend; npm run typecheck; npm run build` — exited 0 (`next build` 4/4 static pages).

## 2027-01-01 — `OJ-014` Completed

### Summary
Added authenticated `POST /api/v1/environments/:environmentId/exec` endpoint so CI/CD scripts can execute deployment commands inside `READY` environments over HTTPS/Tunnel without relying on `ttyd` WebSockets. Commands run as `dev` via `bash -lc` with ownership enforcement, `READY` state validation, configurable `timeoutMs` (1s–300s, default 60s), a 1 MiB output cap, and audit logging that omits raw command text.

### Files changed
- `backend/src/docker/types.ts`
- `backend/src/docker/docker-host-adapter.ts`
- `backend/src/services/environment-service.ts`
- `backend/src/routes/environment-routes.ts`
- `backend/tests/environment-exec.integration.test.ts`
- `docs/api/api-contract.md`
- `docs/planning/task-tracker.md`
- `docs/planning/session-log.md`

### Verification
- `cd backend; npm run typecheck; npm run build` — exited 0.
- `cd backend; npx vitest run tests/docker-host-adapter.unit.test.ts tests/tunnel-service.unit.test.ts tests/auth-ownership.integration.test.ts tests/environment-exec.integration.test.ts` — 4 test files passed, 11 tests passed.

## 2027-01-01 — `OJ-015` Completed

### Summary
Added explicit RBAC separation across two dedicated frontend routes (`/admin` and `/developer`), enhanced `GET /api/v1/admin/environments` with `owner_email` and `ssh_port`, enabled full container lifecycle and route management for admins across all developer containers on `/admin`, enforced role guard on `/admin` (denying `DEVELOPER` accounts), and added `backend/tests/rbac-control.integration.test.ts`.

### Files changed
- `backend/src/app.ts`
- `backend/tests/rbac-control.integration.test.ts`
- `frontend/src/lib/api.ts`
- `frontend/src/components/LoginPanel.tsx`
- `frontend/src/components/ControlPlaneHeader.tsx`
- `frontend/src/components/EnvironmentRoutesPanel.tsx`
- `frontend/src/app/page.tsx`
- `frontend/src/app/developer/page.tsx`
- `frontend/src/app/admin/page.tsx`
- `docs/planning/task-tracker.md`
- `docs/planning/session-log.md`

### Verification
- `cd backend; npm run typecheck` — exited 0.
- `cd backend; npx vitest run tests/rbac-control.integration.test.ts tests/auth-ownership.integration.test.ts` — 2 test files passed, 2 tests passed.
- `cd frontend; npm run typecheck; npm run build` — exited 0 (`next build` 6/6 static pages).
