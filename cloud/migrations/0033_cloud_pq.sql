-- 0033_cloud_pq.sql: post-quantum in Purser Cloud (12 Dec 2026; docs/security/post-quantum.md, "Purser Cloud's own records"). The same
-- tables are in 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- tenant_pq_policy: one row per company (id 'main') once none of its data keys (tenant_deks) is wrapped classically
-- only any more (cloud/src/tenantDek.ts): deks_hybrid_at, when; set_by, what marked it (first_key, rewrapped_on_read,
-- sweep). From then on a classical-only wrapping of its data key is refused when read, and no new data key is wrapped
-- classically only (no downgrade). The row is never removed while the company lives; purged with the company.
CREATE TABLE IF NOT EXISTS tenant_pq_policy (tenant_id TEXT NOT NULL, id TEXT NOT NULL, deks_hybrid_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- security_checkpoints: a signed checkpoint over the company's security events (cloud/src/securityCheckpoints.ts), the
-- n-th of its chain: the statement (JSON: the company, n, the id of the one before, how many events it covers and
-- their hash chain's head, when, and the composite public key that signed it), its id (SHA-256 of the statement), and
-- its two signatures (Ed25519 and ML-DSA-65, base64url, both required). No personal data: hashes, counts, public keys.
CREATE TABLE IF NOT EXISTS security_checkpoints (tenant_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), id TEXT NOT NULL, at TEXT NOT NULL, events INTEGER NOT NULL CHECK (events >= 0), head TEXT NOT NULL, statement TEXT NOT NULL, sig_ed25519 TEXT NOT NULL, sig_ml_dsa_65 TEXT NOT NULL, key_id TEXT NOT NULL, PRIMARY KEY (tenant_id, n));
