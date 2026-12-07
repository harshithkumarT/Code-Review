-- GitHub pull-request review integration.

CREATE TABLE IF NOT EXISTS github_repositories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(200) NOT NULL UNIQUE,         -- "owner/repo", lower-cased
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id UUID REFERENCES teams(id) ON DELETE SET NULL,
  -- Both secrets are AES-256-GCM encrypted (iv:tag:ciphertext, base64).
  webhook_secret_enc TEXT NOT NULL,
  access_token_enc TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_github_repositories_owner ON github_repositories(owner_user_id);

-- GitHub redelivers webhooks; the delivery id makes processing idempotent.
CREATE TABLE IF NOT EXISTS github_webhook_deliveries (
  delivery_id VARCHAR(100) PRIMARY KEY,
  repository_id UUID REFERENCES github_repositories(id) ON DELETE CASCADE,
  event VARCHAR(50) NOT NULL,
  action VARCHAR(50),
  status VARCHAR(20) NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'queued', 'ignored', 'completed', 'failed')),
  detail TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_github_repositories_updated_at ON github_repositories;
CREATE TRIGGER trg_github_repositories_updated_at BEFORE UPDATE ON github_repositories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
