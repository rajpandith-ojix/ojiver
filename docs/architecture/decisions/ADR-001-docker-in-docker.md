# ADR-001: Use Docker-in-Docker for Developer Environments

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Ojiver should create Linux-based developer environments through the Docker Engine already installed on the host. Developers should use Docker commands inside their environment to deploy application containers.

## Decision

Use an approved Docker-in-Docker environment image for the initial trusted-team prototype. The host Docker Engine creates and runs each environment; an inner Docker daemon inside each environment manages that developer's application containers.

## Consequences

Positive:
- Reuses the host Docker Engine.
- Developers receive an independent inner Docker daemon and image/container namespace.
- Internal application ports can repeat across environments.

Negative / risks:
- Standard DinD often requires privileged mode and is not a strong security boundary.
- Additional CPU, memory, and storage overhead.
- Nested networking and storage need careful configuration.
- Container environments share the host kernel and are not full VMs.

## Alternatives

- Ordinary containers sharing the host Docker socket: rejected because it grants excessive host Docker control and does not provide daemon isolation.
- KVM virtual machines: stronger kernel isolation but different architecture and more resource overhead.
- Rootless DinD/Sysbox: candidates for a hardened follow-up after compatibility testing.
