-- Headless Purser (13 Dec 2026; cloud/src/headless/, docs/headless.md): asks from an AI, a chat, an e-mail or an ACP
-- checkout, the CFO's delegations, auditors' links, the CFO app's push devices and the sandbox KYB. The same tables are
-- in 0001_init.sql for a new database. Every row carries the company's id, and every query names it (cloud/src/tenant.ts).
--
-- headless_asks: one ask: its kind, the channel it came from, its exact terms (canonical JSON, parsed with zod) and their
-- SHA-256, who proposed it (a key's, token's or channel's id; never a secret), when it lapses, and once the CFO filed it,
-- the engine proposal it became (approved with the passkey there) or who rejected it. It never approves anything.
CREATE TABLE IF NOT EXISTS headless_asks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('payment','supplier','limit_change','rule','pause_agent')), source TEXT NOT NULL CHECK (source IN ('mcp','api','email','slack','teams','talk','acp')), terms_json TEXT NOT NULL, terms_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting','filed','rejected')), proposed_by TEXT NOT NULL, proposed_at TEXT NOT NULL, expires_at TEXT NOT NULL, filed_by TEXT, filed_at TEXT, engine_proposal_id TEXT, decided_by TEXT, decided_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS headless_asks_status ON headless_asks (tenant_id, status, proposed_at);
-- headless_channel_links: a Slack workspace (team id) or a Teams team an owner linked to the company; no secret.
CREATE TABLE IF NOT EXISTS headless_channel_links (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('slack','teams')), external_id TEXT NOT NULL, linked_by TEXT NOT NULL, linked_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS headless_channel_links_external ON headless_channel_links (channel, external_id);
-- headless_email_senders: the ask-mail allow-list: the SHA-256 of a lower-cased address and a masked form, never the address.
CREATE TABLE IF NOT EXISTS headless_email_senders (tenant_id TEXT NOT NULL, id TEXT NOT NULL, sender_sha256 TEXT NOT NULL, masked TEXT NOT NULL, added_by TEXT NOT NULL, added_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
-- headless_quarantine: a note for mail that was not taken (unknown or unauthenticated sender, no PDF, over the limit):
-- the sender's SHA-256, the reason, when. Nothing of the mail itself is kept.
CREATE TABLE IF NOT EXISTS headless_quarantine (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL, sender_sha256 TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- headless_delegations: the CFO's passkey-signed delegation to one deputy: most per ask, currency, window, the canonical
-- terms and their SHA-256, the CFO's credential id, revocation. Public data and hashes only.
CREATE TABLE IF NOT EXISTS headless_delegations (tenant_id TEXT NOT NULL, id TEXT NOT NULL, deputy_user TEXT NOT NULL, max_cents INTEGER NOT NULL CHECK (max_cents > 0), currency TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, terms_json TEXT NOT NULL, terms_sha256 TEXT NOT NULL, cfo_user TEXT NOT NULL, credential_id TEXT NOT NULL, signed_at TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, terms_sha256));
-- headless_auditor_links: an auditor's read-only link: its label, who made it, when it ends, revocation (the token is
-- never stored: it is an HMAC over the company and this row's id).
CREATE TABLE IF NOT EXISTS headless_auditor_links (tenant_id TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, PRIMARY KEY (tenant_id, id));
-- headless_push_subs: a person's device for the CFO app's Web Push: the push service's endpoint and the browser's public
-- key and auth secret (to encrypt to it), when, removal. The push says only "N waiting for your Face ID".
CREATE TABLE IF NOT EXISTS headless_push_subs (tenant_id TEXT NOT NULL, id TEXT NOT NULL, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
-- headless_kyb: the sandbox KYB practice form (one row, id 'kyb'): company details, beneficial owners (names, shares,
-- countries), status. No document and no register check.
CREATE TABLE IF NOT EXISTS headless_kyb (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'kyb'), company_json TEXT NOT NULL, ubos_json TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
