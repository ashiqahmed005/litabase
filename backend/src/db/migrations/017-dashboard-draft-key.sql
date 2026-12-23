-- Idempotency key for project table draft creation. Multiple NULL values are allowed.
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS create_key UUID;
CREATE UNIQUE INDEX IF NOT EXISTS dashboards_create_key_unique
  ON dashboards(created_by, create_key);
