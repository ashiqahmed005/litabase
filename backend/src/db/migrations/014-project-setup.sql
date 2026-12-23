-- Project-owned setup progress keeps starter flows bound to their project.
ALTER TABLE setup_progress
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS setup_progress_project ON setup_progress(project_id);
