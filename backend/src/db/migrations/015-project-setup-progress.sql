-- Keep setup progress independently resumable for each user and project scope.
ALTER TABLE setup_progress
  DROP CONSTRAINT IF EXISTS setup_progress_pkey,
  DROP CONSTRAINT IF EXISTS setup_progress_project_id_fkey,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD CONSTRAINT setup_progress_project_id_fkey
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS setup_progress_user_legacy
  ON setup_progress(user_id) WHERE project_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS setup_progress_user_project
  ON setup_progress(user_id, project_id) WHERE project_id IS NOT NULL;
