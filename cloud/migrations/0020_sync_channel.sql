-- The runner's sync, authenticated post-quantum (cloud/src/syncChannel.ts; docs/security/post-quantum.md, "Our own
-- channels"). sync_channel_keys: a runner's hybrid public key (Ed25519 and ML-DSA-65, base64url, and the SHA-256 of
-- both) pinned to one sync API key, once. sync_channel_nonces: each proof's single-use nonce, until it would have expired
-- anyway. sync_channel_settings: required 1, every sync request needs a proof (every company made from 4 Dec 2026);
-- 0 or no row, a company made before, a key with a pinned runner key must still prove it.
CREATE TABLE IF NOT EXISTS sync_channel_keys (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, pub_sha256 TEXT NOT NULL, ed25519 TEXT NOT NULL, ml_dsa_65 TEXT NOT NULL, pinned_at TEXT NOT NULL, pinned_by TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));
CREATE TABLE IF NOT EXISTS sync_channel_nonces (tenant_id TEXT NOT NULL, pub_sha256 TEXT NOT NULL, nonce TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, pub_sha256, nonce));
CREATE INDEX IF NOT EXISTS sync_channel_nonces_by_expiry ON sync_channel_nonces (tenant_id, expires_at);
CREATE TABLE IF NOT EXISTS sync_channel_settings (tenant_id TEXT NOT NULL, id TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
