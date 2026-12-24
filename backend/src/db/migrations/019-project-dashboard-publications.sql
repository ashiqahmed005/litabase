-- A project publication is an independent, explicitly reviewed visibility path.
-- Direct dashboard grants remain in dashboard_grants and are not implied here.
CREATE TABLE IF NOT EXISTS project_dashboard_publications (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  dashboard_id UUID NOT NULL UNIQUE REFERENCES dashboards(id) ON DELETE CASCADE,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  snapshot_hash CHAR(32) NOT NULL CHECK (snapshot_hash ~ '^[0-9a-f]{32}$'),
  PRIMARY KEY (project_id, dashboard_id)
);

CREATE INDEX IF NOT EXISTS project_dashboard_publications_project
  ON project_dashboard_publications(project_id, published_at DESC, dashboard_id);
