# Initial Data Model

This is a logical starting point. Final SQL types, indexes, and migrations are implementation tasks.

## Tables

### `users`
- `id` (UUID, PK)
- `display_name`
- `email` (unique)
- `role` (`ADMIN`, `DEVELOPER`)
- `status`
- `created_at`, `updated_at`

### `projects`
- `id` (UUID, PK)
- `owner_user_id` (FK -> users)
- `name`
- `description`
- `repository_url` (optional)
- `created_at`, `updated_at`

### `environment_profiles`
- `id`
- `name` (e.g. `ubuntu-dind`)
- `base_os`
- `image_reference` (pinned)
- `is_enabled`
- `profile_config` (validated JSON)

### `environments`
- `id` (UUID, PK)
- `owner_user_id` (FK -> users)
- `project_id` (FK -> projects)
- `profile_id` (FK -> environment_profiles)
- `docker_container_id` (unique, nullable until created)
- `docker_container_name` (unique)
- `state`
- `requested_cpu`
- `requested_memory_bytes`
- `requested_storage_bytes`
- `failure_code`, `failure_message`
- `created_at`, `updated_at`, `deleted_at`

### `applications`
- `id` (UUID, PK)
- `environment_id` (FK -> environments)
- `name`
- `inner_container_id` (nullable)
- `internal_port`
- `protocol`
- `state`
- `created_at`, `updated_at`

### `port_allocations`
- `id` (UUID, PK)
- `environment_id` (FK -> environments)
- `application_id` (FK -> applications, nullable)
- `protocol`
- `bind_address`
- `host_port`
- `internal_port`
- `state`
- `created_at`, `released_at`

Unique constraint should prevent simultaneous duplicate host bindings for the same protocol + bind address + host port.

### `remote_routes`
- `id` (UUID, PK)
- `environment_id` (FK -> environments)
- `application_id` (FK -> applications, nullable)
- `hostname`
- `path_prefix` (nullable)
- `target`
- `protocol`
- `state`
- `created_at`, `updated_at`

Use unique route identity constraints appropriate to hostname/path routing.

### `audit_events`
- `id`
- `actor_user_id`
- `action`
- `resource_type`
- `resource_id`
- `metadata` (redacted, non-secret)
- `created_at`

## Data integrity rules

- Project owner must match environment owner unless admin explicitly performs an approved transfer.
- Application belongs to exactly one environment.
- Port allocation belongs to an environment and optionally an application.
- A route must target an Ojiver-managed application/environment.
- Never store plaintext passwords, private keys, Cloudflare tokens, or Docker credentials.
- Use soft-delete/audit strategy for historical ownership and cleanup evidence.
