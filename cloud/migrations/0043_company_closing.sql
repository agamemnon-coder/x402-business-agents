-- How a company closes, and two lookups that name no company (21 Dec 2026). For a database made before it (0001_init.sql
-- has the same for a new one).
-- The approval keys of a company that closed, still in its engine (21 Dec 2026, 0043_company_closing.sql;
-- cloud/src/closing.ts): written with the close itself, gone once the engine dropped them.
CREATE TABLE IF NOT EXISTS closing_keys (tenant_id TEXT NOT NULL PRIMARY KEY, since TEXT NOT NULL);
-- The sign-ins that name no company: the passkey's own id, and a linked account's.
CREATE INDEX IF NOT EXISTS credentials_by_credential ON credentials (credential_id);
CREATE INDEX IF NOT EXISTS identity_links_by_account ON identity_links (provider, issuer, subject);
