-- Idempotency-Key on the engine's money routes (cloud/src/idempotency.ts), 30 November: the table cloud/migrations/0001_init.sql
-- also creates, for a database made before it. Additive only.

-- One row per company and key, for 24 hours: the request's fingerprint (SHA-256 of its method, path and body), and the
-- first answer's status and body once it answered (NULL while it runs). Removed by the daily job past expires_at.
CREATE TABLE IF NOT EXISTS idempotency_keys (tenant_id TEXT NOT NULL, key TEXT NOT NULL, route TEXT NOT NULL, fingerprint TEXT NOT NULL, status INTEGER, content_type TEXT, body TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key));
CREATE INDEX IF NOT EXISTS idempotency_keys_expiry ON idempotency_keys (expires_at);
