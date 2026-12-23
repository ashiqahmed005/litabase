-- Projects organize saved work inside one installation. Existing resources
-- remain in the legacy scope (project_id IS NULL) under their live checks.
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('author', 'reader')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id, project_id);

ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE RESTRICT;
ALTER TABLE queries ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE RESTRICT;
ALTER TABLE data_models ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS dashboards_project ON dashboards(project_id);
CREATE INDEX IF NOT EXISTS queries_project ON queries(project_id);
CREATE INDEX IF NOT EXISTS data_models_project ON data_models(project_id);

CREATE TABLE IF NOT EXISTS project_sources (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE RESTRICT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, connection_id)
);

CREATE INDEX IF NOT EXISTS project_sources_connection ON project_sources(connection_id);

-- Explicit source authorization is independent of installation connection_grants.
-- The application clears these rows when membership is removed or changed.
CREATE TABLE IF NOT EXISTS project_source_grants (
  project_id UUID NOT NULL,
  connection_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, connection_id, user_id),
  FOREIGN KEY (project_id, connection_id)
    REFERENCES project_sources(project_id, connection_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS project_source_grants_user
  ON project_source_grants(user_id, project_id);

CREATE OR REPLACE FUNCTION enforce_widget_project_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  dashboard_project UUID;
  query_project UUID;
BEGIN
  IF NEW.query_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT project_id INTO dashboard_project FROM dashboards WHERE id = NEW.dashboard_id;
  SELECT project_id INTO query_project FROM queries WHERE id = NEW.query_id;
  IF dashboard_project IS DISTINCT FROM query_project THEN
    RAISE EXCEPTION 'Widget query must belong to the dashboard project'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS widget_project_scope ON widgets;
CREATE TRIGGER widget_project_scope
  BEFORE INSERT OR UPDATE OF query_id, dashboard_id ON widgets
  FOR EACH ROW EXECUTE FUNCTION enforce_widget_project_scope();

-- Project dashboards have no legacy delivery path until project publication and
-- delivery are implemented. Existing legacy objects retain their behavior.
CREATE OR REPLACE VIEW authorized_delivery AS
SELECT u.id AS user_id, d.id AS dashboard_id
FROM users u CROSS JOIN dashboards d
WHERE NOT u.suspended AND d.project_id IS NULL AND (u.role='admin' OR
  (u.role='editor' AND u.id=d.created_by AND EXISTS (
    SELECT 1 FROM delivery_grants g WHERE g.user_id=u.id AND g.dashboard_id=d.id
  )))
AND NOT EXISTS (
  SELECT 1 FROM widgets w LEFT JOIN query_revisions r ON r.id=w.revision_id
  WHERE w.dashboard_id=d.id AND NOT EXISTS (
    SELECT 1 FROM connection_grants c WHERE c.user_id=u.id AND c.connection_id=r.connection_id
  )
);
