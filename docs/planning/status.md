# Project Status

**Last updated:** 2026-12-31  
**Overall status:** MVP Complete (`OJ-001` through `OJ-013` Completed)

## Current milestone
All MVP tasks (`OJ-001`–`OJ-013`) completed and verified against live Docker Desktop (WSL2), PostgreSQL 16, Caddy 2.9, and Next.js 15.

## Confirmed product & architecture direction
- Host OS / Docker mode: Windows 11 Home Single Language (`10.0.26300`, x64) with Docker Desktop `4.44.3` (WSL2, `desktop-linux` context, `\\.\pipe\dockerDesktopLinuxEngine` and `\\.\pipe\docker_engine`), Docker Engine `28.3.2` (API `1.51`), kernel `6.6.87.2-microsoft-standard-WSL2`, `overlayfs` driver, `cgroupfs` + `CgroupVersion=2`.
- Host & WSL2 resources: Intel i5-11320H (4c/8t), **7.79 GB** physical RAM (**3.72 GiB / 3,991,101,440 bytes** allocated to WSL2), **75.16 GB** free on `C:`.
- Isolation (`ADR-001`, `ADR-004` Accepted): Standard privileged DinD for a small trusted team.
- Environment image: Custom Ubuntu 24.04 LTS image with `dockerd` and `openssh-server`.
- Access & routing (`ADR-002`, `ADR-003` Accepted): SSH + HTTP app routing. Development starts with Cloudflare Quick Tunnel (HTTP path-based routing) + local SSH until a Cloudflare domain is configured for Named Tunnel + Cloudflare Access.
- Gateway: Caddy using its dynamic Admin API.
- Control plane stack: TypeScript (Node + Fastify/Hono) backend, Next.js/React frontend, PostgreSQL (via Docker), local auth (email/password + HTTP-only session/JWT).
- Storage quotas: Soft monitoring + alerts (Docker Desktop WSL2 `overlayfs` does not reliably enforce hard per-container disk quotas).
- Internal ports may repeat across environments; external routes/host bindings must not collide.

## Not yet confirmed / pending
- Domain and Cloudflare account configuration for Named Tunnel + Access (deferred until after Quick Tunnel dev phase).

## Current risks
- **Tight WSL2 memory budget (3.72 GiB):** Docker Desktop WSL2 currently has ~3.72 GiB RAM (`3,991,101,440` bytes). Postgres + Caddy + control plane + DinD environments must fit within this cap; DinD environments need strict memory limits (e.g., 1 GiB) and low concurrency (1–2 active environments).
- Standard privileged DinD is not a strong security boundary.
- Quick Tunnel URLs are temporary and HTTP-only (single hostname, requires path-based routing during dev).
- Disk quotas for nested Docker data rely on soft monitoring rather than hard enforcement.

## Next action
Optional post-MVP hardening: configure a Cloudflare domain for Named Tunnel + Cloudflare Access (SSH/subdomains) and evaluate rootless DinD or Sysbox on a dedicated Linux host.
