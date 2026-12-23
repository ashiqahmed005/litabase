-- A single isolated sample project seeded from the built-in synthetic dataset.
-- sample_dashboard_id lets retries reopen the existing sample dashboard without
-- replacing edits or duplicating widgets.
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS is_sample BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sample_dashboard_id UUID REFERENCES dashboards(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS projects_single_sample
  ON projects(is_sample) WHERE is_sample;
