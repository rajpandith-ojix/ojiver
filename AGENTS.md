# Ojiver — Agent Instructions

## 1. Mission

Build Ojiver, a self-hosted platform that provisions and manages Linux userspace developer environments through the host's existing Docker Engine. Each developer environment is intended to run an independent inner Docker daemon so developers can deploy their own application containers.

## 2. Mandatory reading order

Before changing code, read:
1. `README.md`
2. `docs/product/PRD.md`
3. Relevant documents under `docs/architecture/`
4. `docs/security/threat-model.md`
5. Relevant ADRs under `docs/architecture/decisions/`
6. `docs/planning/status.md`
7. `docs/planning/task-tracker.md`
8. The latest entries in `docs/planning/session-log.md`

Do not rely on chat history when repository documentation contains the current decision.

## 3. Source of truth

- Product scope: `docs/product/PRD.md`
- Architecture: `docs/architecture/`
- Accepted architectural decisions: ADRs marked `Accepted`
- Current project state: `docs/planning/status.md`
- Work queue and task ownership: `docs/planning/task-tracker.md`
- Durable handoff/history: `docs/planning/session-log.md`

If documents conflict, stop and report the conflict. Do not silently choose one.

## 4. Architecture guardrails

- Ojiver backend is the control plane; developers never receive direct access to the host Docker Engine API/socket.
- Only the trusted Ojiver Docker adapter may communicate with the host Docker Engine.
- Never mount `/var/run/docker.sock` into developer environments.
- Developer environments must not share their inner Docker daemon or writable filesystem with other developers.
- Never expose an inner Docker daemon TCP API to the public internet.
- Application traffic must pass through the controlled gateway/router.
- Internal application ports may repeat across environments; externally reachable bindings/routes must be unique.
- Port allocation must be transactional and protected by database uniqueness constraints plus runtime conflict checks.
- Cloudflare credentials and tunnel configuration remain host-side secrets.
- Quick Tunnel is for development/testing, not a promise of stable hostnames or production availability.
- Standard privileged Docker-in-Docker has significant host-level security risk. MVP use is restricted to trusted developers until a reviewed isolation approach is implemented.
- A Docker container is not a full VM and shares the host kernel. Do not describe it as a separate kernel/OS.

## 5. Engineering rules

- Prefer small, reviewable changes.
- Keep frontend, backend, infrastructure, and domain logic separated.
- Use typed request/response schemas and validate all user input.
- Enforce developer ownership on every environment/application/port API.
- Use least privilege for service accounts and host permissions.
- Do not put secrets in source control, logs, sample configs, or documentation.
- Pin base image versions/digests for reproducible builds where practical.
- Add tests for lifecycle operations, authorization, port allocation, and cleanup.
- Use idempotent provisioning operations or explicit state transitions.
- Handle Docker/API timeouts and partial failures; never mark an environment `READY` before its health checks pass.
- Do not implement destructive cleanup without checking resource ownership.
- Do not introduce a new infrastructure dependency without documenting its reason and operational cost.

## 6. Agent roles

### Project Architect / Main Agent
- Coordinates work and owns consistency across modules.
- Proposes architecture changes through ADRs.
- Updates status, task tracker, and session log.
- Breaks work into stable task IDs with dependencies and acceptance criteria.

### Specialist Agents
- Work only within assigned task scope.
- Read the mandatory documents before work.
- Report changed files, tests/verification, blockers, and remaining risks.
- Do not silently alter architecture, API contracts, or database semantics.

### Project Owner
- Approves significant changes to security boundaries, virtualization strategy, public access, data retention, and deployment topology.

## 7. Task and completion protocol

Use these statuses exactly:
- `Not Started`
- `In Progress`
- `Blocked`
- `In Review`
- `Completed`

A task can be marked `Completed` only when:
1. Acceptance criteria are met.
2. Relevant automated tests pass.
3. Manual verification is recorded where needed.
4. Security and failure cases have been considered.
5. Documentation is updated.
6. Evidence/commands/results are added to the task tracker or session log.

Use stable IDs such as `OJ-001`. Record dependencies explicitly.

## 8. Required end-of-task report

At the end of each task, report:
- Task ID and status
- Summary of implementation
- Files changed
- Tests and exact commands run
- Verification results
- Known limitations and risks
- Follow-up tasks
- Documentation/tracking files updated

Update `docs/planning/session-log.md` before handing work to another agent.

## 9. Do not assume

The host OS, Docker installation mode, domain, Cloudflare account setup, production security boundary, authentication provider, and final framework versions have not yet been confirmed. Inspect the actual repository and host before making platform-specific assumptions.
