ALTER TABLE environments DROP CONSTRAINT IF EXISTS environments_slug_key;
ALTER TABLE environments DROP CONSTRAINT IF EXISTS environments_docker_container_name_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_environments_active_slug
  ON environments (slug)
  WHERE state <> 'DELETED';

CREATE UNIQUE INDEX IF NOT EXISTS uq_environments_active_container_name
  ON environments (docker_container_name)
  WHERE state <> 'DELETED';
