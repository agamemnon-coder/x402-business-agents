-- Sign in with GitHub, an invite accepted with an account, and a sign-in that names no company (21 Dec 2026;
-- cloud/src/oidc.ts). For a database made before it (0001_init.sql has the same tables for a new one):
-- 1. identity_links takes the provider 'github' and `account`, the provider's own name for the account (GitHub's @login),
--    shown to the person and never matched on. SQLite cannot change a CHECK in place, so the table is copied once into
--    the wider one, every link kept as it was, then renamed back.
-- 2. oidc_states takes the purpose 'invite', the invite it is for, `replaces` (the person confirmed that this account
--    replaces the one they had linked) and a keyed hash of the network it came from, for the limit per network. Its
--    rows live ten minutes: made anew, so a sign-in open at that moment starts again.

DROP TABLE IF EXISTS identity_links_next;
CREATE TABLE identity_links_next (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'apple', 'github')),
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT,
  account TEXT,
  linked_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, provider, issuer, subject)
);
INSERT INTO identity_links_next (tenant_id, provider, issuer, subject, user_id, email, linked_at)
  SELECT tenant_id, provider, issuer, subject, user_id, email, linked_at FROM identity_links;
DROP TABLE identity_links;
ALTER TABLE identity_links_next RENAME TO identity_links;
CREATE UNIQUE INDEX IF NOT EXISTS identity_links_one_per_person ON identity_links (tenant_id, user_id, provider);

DROP TABLE IF EXISTS oidc_states;
CREATE TABLE oidc_states (
  state_sha256 TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('link', 'sign-in', 'invite')),
  tenant_id TEXT NOT NULL,
  user_id TEXT,
  enrolment_id TEXT,
  provider TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT,
  browser_sha256 TEXT NOT NULL,
  replaces INTEGER NOT NULL DEFAULT 0,
  from_sha256 TEXT,
  expires_at INTEGER NOT NULL
);
