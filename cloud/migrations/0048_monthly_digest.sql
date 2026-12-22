-- The monthly digest every owner gets (22 Dec 2026, cloud/src/monthlyDigest.ts): one row per company and month, kept in
-- the portal with its SHA-256; and whether its e-mail is on (an owner switches it; every owner is told). Also made by the
-- code itself. Purged with the company (cloud/src/privacy.ts EDGE_TENANT_TABLES).
CREATE TABLE IF NOT EXISTS monthly_digests (tenant_id TEXT NOT NULL, month TEXT NOT NULL, made_at TEXT NOT NULL, digest_json TEXT NOT NULL, sha256 TEXT NOT NULL, mailed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, month));
CREATE TABLE IF NOT EXISTS digest_settings (tenant_id TEXT NOT NULL PRIMARY KEY, mail_on INTEGER NOT NULL, changed_at TEXT NOT NULL, changed_by TEXT NOT NULL);
