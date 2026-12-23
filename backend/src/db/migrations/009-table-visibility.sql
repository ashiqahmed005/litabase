ALTER TABLE connections ADD COLUMN IF NOT EXISTS hidden_tables JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE connections ADD COLUMN IF NOT EXISTS hidden_columns JSONB NOT NULL DEFAULT '[]'::jsonb;
