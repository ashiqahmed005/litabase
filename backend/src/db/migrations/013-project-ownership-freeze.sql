-- Project ownership is fixed once widgets depend on a dashboard or query.
-- This database guard protects against future code paths moving owned work
-- between projects after publication or widget references exist.
CREATE OR REPLACE FUNCTION enforce_project_ownership_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'dashboards' AND EXISTS (
    SELECT 1 FROM widgets WHERE dashboard_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot change project ownership of a dashboard with widgets'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'queries' AND EXISTS (
    SELECT 1 FROM widgets WHERE query_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot change project ownership of a query with widgets'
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
