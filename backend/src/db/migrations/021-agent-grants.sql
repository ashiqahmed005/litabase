CREATE TABLE IF NOT EXISTS agent_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tools TEXT[] NOT NULL CHECK (cardinality(tools) > 0),
  token_hash TEXT,
  token_prefix VARCHAR(24),
  token_expires_at TIMESTAMPTZ,
  enabled_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS agent_grants_user
  ON agent_grants(user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS agent_grants_token_hash
  ON agent_grants(token_hash) WHERE token_hash IS NOT NULL;
