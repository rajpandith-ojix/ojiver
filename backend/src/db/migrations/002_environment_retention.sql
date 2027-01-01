-- OJ-016: Optional auto-delete retention period for environments
ALTER TABLE environments
  ADD COLUMN IF NOT EXISTS auto_delete_months INTEGER NULL
    CHECK (auto_delete_months IS NULL OR auto_delete_months >= 1),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_environments_expires_at
  ON environments (expires_at)
  WHERE expires_at IS NOT NULL AND state <> 'DELETED';
