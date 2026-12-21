CREATE TABLE threshold_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  query_id UUID NOT NULL,
  revision_id UUID NOT NULL,
  column_name VARCHAR(200) NOT NULL,
  operator VARCHAR(8) NOT NULL CHECK (operator IN ('gt', 'gte', 'lt', 'lte', 'eq', 'ne')),
  threshold NUMERIC(30, 10) NOT NULL,
  cron_expression VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_triggered BOOLEAN NOT NULL DEFAULT false,
  last_scheduled_for TIMESTAMPTZ,
  run_claim_token UUID,
  run_claimed_until TIMESTAMPTZ,
  last_evaluated_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (query_id, revision_id)
    REFERENCES query_revisions(query_id, id) ON DELETE CASCADE
);

CREATE INDEX threshold_alerts_active ON threshold_alerts(cron_expression) WHERE is_active;
