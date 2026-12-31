# ADR-004: Restrict MVP to Trusted Developers

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

The proposed standard Docker-in-Docker design may require privileged containers and is not a strong security boundary.

## Decision

Limit the first MVP to a small group of trusted developers. Do not enable public signup or untrusted multi-tenant workloads. Before broader access, evaluate and validate rootless DinD, Sysbox, or VM-based isolation.

## Consequences

- Faster proof of concept with a clear risk boundary.
- Admin must explicitly approve developers.
- Production/public multi-tenancy is out of scope until a security ADR supersedes this decision.
