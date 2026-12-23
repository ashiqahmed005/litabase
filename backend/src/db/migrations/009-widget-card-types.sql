-- Text cards and metric widgets: text cards do not reference a saved query or
-- pinned revision. Keep the revision trigger in sync with those cards.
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
    SELECT id INTO STRICT NEW.revision_id FROM query_revisions WHERE query_id = NEW.query_id
      ORDER BY revision DESC LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS widget_revision_pin ON widgets;
CREATE TRIGGER widget_revision_pin BEFORE INSERT OR UPDATE OF query_id, chart_type ON widgets
  FOR EACH ROW EXECUTE FUNCTION pin_widget_revision();

UPDATE widgets SET query_id = NULL WHERE chart_type = 'text';
