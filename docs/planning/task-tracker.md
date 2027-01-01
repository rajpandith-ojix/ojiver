# Task Tracker

Statuses: `Not Started`, `In Progress`, `Blocked`, `In Review`, `Completed`.

| ID | Task | Status | Dependencies | Acceptance criteria |
|---|---|---|---|---|
| OJ-001 | Confirm host OS, Docker Engine mode/version, and available resources | Completed | None | Host facts recorded (Win 11 Home 10.0.26300, 4c/8t, 7.79 GB RAM, 3.72 GiB WSL2 RAM, 75.16 GB free); live Docker Desktop 4.44.3 / Engine 28.3.2 (API 1.51, `overlayfs`, `cgroupfs` v2) verified via named pipe |
| OJ-002 | Review and accept baseline architecture/security ADRs | Completed | OJ-001 | Owner decisions recorded via interactive review; `ADR-001`–`ADR-004` marked `Accepted`; risks (3.72 GiB WSL2 RAM cap, privileged DinD, soft disk quotas) documented |
| OJ-003 | Build Ubuntu DinD image proof of concept | Completed | OJ-002 | `ojiver/ubuntu-dind:0.1.0-poc` builds from `ubuntu:24.04`; inner `dockerd` (`29.10.2`, `overlay2`) & `sshd` pass healthcheck as `dev`; no host socket mount or TCP daemon exposure |
| OJ-004 | Create/manage environment using Docker SDK | Completed | OJ-003 | `DockerHostAdapter` (`backend/src/docker/docker-host-adapter.ts`) tested with `tsc --noEmit`, 6 unit tests (allowlist, labels, no host socket), and live Docker integration test (create/start/healthy/inspect/exec/stop/remove) |
| OJ-005 | Verify nested application deployment | Completed | OJ-004 | `backend/tests/nested-app.integration.test.ts` passed (`busybox:1.37` built and served HTTP on `:3000` via inner `dockerd` as `dev`) |
| OJ-006 | Verify two environments can use same internal port | Completed | OJ-005 | `backend/tests/multi-env-routing.integration.test.ts` passed (two concurrent DinD envs both on `:3000`, routed via Caddy `/env/<id>/` without collision) |
| OJ-007 | Define database schema and migrations | Completed | OJ-002 | `001_initial_schema.sql`, `migrate.ts`, and `db-schema.integration.test.ts` passed (2 tests: idempotent migration + active port/route uniqueness constraints) |
| OJ-008 | Implement authentication and ownership checks | Completed | OJ-007 | `AuthService`, Hono JWT/cookie middleware, `/api/v1/auth/*`, `/api/v1/projects/*`, `/api/v1/admin/*`, and `auth-ownership.integration.test.ts` passed (401/403/200 cross-developer checks) |
| OJ-009 | Implement provisioning worker/state machine | Completed | OJ-004, OJ-007 | `EnvironmentService` (`REQUESTED->PROVISIONING->READY/FAILED/DELETING->DELETED`), `/api/v1/environments/*`, and `provisioning.integration.test.ts` passed (idempotent provisioning, compensating failure cleanup, ownership checks) |
| OJ-010 | Implement gateway and route manager | Completed | OJ-006, OJ-009 | `GatewayRouteService` (Caddy Admin API + `remote_routes` + `applications` + `ojiver-caddy`), `/api/v1/environments/:id/routes`, `/api/v1/routes/:id`, and `gateway-route.integration.test.ts` passed |
| OJ-011 | Integrate Cloudflare Quick Tunnel for development | Completed | OJ-010 | `cloudflared-quick` (`cloudflare/cloudflared:2025.2.0`) in `docker-compose.yml`, `TunnelService` + `/api/v1/tunnel/status`; live Quick Tunnel reached Caddy gateway (`404` on unmapped root); `tunnel-service.unit.test.ts` passed |
| OJ-012 | Implement admin/developer frontend | Completed | OJ-008, OJ-009 | Next.js 15 App Router frontend (`frontend/`) with Sign In, Developer Workspace, Route Manager, and Admin Overview; `tsc --noEmit` and `next build` passed |
| OJ-013 | Security review and pilot | Completed | OJ-011, OJ-012 | `backend/tests/security-pilot.integration.test.ts` + full suite passed (10/10 files, 18/18 tests): two-developer pilot on `:3000`, cross-dev 403, no host socket, no 2375/2376 TCP exposure, secret redaction |
| OJ-014 | Authenticated environment exec endpoint for CI/CD scripts | Completed | OJ-009 | `POST /api/v1/environments/:environmentId/exec` with ownership checks, `READY` state guard, `dev`-only execution, timeout (`timeoutMs`) & 1 MiB output cap, audit metadata without raw command logging; `environment-exec.integration.test.ts` passed |
| OJ-015 | RBAC control with separate `/admin` and `/developer` routes | Completed | OJ-008, OJ-012 | Admin-only developer account creation (no public signup), cross-developer isolation for environments/routes/accounts, admin full container management (start/stop/delete/routes/terminal) in `/admin`, and dedicated `/developer` workspace; `rbac-control.integration.test.ts`, `auth-ownership.integration.test.ts`, and `next build` passed |

## Update rules

- Keep IDs stable.
- Add owner/agent and target milestone when work begins.
- Change status only when the actual state changes.
- Record evidence for completed tasks.
- Add new tasks instead of hiding scope in free-form notes.
