# Proposed API Contract

All endpoints are proposals; refine before implementation. Prefix: `/api/v1`.

## Authentication
- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`

## Developer projects
- `GET /projects`
- `POST /projects`
- `GET /projects/{project_id}`
- `PATCH /projects/{project_id}`

## Environments
- `POST /environments` — request an environment; returns `202 Accepted` with environment and operation IDs.
- `GET /environments` — developers see owned environments; admins see all.
- `GET /environments/{environment_id}`
- `POST /environments/{environment_id}/start`
- `POST /environments/{environment_id}/stop`
- `POST /environments/{environment_id}/restart`
- `POST /environments/{environment_id}/exec` — execute a shell command (`bash -lc`) as `dev` inside a `READY` environment (returns `{ exitCode, stdout, stderr, truncated? }`).
- `DELETE /environments/{environment_id}`

Example create request:

```json
{
  "project_id": "uuid",
  "profile": "ubuntu-dind",
  "resources": {
    "cpu": 2,
    "memory_mb": 4096,
    "storage_gb": 30
  }
}
```

Example response:

```json
{
  "environment_id": "uuid",
  "operation_id": "uuid",
  "state": "PROVISIONING"
}
```

## Applications
- `GET /environments/{environment_id}/applications`
- `GET /applications/{application_id}`
- `GET /applications/{application_id}/logs`
- `POST /applications/{application_id}/route` (admin/policy-controlled)

Application discovery and lifecycle operations must be scoped to the environment's inner Docker daemon.

## Admin
- `GET /admin/overview`
- `GET /admin/developers`
- `GET /admin/environments`
- `GET /admin/audit-events`

## Operations
- `GET /operations/{operation_id}`

## API rules
- Enforce ownership and role authorization on every endpoint.
- Validate UUIDs, profile names, resource limits, ports, and route targets.
- Never accept raw Docker API options from the client.
- Return stable error codes and safe messages.
- Use pagination for collection endpoints.
- Redact secrets and sensitive connection material from responses and logs.
