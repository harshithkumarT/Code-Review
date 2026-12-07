-- Async review pipeline: reviews are created in `queued` state and filled in by
-- the worker. Existing rows were produced synchronously, so they default to
-- `completed`.

ALTER TABLE code_reviews
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS provider VARCHAR(32),
  ADD COLUMN IF NOT EXISTS model VARCHAR(100),
  ADD COLUMN IF NOT EXISTS latency_ms INTEGER,
  ADD COLUMN IF NOT EXISTS prompt_version VARCHAR(16),
  ADD COLUMN IF NOT EXISTS suggestions JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100),
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

ALTER TABLE code_reviews DROP CONSTRAINT IF EXISTS code_reviews_status_check;
ALTER TABLE code_reviews ADD CONSTRAINT code_reviews_status_check
  CHECK (status IN ('queued', 'processing', 'completed', 'failed'));

ALTER TABLE code_reviews DROP CONSTRAINT IF EXISTS code_reviews_source_check;
ALTER TABLE code_reviews ADD CONSTRAINT code_reviews_source_check
  CHECK (source IN ('web', 'upload', 'github'));

-- A client retrying a POST with the same Idempotency-Key gets the original review back.
CREATE UNIQUE INDEX IF NOT EXISTS uq_code_reviews_user_idempotency
  ON code_reviews(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Lets the stuck-job sweeper find work quickly without scanning completed rows.
CREATE INDEX IF NOT EXISTS idx_code_reviews_pending
  ON code_reviews(status, updated_at) WHERE status IN ('queued', 'processing');

-- Keep updated_at honest without relying on every UPDATE remembering to set it.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_code_reviews_updated_at ON code_reviews;
CREATE TRIGGER trg_code_reviews_updated_at BEFORE UPDATE ON code_reviews
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
