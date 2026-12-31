---
description: Project-wide engineering and safety rules for Ojiver
---

# Ojiver Project Rules

- Read root `AGENTS.md` and relevant `docs/` files before implementation.
- Treat the PRD, accepted ADRs, and planning files as the project source of truth.
- Do not silently change architecture; propose an ADR and obtain owner approval for significant changes.
- Host Docker socket access belongs only to the trusted backend Docker adapter.
- Never mount the host Docker socket into developer environments.
- Never expose inner Docker daemon TCP APIs publicly.
- Enforce developer ownership on every environment and application operation.
- Keep internal ports separate from external host bindings and public routes.
- Use database constraints and runtime checks for port allocation.
- Treat Quick Tunnel URLs as temporary.
- Do not describe a Docker container as a full VM or independent kernel.
- Treat privileged DinD as high risk; MVP is trusted-team-only until reviewed.
- Add tests for authorization, provisioning, port allocation, routing, and cleanup.
- Update status, task tracker, and session log when completing work.
