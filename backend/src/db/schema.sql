-- Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(50) DEFAULT 'viewer', -- admin, editor, viewer
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Database connections (user-configured data sources)
CREATE TABLE IF NOT EXISTS connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  type VARCHAR(50) NOT NULL, -- postgres, mysql, sqlite, clickhouse, duckdb
  host VARCHAR(255),
  port INTEGER,
  database_name VARCHAR(255),
  username VARCHAR(255),
  password_encrypted TEXT,
  ssl_enabled BOOLEAN DEFAULT false,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Saved queries
CREATE TABLE IF NOT EXISTS queries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  description TEXT,
  sql_text TEXT NOT NULL,
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Dashboards
CREATE TABLE IF NOT EXISTS dashboards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  description TEXT,
  layout JSONB DEFAULT '[]', -- stores widget positions/sizes
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Dashboard widgets (charts/tables pinned to a dashboard)
CREATE TABLE IF NOT EXISTS widgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dashboard_id UUID REFERENCES dashboards(id) ON DELETE CASCADE,
  query_id UUID REFERENCES queries(id) ON DELETE CASCADE,
  title VARCHAR(255),
  chart_type VARCHAR(50) DEFAULT 'table', -- table, bar, line, pie, scatter
  chart_config JSONB DEFAULT '{}', -- x_column, y_column, color, etc.
  position JSONB DEFAULT '{}', -- {x, y, w, h} for grid layout
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Scheduled reports
CREATE TABLE IF NOT EXISTS schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  dashboard_id UUID REFERENCES dashboards(id) ON DELETE CASCADE,
  cron_expression VARCHAR(100) NOT NULL, -- e.g. "0 9 * * 1" = every Monday 9am
  recipients TEXT[] NOT NULL, -- array of email addresses
  format VARCHAR(20) DEFAULT 'email', -- email, csv
  is_active BOOLEAN DEFAULT true,
  last_run_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invitations (
  email TEXT PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS dashboard_grants (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  dashboard_id UUID REFERENCES dashboards(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, dashboard_id)
);
CREATE TABLE IF NOT EXISTS connection_grants (
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES connections(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, connection_id)
);
CREATE INDEX IF NOT EXISTS widgets_query_dashboard ON widgets(query_id, dashboard_id);

-- S12. Preserve the SQL, source and label of each revision. The application
-- only appends revisions. Publishing changes a widget pointer, not the draft.
CREATE TABLE IF NOT EXISTS query_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  query_id UUID NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  name TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  connection_id UUID REFERENCES connections(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(query_id, revision),
  UNIQUE(query_id, id)
);
CREATE OR REPLACE FUNCTION capture_query_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
     (NEW.name, NEW.sql_text, NEW.connection_id) IS NOT DISTINCT FROM
     (OLD.name, OLD.sql_text, OLD.connection_id) THEN
    RETURN NEW;
  END IF;
  INSERT INTO query_revisions(query_id, revision, name, sql_text, connection_id)
    SELECT NEW.id, COALESCE(MAX(revision),0)+1, NEW.name, NEW.sql_text, NEW.connection_id
    FROM query_revisions WHERE query_id=NEW.id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS query_revision_capture ON queries;
CREATE TRIGGER query_revision_capture AFTER INSERT OR UPDATE OF name,sql_text,connection_id
  ON queries FOR EACH ROW EXECUTE FUNCTION capture_query_revision();

INSERT INTO query_revisions(query_id,revision,name,sql_text,connection_id)
  SELECT id,1,name,sql_text,connection_id FROM queries
  ON CONFLICT(query_id,revision) DO NOTHING;
ALTER TABLE widgets ADD COLUMN IF NOT EXISTS revision_id UUID;
UPDATE widgets w SET revision_id=r.id FROM query_revisions r
  WHERE w.revision_id IS NULL AND r.query_id=w.query_id AND r.revision=1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='widgets'::regclass AND conname='widget_revision') THEN
    ALTER TABLE widgets ADD CONSTRAINT widget_revision FOREIGN KEY(query_id,revision_id)
      REFERENCES query_revisions(query_id,id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION pin_widget_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' OR OLD.query_id IS DISTINCT FROM NEW.query_id THEN
    SELECT id INTO STRICT NEW.revision_id FROM query_revisions WHERE query_id=NEW.query_id
      ORDER BY revision DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS widget_revision_pin ON widgets;
CREATE TRIGGER widget_revision_pin BEFORE INSERT OR UPDATE OF query_id ON widgets
  FOR EACH ROW EXECUTE FUNCTION pin_widget_revision();

ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS admin_events (
  id BIGSERIAL PRIMARY KEY,
  happened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor UUID NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
