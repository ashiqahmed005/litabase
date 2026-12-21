CREATE TABLE setup_progress (
  user_id UUID PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  project TEXT NOT NULL,
  connection_id UUID REFERENCES connections ON DELETE SET NULL,
  dashboard_id UUID REFERENCES dashboards ON DELETE SET NULL
);
