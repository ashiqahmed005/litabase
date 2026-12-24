-- Versioned pages and reusable charts. Dashboards remain the stable page
-- identity; revisions are append-only configuration snapshots. Existing
-- delivery readers continue to use the live dashboard rows for now.

ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS draft_version BIGINT NOT NULL DEFAULT 0;
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS filters JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='dashboards'::regclass AND conname='dashboards_filters_array'
  ) THEN
    ALTER TABLE dashboards ADD CONSTRAINT dashboards_filters_array
      CHECK (jsonb_typeof(filters) = 'array');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS charts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS charts_project ON charts(project_id);

CREATE TABLE IF NOT EXISTS chart_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chart_id UUID NOT NULL REFERENCES charts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  query_id UUID NOT NULL,
  query_revision_id UUID NOT NULL,
  title VARCHAR(255),
  chart_type VARCHAR(50) NOT NULL,
  chart_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (chart_id, revision),
  UNIQUE (chart_id, id),
  FOREIGN KEY (query_id, query_revision_id)
    REFERENCES query_revisions(query_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS chart_revisions_query_revision
  ON chart_revisions(query_revision_id);
CREATE INDEX IF NOT EXISTS chart_revisions_query
  ON chart_revisions(query_id);

CREATE TABLE IF NOT EXISTS dashboard_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_id UUID NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  layout JSONB NOT NULL DEFAULT '[]'::jsonb,
  filters JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(filters) = 'array'),
  note VARCHAR(500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dashboard_id, revision),
  UNIQUE (dashboard_id, id)
);

CREATE INDEX IF NOT EXISTS dashboard_revisions_dashboard
  ON dashboard_revisions(dashboard_id, revision DESC);

CREATE TABLE IF NOT EXISTS dashboard_revision_placements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_revision_id UUID NOT NULL REFERENCES dashboard_revisions(id) ON DELETE CASCADE,
  widget_id UUID,
  text_title VARCHAR(255),
  chart_revision_id UUID REFERENCES chart_revisions(id) ON DELETE RESTRICT,
  text_content TEXT,
  position JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dashboard_revision_id, widget_id),
  CHECK (
    (chart_revision_id IS NOT NULL AND text_content IS NULL)
    OR (chart_revision_id IS NULL AND text_content IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS dashboard_revision_placements_revision
  ON dashboard_revision_placements(dashboard_revision_id, created_at, id);
CREATE INDEX IF NOT EXISTS dashboard_revision_placements_chart_revision
  ON dashboard_revision_placements(chart_revision_id);

ALTER TABLE widgets ADD COLUMN IF NOT EXISTS chart_id UUID REFERENCES charts(id) ON DELETE SET NULL;
ALTER TABLE widgets ADD COLUMN IF NOT EXISTS chart_revision_id UUID REFERENCES chart_revisions(id) ON DELETE SET NULL;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='widgets'::regclass AND conname='widget_chart_revision'
  ) THEN
    ALTER TABLE widgets ADD CONSTRAINT widget_chart_revision
      FOREIGN KEY (chart_id, chart_revision_id)
      REFERENCES chart_revisions(chart_id, id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='widgets'::regclass AND conname='widget_chart_pair'
  ) THEN
    ALTER TABLE widgets ADD CONSTRAINT widget_chart_pair
      CHECK ((chart_id IS NULL) = (chart_revision_id IS NULL));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='widgets'::regclass AND conname='widget_text_no_chart'
  ) THEN
    ALTER TABLE widgets ADD CONSTRAINT widget_text_no_chart
      CHECK (COALESCE(chart_type, 'table') <> 'text' OR chart_id IS NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS widgets_chart ON widgets(chart_id);
CREATE INDEX IF NOT EXISTS widgets_chart_revision ON widgets(chart_revision_id);

-- An explicit query revision supplied by a reusable chart must survive the
-- insert/update. Draft edits that only change query_id still pin the latest
-- revision through the existing path.
CREATE OR REPLACE FUNCTION pin_widget_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.chart_type = 'text' THEN
    NEW.query_id := NULL;
    NEW.revision_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.query_id IS NULL THEN
    NEW.revision_id := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR OLD.query_id IS DISTINCT FROM NEW.query_id THEN
    IF NEW.revision_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM query_revisions WHERE query_id = NEW.query_id AND id = NEW.revision_id
    ) THEN
      RETURN NEW;
    END IF;
    SELECT id INTO STRICT NEW.revision_id FROM query_revisions WHERE query_id = NEW.query_id
      ORDER BY revision DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS widget_revision_pin ON widgets;
CREATE TRIGGER widget_revision_pin BEFORE INSERT OR UPDATE OF query_id, chart_type ON widgets
  FOR EACH ROW EXECUTE FUNCTION pin_widget_revision();

-- Preserve the historical pin for every existing data widget and seed one
-- baseline page revision per dashboard before any draft-token triggers exist.
DO $$
DECLARE
  widget_row RECORD;
  new_chart_id UUID;
  new_chart_revision_id UUID;
BEGIN
  FOR widget_row IN
    SELECT w.*, d.project_id AS dashboard_project_id, d.created_by AS dashboard_created_by
    FROM widgets w
    JOIN dashboards d ON d.id = w.dashboard_id
    WHERE COALESCE(w.chart_type, 'table') <> 'text'
      AND w.query_id IS NOT NULL
      AND w.revision_id IS NOT NULL
    ORDER BY w.created_at, w.id
  LOOP
    new_chart_id := gen_random_uuid();
    new_chart_revision_id := gen_random_uuid();
    INSERT INTO charts(id, project_id, created_by, created_at)
    VALUES (
      new_chart_id,
      widget_row.dashboard_project_id,
      widget_row.dashboard_created_by,
      COALESCE(widget_row.created_at, NOW())
    );
    INSERT INTO chart_revisions(
      id, chart_id, revision, query_id, query_revision_id, title,
      chart_type, chart_config, created_by, created_at
    ) VALUES (
      new_chart_revision_id,
      new_chart_id,
      1,
      widget_row.query_id,
      widget_row.revision_id,
      widget_row.title,
      COALESCE(widget_row.chart_type, 'table'),
      COALESCE(widget_row.chart_config, '{}'::jsonb),
      widget_row.dashboard_created_by,
      COALESCE(widget_row.created_at, NOW())
    );
    UPDATE widgets
    SET chart_id = new_chart_id, chart_revision_id = new_chart_revision_id
    WHERE id = widget_row.id;
  END LOOP;
END $$;

DO $$
DECLARE
  dashboard_row RECORD;
  new_revision_id UUID;
BEGIN
  FOR dashboard_row IN SELECT * FROM dashboards ORDER BY created_at, id
  LOOP
    new_revision_id := gen_random_uuid();
    INSERT INTO dashboard_revisions(
      id, dashboard_id, revision, title, description, layout, filters,
      note, created_by, created_at
    ) VALUES (
      new_revision_id,
      dashboard_row.id,
      1,
      dashboard_row.name,
      dashboard_row.description,
      COALESCE(dashboard_row.layout, '[]'::jsonb),
      '[]'::jsonb,
      NULL,
      dashboard_row.created_by,
      COALESCE(dashboard_row.updated_at, dashboard_row.created_at, NOW())
    );
    INSERT INTO dashboard_revision_placements(
      dashboard_revision_id, widget_id, text_title, chart_revision_id,
      text_content, position, created_at
    )
    SELECT
      new_revision_id,
      w.id,
      CASE WHEN COALESCE(w.chart_type, 'table') = 'text' THEN w.title ELSE NULL END,
      CASE WHEN COALESCE(w.chart_type, 'table') = 'text' THEN NULL ELSE w.chart_revision_id END,
      CASE WHEN COALESCE(w.chart_type, 'table') = 'text'
        THEN COALESCE(w.chart_config->>'content', '')
        ELSE NULL END,
      COALESCE(w.position, '{}'::jsonb),
      COALESCE(w.created_at, NOW())
    FROM widgets w
    WHERE w.dashboard_id = dashboard_row.id
      AND (COALESCE(w.chart_type, 'table') = 'text' OR w.chart_revision_id IS NOT NULL)
    ORDER BY CASE WHEN jsonb_typeof(w.position->'order') = 'number'
      THEN (w.position->>'order')::numeric END NULLS LAST, w.created_at, w.id;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION bump_dashboard_draft_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.dashboard_id IS NOT NULL THEN
    UPDATE dashboards SET draft_version = draft_version + 1 WHERE id = OLD.dashboard_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE')
     AND NEW.dashboard_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.dashboard_id IS DISTINCT FROM OLD.dashboard_id) THEN
    UPDATE dashboards SET draft_version = draft_version + 1 WHERE id = NEW.dashboard_id;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS widgets_bump_dashboard_draft_version ON widgets;
CREATE TRIGGER widgets_bump_dashboard_draft_version
  AFTER INSERT OR UPDATE OR DELETE ON widgets
  FOR EACH ROW EXECUTE FUNCTION bump_dashboard_draft_version();

CREATE OR REPLACE FUNCTION bump_dashboard_content_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.name, NEW.description, NEW.layout, NEW.filters) IS DISTINCT FROM
     (OLD.name, OLD.description, OLD.layout, OLD.filters) THEN
    NEW.draft_version := OLD.draft_version + 1;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS dashboards_bump_content_version ON dashboards;
CREATE TRIGGER dashboards_bump_content_version
  BEFORE UPDATE ON dashboards
  FOR EACH ROW EXECUTE FUNCTION bump_dashboard_content_version();

CREATE OR REPLACE FUNCTION reject_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_value JSONB;
  new_value JSONB;
BEGIN
  old_value := to_jsonb(OLD);
  new_value := to_jsonb(NEW);
  -- Deleting a user clears the actor reference. That single FK-driven update
  -- is allowed; every stored configuration field remains immutable.
  IF TG_TABLE_NAME IN ('chart_revisions', 'dashboard_revisions')
     AND OLD.created_by IS NOT NULL AND NEW.created_by IS NULL THEN
    old_value := old_value - 'created_by';
    new_value := new_value - 'created_by';
  END IF;
  IF old_value = new_value THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Revision records are immutable' USING ERRCODE = 'check_violation';
END $$;

DROP TRIGGER IF EXISTS chart_revisions_immutable ON chart_revisions;
CREATE TRIGGER chart_revisions_immutable
  BEFORE UPDATE ON chart_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_revision_update();

DROP TRIGGER IF EXISTS dashboard_revisions_immutable ON dashboard_revisions;
CREATE TRIGGER dashboard_revisions_immutable
  BEFORE UPDATE ON dashboard_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_revision_update();

DROP TRIGGER IF EXISTS dashboard_revision_placements_immutable ON dashboard_revision_placements;
CREATE TRIGGER dashboard_revision_placements_immutable
  BEFORE UPDATE ON dashboard_revision_placements
  FOR EACH ROW EXECUTE FUNCTION reject_revision_update();

CREATE OR REPLACE FUNCTION enforce_chart_revision_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chart_project UUID;
  query_project UUID;
BEGIN
  SELECT c.project_id, q.project_id INTO chart_project, query_project
  FROM charts c JOIN queries q ON q.id = NEW.query_id
  WHERE c.id = NEW.chart_id;
  IF chart_project IS DISTINCT FROM query_project THEN
    RAISE EXCEPTION 'Chart revision query must belong to the chart project'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS chart_revision_project_scope ON chart_revisions;
CREATE TRIGGER chart_revision_project_scope
  BEFORE INSERT ON chart_revisions
  FOR EACH ROW EXECUTE FUNCTION enforce_chart_revision_scope();

CREATE OR REPLACE FUNCTION enforce_widget_chart_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chart_project UUID;
  dashboard_project UUID;
BEGIN
  IF NEW.chart_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT project_id INTO chart_project FROM charts WHERE id = NEW.chart_id;
  SELECT project_id INTO dashboard_project FROM dashboards WHERE id = NEW.dashboard_id;
  IF chart_project IS DISTINCT FROM dashboard_project THEN
    RAISE EXCEPTION 'Widget chart must belong to the dashboard project'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS widget_chart_project_scope ON widgets;
CREATE TRIGGER widget_chart_project_scope
  BEFORE INSERT OR UPDATE OF chart_id, dashboard_id ON widgets
  FOR EACH ROW EXECUTE FUNCTION enforce_widget_chart_scope();

CREATE OR REPLACE FUNCTION enforce_placement_chart_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chart_project UUID;
  dashboard_project UUID;
BEGIN
  IF NEW.chart_revision_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT c.project_id INTO chart_project
  FROM chart_revisions cr JOIN charts c ON c.id = cr.chart_id
  WHERE cr.id = NEW.chart_revision_id;
  SELECT d.project_id INTO dashboard_project
  FROM dashboard_revisions dr JOIN dashboards d ON d.id = dr.dashboard_id
  WHERE dr.id = NEW.dashboard_revision_id;
  IF chart_project IS DISTINCT FROM dashboard_project THEN
    RAISE EXCEPTION 'Placement chart must belong to the dashboard project'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS placement_chart_project_scope ON dashboard_revision_placements;
CREATE TRIGGER placement_chart_project_scope
  BEFORE INSERT OR UPDATE OF chart_revision_id, dashboard_revision_id
  ON dashboard_revision_placements
  FOR EACH ROW EXECUTE FUNCTION enforce_placement_chart_scope();

CREATE OR REPLACE FUNCTION enforce_project_ownership_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'dashboards' AND (
    EXISTS (SELECT 1 FROM widgets WHERE dashboard_id = OLD.id)
    OR EXISTS (
      SELECT 1 FROM dashboard_revisions dr
      JOIN dashboard_revision_placements p ON p.dashboard_revision_id = dr.id
      WHERE dr.dashboard_id = OLD.id AND p.chart_revision_id IS NOT NULL
    )
  ) THEN
    RAISE EXCEPTION 'Cannot change project ownership of a dashboard with widgets'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'queries' AND (
    EXISTS (SELECT 1 FROM widgets WHERE query_id = OLD.id)
    OR EXISTS (
      SELECT 1 FROM chart_revisions cr
      JOIN query_revisions qr ON qr.id = cr.query_revision_id
      WHERE qr.query_id = OLD.id
    )
  ) THEN
    RAISE EXCEPTION 'Cannot change project ownership of a query with widgets or saved chart history'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS dashboard_project_ownership_freeze ON dashboards;
CREATE TRIGGER dashboard_project_ownership_freeze
  BEFORE UPDATE OF project_id ON dashboards
  FOR EACH ROW EXECUTE FUNCTION enforce_project_ownership_freeze();

DROP TRIGGER IF EXISTS query_project_ownership_freeze ON queries;
CREATE TRIGGER query_project_ownership_freeze
  BEFORE UPDATE OF project_id ON queries
  FOR EACH ROW EXECUTE FUNCTION enforce_project_ownership_freeze();
