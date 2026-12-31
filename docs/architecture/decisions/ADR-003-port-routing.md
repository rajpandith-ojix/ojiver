# ADR-003: Separate Internal Ports from External Routes

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Different developers may run applications on the same internal port, such as 3000. Host bindings must not collide.

## Decision

Allow repeated internal ports across separate environment network namespaces. Use a controlled gateway and unique hostname/path routes for HTTP applications. Where host port publishing is required, allocate unique host ports transactionally and verify actual runtime binding.

## Consequences

- Developers can use familiar internal ports in every environment.
- Public application URLs do not need to expose raw host port numbers.
- Port and route lifecycle must be synchronized with environment/application lifecycle.
- Route targets must be restricted to Ojiver-managed resources.
