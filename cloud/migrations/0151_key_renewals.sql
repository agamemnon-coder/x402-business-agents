-- The next secret of a runner's key to Purser Cloud (26 Dec 2026; cloud/src/keyRenewal.ts, X-PLAN-003): the runner offers
-- the SHA-256 of a secret it made itself, signed with its own key, and the first request with that secret puts it in the
-- place of the one before, which then opens nothing. One row per key, gone once it is in use. Never a secret.
CREATE TABLE IF NOT EXISTS key_renewals (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, secret_sha256 TEXT NOT NULL, offered_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));
