# Ojiver

Ojiver is a self-hosted developer environment management platform. It uses the Docker Engine already installed on a host PC to provision isolated Linux-based developer environments. Each environment is intended to run its own Docker daemon (Docker-in-Docker), allowing its owner to build and run application containers.

Ojiver also manages developer/project ownership, environment lifecycle, port allocation, remote access routing, and administrator visibility.

> **Important terminology:** An Ubuntu/Debian Docker container is a Linux userspace environment sharing the host kernel. It is not a complete independent OS or VM. Docker-in-Docker commonly needs elevated privileges in its standard form, so the MVP is limited to trusted developers until stronger isolation is implemented and reviewed.

## Documentation map

- `AGENTS.md` — mandatory instructions for all coding agents.
- `docs/product/PRD.md` — product requirements and MVP scope.
- `docs/architecture/` — system, backend, frontend, infrastructure, and networking design.
- `docs/database/data-model.md` — initial logical data model.
- `docs/api/api-contract.md` — proposed API contract.
- `docs/security/threat-model.md` — security risks and controls.
- `docs/architecture/decisions/` — Architecture Decision Records (ADRs).
- `docs/planning/` — roadmap, status, task tracker, and session log.
- `.agent/rules/` and `.agent/workflows/` — project guidance and repeatable agent workflow.

## Current development status

Documentation/bootstrap stage. No production implementation or infrastructure configuration is assumed to exist yet. See `docs/planning/status.md`.

## First implementation milestone

Prove on the selected host that Ojiver can:
1. Connect to the existing main Docker Engine.
2. Create one Ubuntu-based DinD environment from a pinned image.
3. Start and health-check its inner Docker daemon.
4. Keep the host Docker socket inaccessible to the developer environment.
5. Create and run a sample application using the inner daemon.
6. Remove the environment and its resources cleanly.

Do not start multi-user remote access until the isolation and security design has been reviewed.
