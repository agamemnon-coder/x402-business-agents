-- A company's own key (cloud/src/tenantKeys.ts, docs/security/byok.md, 4 Dec): the key in the company's AWS KMS or
-- Google Cloud KMS that wraps the data key of each secret Purser Cloud keeps for it (the v3 format, ./envelope.ts).
-- One per company (id 'main'); never key material, only which key (its ARN or resource name, and kref, an 8-character
-- id of it). mode: byok (an unwrapped data key may be kept for a minute) or hyok (never beyond the request).
-- enforced_at: from then on no value under Purser's own key opens for the company. There is no row to go back to
-- Purser's key: the setting refuses it.
CREATE TABLE IF NOT EXISTS tenant_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('byok', 'hyok')), provider TEXT NOT NULL CHECK (provider IN ('aws-kms', 'gcp-kms')), key_ref TEXT NOT NULL, kref TEXT NOT NULL, enabled_at TEXT NOT NULL, enabled_by TEXT NOT NULL, enforced_at TEXT, checked_at TEXT, unavailable_since TEXT, last_error TEXT, PRIMARY KEY (tenant_id, id));
