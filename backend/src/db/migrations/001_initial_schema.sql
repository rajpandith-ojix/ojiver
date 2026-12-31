CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'DEVELOPER')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  repository_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_user_id, name)
);

CREATE TABLE IF NOT EXISTS environment_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  base_os TEXT NOT NULL,
  image_reference TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  profile_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO environment_profiles (id, name, base_os, image_reference, is_enabled, profile_config)
VALUES (
  'ubuntu-24.04-dind',
  'Ubuntu 24.04 DinD',
  'ubuntu:24.04',
  'ojiver/ubuntu-dind:0.1.0-poc',
  TRUE,
  '{"defaultCpuCores": 1, "defaultMemoryMb": 1024, "maxCpuCores": 4, "maxMemoryMb": 2048}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS environments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  profile_id TEXT NOT NULL REFERENCES environment_profiles(id) ON DELETE RESTRICT,
  docker_container_id TEXT UNIQUE,
  docker_container_name TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (
    state IN (
      'REQUESTED',
      'PROVISIONING',
      'READY',
      'STOPPING',
      'STOPPED',
      'FAILED',
      'DELETING',
      'DELETED'
    )
  ),
  requested_cpu NUMERIC(4,2) NOT NULL CHECK (requested_cpu > 0),
  requested_memory_bytes BIGINT NOT NULL CHECK (requested_memory_bytes > 0),
  requested_storage_bytes BIGINT NOT NULL CHECK (requested_storage_bytes > 0),
  failure_code TEXT,
  failure_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_environments_owner ON environments(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_environments_project ON environments(project_id);
CREATE INDEX IF NOT EXISTS idx_environments_state ON environments(state);

CREATE TABLE IF NOT EXISTS applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_id UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  inner_container_id TEXT,
  internal_port INTEGER NOT NULL CHECK (internal_port BETWEEN 1 AND 65535),
  protocol TEXT NOT NULL DEFAULT 'http' CHECK (protocol IN ('http', 'https', 'tcp')),
  state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'STOPPED', 'DELETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (environment_id, name)
);

CREATE TABLE IF NOT EXISTS port_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_id UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('tcp', 'udp')),
  bind_address TEXT NOT NULL DEFAULT '127.0.0.1',
  host_port INTEGER NOT NULL CHECK (host_port BETWEEN 1024 AND 65535),
  internal_port INTEGER NOT NULL CHECK (internal_port BETWEEN 1 AND 65535),
  state TEXT NOT NULL DEFAULT 'ALLOCATED' CHECK (state IN ('ALLOCATED', 'RELEASED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ
);

-- Prevent simultaneous duplicate host bindings for the same protocol + bind_address + host_port
CREATE UNIQUE INDEX IF NOT EXISTS uq_port_allocations_active_binding
  ON port_allocations (protocol, bind_address, host_port)
  WHERE state = 'ALLOCATED';

CREATE TABLE IF NOT EXISTS remote_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_id UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  hostname TEXT NOT NULL,
  path_prefix TEXT,
  target TEXT NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'http' CHECK (protocol IN ('http', 'https', 'ssh')),
  state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE', 'INACTIVE', 'DELETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_remote_routes_active_identity
  ON remote_routes (hostname, COALESCE(path_prefix, ''))
  WHERE state <> 'DELETED';

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at DESC);
