# Infrastructure Architecture

## Initial topology

Single physical host running a supported Linux distribution with Docker Engine. Ojiver control-plane services run as host-managed Docker containers. Developer environments are created by the host Docker Engine.

The host OS and Docker installation mode must be confirmed before implementation. Docker Desktop on Windows and native Docker Engine on Linux have different socket/pipe and networking behavior.

## Host prerequisites to validate

- Supported host OS and version.
- Docker Engine version and API compatibility.
- Docker Compose plugin if used for Ojiver services.
- CPU, RAM, disk, and filesystem capacity.
- Ability to run the selected DinD strategy.
- Network and firewall behavior.
- Cloudflared installation and account/domain configuration.
- Persistent storage location and backup policy.

## Resource accounting

Track:
- Host total CPU/memory/disk.
- Resources reserved for host and Ojiver.
- Requested/allocated environment CPU and memory.
- Environment storage quota/volume size.
- Actual usage where available.

A requested storage number is not automatically a hard quota. Select and test a storage enforcement mechanism before advertising it as guaranteed.

## Deployment principles

- Use pinned image tags/digests.
- Persist PostgreSQL data.
- Persist each environment's inner Docker data separately.
- Back up database and important developer data.
- Keep Cloudflare credentials in host-side secret storage.
- Do not bake secrets into images.
- Keep management and workload networks separate where practical.
