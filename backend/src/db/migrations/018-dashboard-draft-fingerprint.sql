-- Request fingerprint bound to draft idempotency keys so changed retries cannot reuse an existing draft.
ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS create_fingerprint TEXT;
