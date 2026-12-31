# ADR-002: Use Cloudflare Tunnel for Remote Access

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Developers need remote access to Ojiver and their environments without requiring inbound router port forwarding.

## Decision

Use Cloudflare Tunnel to connect the host-side gateway to Cloudflare. Use `cloudflared tunnel --url http://localhost:<gateway-port>` for initial Quick Tunnel development. For stable hostnames and controlled access, use a named tunnel with DNS ingress and Cloudflare Access policies.

## Consequences

- Quick Tunnel provides a temporary generated URL, not a permanent per-environment hostname.
- One Quick Tunnel should expose the Ojiver gateway; the gateway routes HTTP applications by hostname/path.
- SSH needs a separate supported Cloudflare Access SSH/TCP configuration; ordinary HTTP Quick Tunnel is not raw SSH.
- Tunnel credentials remain host-side secrets.
