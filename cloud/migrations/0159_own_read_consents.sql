-- That an owner of a sandbox company ticked that Purser and Claude may read the invoices it uploads (29 Dec 2026,
-- 0159_own_read_consents.sql; cloud/src/ownReadConsent.ts): one row for each company and person, with the version, the language
-- and the committed SHA-256 of the words, when, and when and by whom it was withdrawn. No word of any invoice.
CREATE TABLE IF NOT EXISTS own_read_consents (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, text_version TEXT NOT NULL, language TEXT NOT NULL CHECK (language IN ('en', 'nl')), text_sha256 TEXT NOT NULL CHECK (length(text_sha256) = 64), given_at TEXT NOT NULL, withdrawn_at TEXT, withdrawn_by TEXT, PRIMARY KEY (tenant_id, user_id));
