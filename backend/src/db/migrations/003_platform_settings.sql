-- OJ-017: Platform settings for physical hardware usage limit
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_settings (key, value)
VALUES ('hardware_usage_limit_percent', '80'::jsonb)
ON CONFLICT (key) DO NOTHING;
