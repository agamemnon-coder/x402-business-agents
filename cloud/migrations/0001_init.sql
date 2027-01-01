-- Purser Cloud: one database for every tenant; every row carries tenant_id and every query is scoped by it
-- (cloud/src/tenant.ts). Bookkeeping records are append-only or versioned; nothing is overwritten silently.

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  -- The language of the company's pages, for everyone ('nl', the default, or 'en'); a person may choose their own.
  language TEXT NOT NULL DEFAULT 'nl' CHECK (language IN ('nl', 'en')),
  created_at TEXT NOT NULL,
  closed_at TEXT,
  -- After this day a closed tenant's records may be purged (the end of the seventh year after its last records).
  purge_after TEXT
);

CREATE TABLE IF NOT EXISTS users (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'cfo', 'accountant', 'viewer', 'clerk')),
  -- The person's own language for the pages; NULL follows the company's.
  language TEXT CHECK (language IN ('nl', 'en')),
  created_at TEXT NOT NULL,
  erased_at TEXT,
  -- Bumped on sign-out, erasure, a role change or a closed account: every session issued before stops working.
  session_gen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS credentials (
  tenant_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  x TEXT NOT NULL,
  y TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, credential_id)
);

CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  secret_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  -- The person behind the key (a key made by a key inherits it): erasing that person revokes it.
  created_by_user TEXT,
  -- The key that made this one, if a key did: revoking it revokes this one too, and this one never has more scope or
  -- a later expiry than it (red team round 4).
  parent_key TEXT,
  -- 'first-owner': a new company's starter key, good only for the first owner's passkey and revoked when that passkey
  -- exists (red team round 5). 'recovery': issued by the platform for one owner who lost their passkey, a day long,
  -- good only for that owner's passkey enrolment and spent when it is redeemed. NULL: an ordinary key.
  purpose TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT
);

-- A passkey enrolment an owner starts for one person: single use, short-lived, only the hash of its secret is kept.
CREATE TABLE IF NOT EXISTS enrolments (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  token_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  -- Who started it (red team round 5): 'session' or 'key', the person behind it, and whether a signed-in owner did.
  -- At redeem the starter must still be live, and an owner's passkey started by anyone but a signed-in owner still
  -- needs no owner to have one. A newer enrolment for the person, or the starter's revoke or erasure, cancels it.
  created_by_kind TEXT NOT NULL DEFAULT 'key',
  created_by_user TEXT,
  by_owner INTEGER NOT NULL DEFAULT 0,
  -- 1: started with a recovery key the platform issued for this owner (lost passkey). Redeemed, it removes the owner's
  -- other passkeys, ends their sessions and spends the recovery key, all in the write that adds the new passkey.
  recovery INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  cancelled_at TEXT,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS enrolments_by_id ON enrolments (id);

CREATE TABLE IF NOT EXISTS rate_hits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE IF NOT EXISTS vendors (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS invoices (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  vendor TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  due_date TEXT NOT NULL,
  currency TEXT NOT NULL,
  total TEXT NOT NULL,
  status TEXT NOT NULL,
  doc_sha256 TEXT NOT NULL,
  received_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS invoices_by_status ON invoices (tenant_id, status, received_at);

CREATE TABLE IF NOT EXISTS payments (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  invoice_id TEXT,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
-- The payouts of an invoice (31 Dec 2026, 0164_log_by_subject.sql; cloud/src/billState.ts).
CREATE INDEX IF NOT EXISTS payments_by_invoice ON payments (tenant_id, invoice_id);

-- The transactions register (src/money/register.ts): every money movement the runner knows, on every rail, versioned
-- like a payment. sort_key is the moment and the id, so a list can page newest first.
CREATE TABLE IF NOT EXISTS transactions (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  sort_key TEXT NOT NULL,
  at TEXT NOT NULL,
  rail TEXT NOT NULL,
  direction TEXT NOT NULL,
  currency TEXT NOT NULL,
  moved INTEGER NOT NULL,
  reconciliation TEXT NOT NULL,
  version INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS transactions_by_time ON transactions (tenant_id, sort_key);

-- Every earlier version of a vendor, invoice, payment or transaction, kept when a newer one replaces it.
CREATE TABLE IF NOT EXISTS object_history (
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  body_json TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  replaced_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kind, id, version)
);

CREATE TABLE IF NOT EXISTS documents (
  tenant_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, sha256)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  tenant_id TEXT NOT NULL,
  entry_id INTEGER NOT NULL,
  posting_date TEXT NOT NULL,
  doc_date TEXT NOT NULL,
  description TEXT NOT NULL,
  entry_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, entry_id)
);

CREATE TABLE IF NOT EXISTS ledger_lines (
  tenant_id TEXT NOT NULL,
  entry_id INTEGER NOT NULL,
  line_no INTEGER NOT NULL,
  posting_date TEXT NOT NULL,
  account TEXT NOT NULL,
  currency TEXT NOT NULL,
  debit_cents INTEGER NOT NULL,
  credit_cents INTEGER NOT NULL,
  vat_code TEXT,
  vat_cents INTEGER,
  party TEXT,
  doc_ref TEXT,
  due_date TEXT,
  PRIMARY KEY (tenant_id, entry_id, line_no)
);

CREATE TABLE IF NOT EXISTS audit_rows (
  tenant_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL,
  event TEXT NOT NULL,
  subject TEXT,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, seq)
);
-- What the log says of one invoice or one payment request, without reading the rest (31 Dec 2026, 0164_log_by_subject.sql).
CREATE INDEX IF NOT EXISTS audit_rows_by_subject ON audit_rows (tenant_id, subject, event);

CREATE TABLE IF NOT EXISTS inbound_mail (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'done', 'refused')),
  note TEXT,
  filed INTEGER,
  left_json TEXT,
  settled_at TEXT,
  settled_by TEXT,
  settled_as TEXT,
  PRIMARY KEY (tenant_id, id)
);

-- What the cloud did with a person's data on request, and when (the request itself is kept, its content is not).
CREATE TABLE IF NOT EXISTS erasures (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  subject TEXT NOT NULL,
  done_at TEXT NOT NULL,
  done_by TEXT NOT NULL,
  detail TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- One row per push the cloud accepted, written in the push's own transaction. by_key is filled at commit time from the
-- key that sent it, and only while that key is live: a push racing its key's revoke fails as a whole (cloud/src/tenant.ts).
CREATE TABLE IF NOT EXISTS push_log (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  by_key TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- The runner's own health as it last reported it (POST /v1/health/report): alert codes and severities only, never the
-- words (they can name suppliers or proposals). One row per company, id 'latest'.
CREATE TABLE IF NOT EXISTS runner_health (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'alert')),
  alerts_json TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- The runner's authority map as last pushed (cloud/src/authorityMap.ts), one row per company.
CREATE TABLE IF NOT EXISTS authority_maps (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, policy_sha256 TEXT NOT NULL, body_json TEXT NOT NULL, body_sha256 TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- The runner's compliance evidence in short as last pushed (cloud/src/compliance.ts), one row per company: counts only.
CREATE TABLE IF NOT EXISTS compliance_summaries (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, body_json TEXT NOT NULL, body_sha256 TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- The runner's money loop in short as last pushed (cloud/src/moneyLoop.ts), one row per company: cash, the forecast, FX
-- and the receivables by invoice number and amount (no customer or payer name).
CREATE TABLE IF NOT EXISTS money_loops (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, body_json TEXT NOT NULL, body_sha256 TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- The company's alert webhook, set by an owner: alert events are POSTed to it, signed with HMAC-SHA256 under its
-- secret (kept here to sign with; never exported or shown again). Turned off after 20 failed deliveries in a row.
CREATE TABLE IF NOT EXISTS webhooks (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_status INTEGER,
  disabled_at TEXT,
  PRIMARY KEY (tenant_id, id)
);

-- What happened to a company's access that its owners must be able to see afterwards (an owner recovery, a staged
-- export and its download): who, when, what; never a secret. Append-only.
CREATE TABLE IF NOT EXISTS security_events (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS security_events_by_time ON security_events (tenant_id, at);

-- A staged export (GET /v1/export in parts, built into R2 under exports/<tenant>/<id>/): one open at a time per company,
-- kept a day, then its parts are removed and its status says so. Its parts are fetched with short-lived signed links.
CREATE TABLE IF NOT EXISTS exports (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  status TEXT NOT NULL,            -- building | ready | failed | expired
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  parts_json TEXT NOT NULL,        -- [{table, n, rows, bytes, sha256}]
  bytes INTEGER NOT NULL,
  downloaded_at TEXT,
  PRIMARY KEY (tenant_id, id)
);

-- The company's Airwallex account opened through Purser as a platform (docs/airwallex-platform.md; off unless the cloud
-- is configured for it). One row per company, id 'main': the account's id and its onboarding status as Airwallex's
-- account.* webhooks report it (event_at: the newest event's x-timestamp). Never a key, never the onboarding link.
CREATE TABLE IF NOT EXISTS awx_accounts (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  -- Unique: one Airwallex account belongs to one company (NULL while the request to Airwallex is under way).
  account_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('opening', 'created', 'pending', 'action_required', 'active', 'refused', 'dormant', 'closed')),
  business_name TEXT NOT NULL,
  country_code TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  event_at INTEGER NOT NULL DEFAULT 0,
  -- The idempotency id sent with the account's create (every retry of the same opening sends the same one, so Airwallex
  -- opens one account), and the nonce of the attempt that may finish the row (red team 6: a slow first request and its
  -- replacement opened two accounts and crossed their ids).
  request_id TEXT,
  attempt TEXT,
  -- The company's agreement to Airwallex's terms before the account was opened: who, when, which version.
  consent_by TEXT,
  consent_at TEXT,
  consent_terms TEXT,
  PRIMARY KEY (tenant_id, id)
);

-- The hands-on deployment (purser-try, cloud/src/try/): a visitor's test company, the switches that run the demo, the
-- day's address salt and the admin's changes. None of these tables exists for the product's own companies' data: a
-- try company's own rows live in the tables above, under its tenant id, and are swept with it after 24 hours.
-- A visitor's company: its pool ('public', 'event', 'jury'), the start address keyed with the day's salt (never the
-- address itself; NULL for event and jury), the hash of the visitor's token (never the token), and when it was swept.
CREATE TABLE IF NOT EXISTS try_companies (
  tenant_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  pool TEXT NOT NULL CHECK (pool IN ('public', 'event', 'jury')),
  addr TEXT,
  visitor_sha256 TEXT NOT NULL,
  wiped_at TEXT,
  -- Sweeps whose engine would not wipe: such a company is tried again after the others, so it never holds them up.
  sweep_tries INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS try_companies_by_expiry ON try_companies (wiped_at, expires_at);
CREATE INDEX IF NOT EXISTS try_companies_by_created ON try_companies (created_at);
-- The demo's switches and caps (cloud/src/try/switches.ts): a missing row is off, or 0.
CREATE TABLE IF NOT EXISTS try_switches (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Every change the admin made to a switch: when, which key, the old and the new value; never the admin's token.
CREATE TABLE IF NOT EXISTS try_admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  key TEXT NOT NULL,
  old TEXT,
  new TEXT
);
-- One random salt per UTC day for keying a start address; deleted after 48 hours, so an old key cannot be redone.
CREATE TABLE IF NOT EXISTS try_salts (
  day TEXT PRIMARY KEY,
  salt TEXT NOT NULL
);

-- Claude in the engine under caps (cloud/src/engine/spend.ts; lane A of the hands-on demo). try_spend: what each scope
-- has spent or holds reserved, in micro-USD at list price; a scope is 'all', 'day:<pool>:<YYYY-MM-DD>', 'co:<tenant>' or
-- 'addr:<hash>:<YYYY-MM-DD>'. A reservation adds its whole ceiling at once, and its settlement gives back what was not
-- used. try_resv: one row per reservation; it counts as in flight while 'open', and one older than ten minutes is closed
-- at its full amount. No prompt, no answer and no address is kept here (an address only as its salted hash in a scope).
CREATE TABLE IF NOT EXISTS try_spend (
  scope TEXT PRIMARY KEY,
  micros INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS try_resv (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  micros INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'settled', 'expired'))
);
CREATE INDEX IF NOT EXISTS try_resv_open ON try_resv (state, started_at);
-- Accounts a company connects to Purser itself by OAuth (docs/real-customers.md; off unless the cloud is configured for
-- it): its existing Airwallex account and its Moneybird administration. The tokens are sealed (AES-256-GCM; the key is
-- a Worker secret, and each value is bound to its company, provider and field: cloud/src/sealed.ts). No token is ever
-- logged or shown; only the company's own runner gets a short-lived access token (GET /v1/connect/{provider}/token).
CREATE TABLE IF NOT EXISTS oauth_connections (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('airwallex', 'moneybird')),
  status TEXT NOT NULL CHECK (status IN ('connected', 'disconnected')),
  -- Airwallex: the account the tokens act for (acct_…, from the token answer); one account belongs to one company.
  account_ref TEXT,
  scope TEXT NOT NULL DEFAULT '',
  access_sealed TEXT,
  access_expires_at INTEGER,
  refresh_sealed TEXT,
  refresh_expires_at INTEGER,
  -- A refresh is under way until this time (ms): one at a time, since Airwallex revokes a refresh token used twice.
  refreshing_until INTEGER NOT NULL DEFAULT 0,
  connected_by TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Why a connection ended: owner (disconnected in Purser), refused (the provider refused the refresh token),
  -- provider (the provider said it was disconnected).
  ended_reason TEXT,
  PRIMARY KEY (tenant_id, provider)
);
CREATE UNIQUE INDEX IF NOT EXISTS oauth_connections_account ON oauth_connections (provider, account_ref) WHERE account_ref IS NOT NULL AND status = 'connected';

-- One OAuth start, kept until its callback (ten minutes at most) and then removed: the state's hash, who started it for
-- which company, and the PKCE verifier (sealed). A state is good once, for that person and company only.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_sha256 TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  user_id TEXT NOT NULL,
  verifier_sealed TEXT,
  expires_at INTEGER NOT NULL
);

-- Connect Claude (cloud/src/claude/oauth.ts): one authorization code, from the consent page to the token request (five
-- minutes, good once). Only the code's hash is kept, with the connector key it was issued for (its id, never its
-- secret), the client, the redirect address and the PKCE challenge (S256) the token request must answer.
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_sha256 TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  client_id_sha256 TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Connect Claude: a consent form's token, once spent (cloud/src/claude/oauth.ts consentToken). Only its hash, until the
-- form would have expired anyway; a second answer with the same form is refused.
CREATE TABLE IF NOT EXISTS oauth_consents (
  token_sha256 TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

-- Approval alerts (cloud/src/alerts.ts): who hears that a payment waits for the CFO's Face ID, and on which channel. The
-- target is a WhatsApp number, an e-mail address, a Slack/Teams webhook URL or an ntfy topic's URL (0027); it is used only to send to, never returned
-- by the API, never exported (a webhook URL is a credential) and shown masked everywhere. Set by a signed-in owner after
-- a fresh passkey check (step-up).
CREATE TABLE IF NOT EXISTS alert_targets (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'slack', 'teams', 'ntfy')),
  target TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- One row per alert and target: its id is the hash of the event and the target, so the same event never reaches the
-- same target twice (a replayed push, two dispatches at once). The status, attempts and the provider's message id; the
-- target only masked.
CREATE TABLE IF NOT EXISTS alert_deliveries (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_mask TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'capped', 'no_provider')),
  attempts INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  provider_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS alert_deliveries_by_time ON alert_deliveries (tenant_id, updated_at);

-- Security settings an owner chooses (cloud/src/stepUp.ts). step_up 1: sensitive settings ask for the passkey again
-- after five minutes ("Ask again before sensitive changes"); no row: on (the default since 5 Dec 2026); -1: off, as an
-- owner chose since that day; 0 (the old default's off) is read as on. Changed only by a signed-in owner after a fresh passkey check; every
-- change is a security event.
CREATE TABLE IF NOT EXISTS security_settings (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  step_up INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- Connectors (20 Nov, "connect Purser to anything"; cloud/migrations/0009_connectors.sql adds these to an older database).
-- Slack and Teams live notifications (cloud/src/chatHooks.ts): one incoming-webhook URL per company and product, pasted
-- by an owner. The URL is a credential: used only to send to, never returned by the API (its host only), never exported.
-- Switched off after 20 failed events in a row, like the signed webhook.
CREATE TABLE IF NOT EXISTS chat_hooks (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (id IN ('slack', 'teams')),
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_status INTEGER,
  disabled_at TEXT,
  PRIMARY KEY (tenant_id, id)
);

-- Accounting systems a company connects by OAuth itself (cloud/src/connect.ts): Xero, QuickBooks Online and Exact Online.
-- The same shape as oauth_connections, whose provider check names only airwallex and moneybird. account_ref: Xero's
-- organisation (tenant) id, QuickBooks' company (realm) id; NULL for Exact (its division is the runner's setting).
CREATE TABLE IF NOT EXISTS books_connections (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('xero', 'quickbooks', 'exact')),
  status TEXT NOT NULL CHECK (status IN ('connected', 'disconnected')),
  account_ref TEXT,
  scope TEXT NOT NULL DEFAULT '',
  access_sealed TEXT,
  access_expires_at INTEGER,
  refresh_sealed TEXT,
  refresh_expires_at INTEGER,
  refreshing_until INTEGER NOT NULL DEFAULT 0,
  connected_by TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_reason TEXT,
  PRIMARY KEY (tenant_id, provider)
);

-- Supplier invoices sent to a connected accounting system as draft bills (cloud/src/books/xero.ts): one row per invoice
-- and organisation of that system, written before the bill is sent. organisation: the system's own id of it, '' for a bill
-- sent before this was kept. remote_id: the system's own id for the bill; null while no answer to the sending is known, and
-- '' when it was refused.
CREATE TABLE IF NOT EXISTS books_pushes (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  organisation TEXT NOT NULL DEFAULT '',
  invoice_id TEXT NOT NULL,
  remote_id TEXT,
  pushed_at TEXT NOT NULL,
  pushed_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, provider, organisation, invoice_id)
);

-- Sign in with Google, Microsoft or Apple (cloud/src/oidc.ts): a person links their own identity to their own membership
-- while signed in with their passkey, and may unlink it. The provider's issuer and subject (its stable id for the
-- person), never a token. A link signs in to read only; settings and approving still take the passkey.
CREATE TABLE IF NOT EXISTS identity_links (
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
CREATE UNIQUE INDEX IF NOT EXISTS identity_links_one_per_person ON identity_links (tenant_id, user_id, provider);

-- One OpenID Connect start (ten minutes, good once): its state's hash, what it is for (link or sign-in), the company, the
-- person (for a link), the nonce, the PKCE verifier, and the hash of the browser's own secret (so a code is finished
-- only in the browser that started it).
CREATE TABLE IF NOT EXISTS oidc_states (
  state_sha256 TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('link', 'sign-in', 'invite')),
  tenant_id TEXT NOT NULL,
  user_id TEXT,
  enrolment_id TEXT,
  provider TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT,
  browser_sha256 TEXT NOT NULL,
  -- An invite only: the person confirmed that the new account replaces the one they had linked.
  replaces INTEGER NOT NULL DEFAULT 0,
  -- A keyed hash of the network it came from, for the limit per network.
  from_sha256 TEXT,
  expires_at INTEGER NOT NULL
);

-- Owner recovery takes two platform admins (20 Nov, review finding 2; cloud/src/recovery.ts;
-- cloud/migrations/0010_recovery_requests.sql adds it to an older database): one named admin key asks, a different one
-- approves, and only then is the recovery key issued. Admin key ids, an owner id and times; never a key or a secret.
CREATE TABLE IF NOT EXISTS recovery_requests (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, check_method TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT, recovery_key TEXT);

-- The storage quota per company for files uploaded through the API (cloud/src/storageQuota.ts; ASVS V12.1.3;
-- cloud/migrations/0008_storage_quota.sql adds it to an older database): bytes and files, counts only.
CREATE TABLE IF NOT EXISTS storage_use (tenant_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, files INTEGER NOT NULL, updated_at TEXT NOT NULL);

-- A person's active sessions, passkey and Google, Microsoft or Apple sign-ins (cloud/src/sessions.ts; ASVS V3.3.4;
-- cloud/migrations/0011_sessions.sql adds them to an older database): never a token.
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT NOT NULL, ip TEXT NOT NULL, ended_at TEXT);
CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (tenant_id, user_id, expires_at);

-- The security review of 30 November (cloud/migrations/0015_security_review.sql adds these to an older database).

-- When a new or changed alert target, signed webhook or chat hook starts to hear about payments (cloud/src/activation.ts):
-- id is alert.<target id>, chat.<slack|teams> or webhook.main. No row: live (rows written before this). active_from in
-- the future: it hears nothing yet, unless a second owner confirms it (confirmed_by, never the one who made the change).
CREATE TABLE IF NOT EXISTS target_activations (tenant_id TEXT NOT NULL, id TEXT NOT NULL, active_from TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, confirmed_by TEXT, confirmed_at TEXT, PRIMARY KEY (tenant_id, id));

-- Each time a company engine's audit checkpoints start afresh (cloud/src/engine/checkpoints.ts): the first use, an anchor
-- an owner set to n 0, or an anchor that was missing while checkpoints were stored. A critical security event; told_at
-- once every owner was told. Never a key or a checkpoint's signature.
CREATE TABLE IF NOT EXISTS engine_checkpoint_resets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL, stored INTEGER NOT NULL, key_id TEXT NOT NULL, told_at TEXT, PRIMARY KEY (tenant_id, id));

-- Each company engine's checkpoint public key (Ed25519, base64url), so a customer can check its checkpoints outside
-- Purser (GET /v1/audit/checkpoint-keys). Public by nature; one row per key the company's chain has used.
CREATE TABLE IF NOT EXISTS engine_checkpoint_keys (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, public_key TEXT NOT NULL, first_seen TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));

-- Where a company's engine (its Durable Object) lives (cloud/src/engine/client.ts): jurisdiction 'eu' (created with
-- ENGINE.jurisdiction("eu")) or 'global' (the object made before 30 Nov, without one). No row: 'global', so an existing
-- company keeps reading the object it has; a new company gets a row when it is made.
CREATE TABLE IF NOT EXISTS engine_placements (tenant_id TEXT PRIMARY KEY, jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('eu', 'global')), at TEXT NOT NULL);

-- Idempotency-Key on the engine's money routes, 30 November (cloud/migrations/0016_idempotency.sql adds it to an older
-- database; cloud/src/idempotency.ts): one row per company and key, for 24 hours, with the request's fingerprint and the
-- first answer (NULL while it runs).
CREATE TABLE IF NOT EXISTS idempotency_keys (tenant_id TEXT NOT NULL, key TEXT NOT NULL, route TEXT NOT NULL, fingerprint TEXT NOT NULL, status INTEGER, content_type TEXT, body TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key));
CREATE INDEX IF NOT EXISTS idempotency_keys_expiry ON idempotency_keys (expires_at);

-- The AP clerk's work on a held invoice (cloud/src/apWork.ts; cloud/migrations/0017_ap_clerk.sql adds it to an older
-- database): a note, a supplier call-back asked for, or a call-back recorded as made on a number already on file. Who
-- (the person's id) and when; never a phone number (a call-back says only "on file"), and never an approval.
CREATE TABLE IF NOT EXISTS invoice_work (tenant_id TEXT NOT NULL, id TEXT NOT NULL, invoice_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('note', 'callback_requested', 'callback_confirmed')), by_user TEXT NOT NULL, at TEXT NOT NULL, text TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS invoice_work_by_invoice ON invoice_work (tenant_id, invoice_id, at);

-- The company's evidence sink (cloud/src/evidenceSink.ts, 30 Nov): an S3-compatible bucket outside Purser's account
-- that receives every new audit checkpoint and every security event of the company, one signed JSON object each,
-- under a content-addressed key, never overwritten (If-None-Match: *). One per company (id 'main'). The bucket's
-- secret access key and the objects' signing secret are kept sealed in `credential` (cloud/src/sealedFields.ts); the
-- rest is where to write and how far the chain of objects has come (seq, head: the SHA-256 of the last object written).
CREATE TABLE IF NOT EXISTS evidence_sinks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, endpoint TEXT NOT NULL, bucket TEXT NOT NULL, region TEXT NOT NULL, prefix TEXT NOT NULL, access_key_id TEXT NOT NULL, credential TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, head TEXT, last_attempt_at TEXT, last_status INTEGER, last_key TEXT, consecutive_failures INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, id));

-- What waits to go to a company's evidence sink besides its security events: the audit checkpoints its engine signs
-- (cloud/src/engine/checkpoints.ts), written by the engine and sent by the Worker. One row per checkpoint, kept until sent.
CREATE TABLE IF NOT EXISTS evidence_outbox (tenant_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, data_json TEXT NOT NULL, PRIMARY KEY (tenant_id, kind, ref));

-- How far each outside copy has come, per company: webhook.events (security events sent to the signed webhook as
-- security.events), sink.events and sink.outbox (the evidence sink). `upto` is the rowid of the last row sent.
CREATE TABLE IF NOT EXISTS evidence_cursors (tenant_id TEXT NOT NULL, dest TEXT NOT NULL, upto INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, dest));

-- A company's own key (cloud/src/tenantKeys.ts, docs/security/byok.md; cloud/migrations/0019_tenant_keys.sql adds it to an
-- older database): the key in the company's AWS KMS or
-- Google Cloud KMS that wraps the data key of each secret Purser Cloud keeps for it (the v3 format, ./envelope.ts).
-- One per company (id 'main'); never key material, only which key (its ARN or resource name, and kref, an 8-character
-- id of it). mode: byok (an unwrapped data key may be kept for a minute) or hyok (never beyond the request).
-- enforced_at: from then on no value under Purser's own key opens for the company. There is no row to go back to
-- Purser's key: the setting refuses it.
CREATE TABLE IF NOT EXISTS tenant_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('byok', 'hyok')), provider TEXT NOT NULL CHECK (provider IN ('aws-kms', 'gcp-kms')), key_ref TEXT NOT NULL, kref TEXT NOT NULL, enabled_at TEXT NOT NULL, enabled_by TEXT NOT NULL, enforced_at TEXT, checked_at TEXT, unavailable_since TEXT, last_error TEXT, PRIMARY KEY (tenant_id, id));

-- The runner's sync, authenticated post-quantum (cloud/src/syncChannel.ts; cloud/migrations/0020_sync_channel.sql adds it; docs/security/post-quantum.md, "Our own
-- channels"). sync_channel_keys: a runner's hybrid public key (Ed25519 and ML-DSA-65, base64url, and the SHA-256 of
-- both) pinned to one sync API key, once. sync_channel_nonces: each proof's single-use nonce, until it would have expired
-- anyway. sync_channel_settings: required 1, every sync request needs a proof (every company made from 4 Dec 2026);
-- 0 or no row, a company made before, a key with a pinned runner key must still prove it.
CREATE TABLE IF NOT EXISTS sync_channel_keys (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, pub_sha256 TEXT NOT NULL, ed25519 TEXT NOT NULL, ml_dsa_65 TEXT NOT NULL, pinned_at TEXT NOT NULL, pinned_by TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));
CREATE TABLE IF NOT EXISTS sync_channel_nonces (tenant_id TEXT NOT NULL, pub_sha256 TEXT NOT NULL, nonce TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, pub_sha256, nonce));
CREATE INDEX IF NOT EXISTS sync_channel_nonces_by_expiry ON sync_channel_nonces (tenant_id, expires_at);
CREATE TABLE IF NOT EXISTS sync_channel_settings (tenant_id TEXT NOT NULL, id TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- A change an API key proposed (cloud/src/pendingChanges.ts; cloud/migrations/0021_access_hardening.sql adds it) (a key, a person, a passkey enrolment, an erasure, a runner's pinned sync key): it runs
-- only once a signed-in owner confirms it with a fresh passkey assertion. route: "METHOD pattern"; params_json: the
-- path's parameters; body: the JSON body as proposed (body_mac: HMAC-SHA256 under a Worker key over the change, checked
-- before it runs); confirm_challenge: the id of the one passkey challenge issued to confirm this change.
-- status: pending, confirmed, rejected; expires_at a day after proposed_at.
CREATE TABLE IF NOT EXISTS pending_changes (tenant_id TEXT NOT NULL, id TEXT NOT NULL, route TEXT NOT NULL, params_json TEXT NOT NULL, body TEXT NOT NULL, body_mac TEXT NOT NULL, confirm_challenge TEXT, proposed_by TEXT NOT NULL, proposed_by_user TEXT, proposed_at TEXT NOT NULL, expires_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected')), decided_by TEXT, decided_at TEXT, result_status INTEGER, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS pending_changes_by_status ON pending_changes (tenant_id, status, expires_at);

-- The networks a company's API keys may call from (one row, id 'main'): cidrs a JSON list of CIDR ranges, [] or no row
-- for none. When set, a key call from anywhere else, or without an address, is refused.
CREATE TABLE IF NOT EXISTS key_ip_allowlist (tenant_id TEXT NOT NULL, id TEXT NOT NULL, cidrs TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- The pilot sandbox (10 Dec 2026; cloud/migrations/0022_pilot_sandbox.sql, cloud/src/pilot.ts).
--
-- company_modes: one row per company (id 'main'), written only when the platform makes the company (POST
-- /v1/admin/tenants) or by the platform owner (POST /v1/admin/tenants/{id}/pilot); no company route changes it, so a
-- company can never leave the sandbox itself. sandbox 1: test IBANs only, no live account or key bound, test money only.
-- pilot 1: a pilot company (always a sandbox). invoice_quota: invoices a month taken in (NULL: no quota). The pilot's
-- test-money caps at the Airwallex sandbox, in cents (EUR, USD and GBP counted together, as the deployment's own caps):
-- the most one payment moves, the most a UTC day and a UTC month move, and the pilot's whole budget (its balance).
CREATE TABLE IF NOT EXISTS company_modes (tenant_id TEXT NOT NULL, id TEXT NOT NULL, sandbox INTEGER NOT NULL CHECK (sandbox IN (0, 1)), pilot INTEGER NOT NULL DEFAULT 0 CHECK (pilot IN (0, 1)), invoice_quota INTEGER, invoice_max_cents INTEGER, day_cents INTEGER, month_cents INTEGER, budget_cents INTEGER, set_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id), CHECK (pilot = 0 OR sandbox = 1));

-- What came in per company, per UTC month (YYYY-MM) and per way in (mail, upload, generated, manual, ai): counted when
-- an invoice is taken in, before it is filed, and given back when the inbox refuses it or it is the same file again.
CREATE TABLE IF NOT EXISTS intake_counts (tenant_id TEXT NOT NULL, month TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('mail', 'upload', 'generated', 'manual', 'ai')), n INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, month, channel));

-- Ask Purser for a signed-in company (10 Dec 2026, X-PLAN-113; cloud/src/ask/limits.ts askCompanyLive): the company's own
-- kill switch, one row (id 'main'): live 1 (or no row) answers, 0 refuses every question. Set only by an owner; each
-- change is a security event. Nothing of a question or an answer is kept here.
CREATE TABLE IF NOT EXISTS ask_settings (tenant_id TEXT NOT NULL, id TEXT NOT NULL, live INTEGER NOT NULL CHECK (live IN (0, 1)), updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- Each company's own data encryption keys (10 Dec 2026; cloud/migrations/0024_tenant_deks.sql, cloud/src/tenantDek.ts).
--
-- tenant_deks: one data encryption key per company and purpose ('oauth': its OAuth tokens; 'fields': its webhook
-- secret, alert targets, chat hooks and evidence sink credential; 'documents': the keys of its files, since 22 Dec
-- 2026, 0045_sealed_files.sql), 32 random bytes kept only wrapped (AES-256-GCM)
-- under a subkey of the Worker secret OAUTH_TOKEN_KEY, the key encryption key, bound to the company, the purpose, the
-- key's id and version. id: 8 random characters, named in each value sealed under it (v4.<id>.<iv>.<ciphertext>);
-- kek_id: which Worker secret wrapped it (an id derived from it, telling nothing of it). One active key per company
-- and purpose; a rotation retires it and makes the next version, and a retired key still opens what it sealed until
-- the daily job has sealed it all again, then it is deleted. Never exported, never restored; purged with the company.
CREATE TABLE IF NOT EXISTS tenant_deks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, purpose TEXT NOT NULL CHECK (purpose IN ('oauth', 'fields', 'documents')), version INTEGER NOT NULL CHECK (version >= 1), wrapped TEXT NOT NULL, kek_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('active', 'retired')), created_at TEXT NOT NULL, retired_at TEXT, lost_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE UNIQUE INDEX IF NOT EXISTS tenant_deks_one_active ON tenant_deks (tenant_id, purpose) WHERE state = 'active';

-- A pilot user's feedback (11 Dec 2026, X-591-074; POST /v1/feedback, read by the platform operator with GET
-- /v1/admin/feedback): the company, who sent it (the internal user or key id), the text (at most 2,000 characters) and
-- when. Restricted: free text a person wrote. Kept until the company is purged.
CREATE TABLE IF NOT EXISTS pilot_feedback (tenant_id TEXT NOT NULL, id TEXT NOT NULL, by_actor TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS pilot_feedback_by_day ON pilot_feedback (tenant_id, by_actor, at);
-- A legal hold on a company's records (11 Dec 2026, P15-017; POST and DELETE /v1/admin/tenants/{id}/legal-hold, a
-- platform admin only): while a row is here the retention purge passes the company by and no person's data is erased.
-- The reason names the order or request (never personal data); who set it and when. Released by deleting the row.
CREATE TABLE IF NOT EXISTS legal_holds (tenant_id TEXT PRIMARY KEY, reason TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL);
-- The pilot programme (12 Dec 2026, 0028_pilot_program.sql; cloud/src/pilotProgram.ts, cloud/src/pilotReads.ts): the drip of
-- 100 generated invoices over 30 days (its pace and progress), each one it released, and Claude's reads of a pilot
-- company's invoices against the pilot's allowance of 100 (reader 'parser': filed after it was used).
CREATE TABLE IF NOT EXISTS pilot_program (tenant_id TEXT NOT NULL, id TEXT NOT NULL, started_at TEXT, started_by TEXT, pace TEXT NOT NULL DEFAULT 'realtime' CHECK (pace IN ('realtime', '10x', 'now')), clock_ms INTEGER NOT NULL DEFAULT 0, clock_at TEXT, total INTEGER NOT NULL DEFAULT 100 CHECK (total BETWEEN 1 AND 100), released INTEGER NOT NULL DEFAULT 0 CHECK (released >= 0), stopped TEXT, manual_minutes INTEGER NOT NULL DEFAULT 12 CHECK (manual_minutes BETWEEN 1 AND 240), updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- The company's own say over Claude (17 Dec 2026, 0037_pilot_claude_choice.sql): 'off' keeps every invoice's text from
-- Anthropic; no row: on.
CREATE TABLE IF NOT EXISTS company_claude (tenant_id TEXT NOT NULL PRIMARY KEY, claude TEXT NOT NULL CHECK (claude IN ('on', 'off')), set_by TEXT NOT NULL, set_at TEXT NOT NULL);
-- The pilot's window (18 Dec 2026, 0038_pilot_window.sql): 30 days and 100 own invoices, then read only until extended.
CREATE TABLE IF NOT EXISTS pilot_window (tenant_id TEXT NOT NULL PRIMARY KEY, started_at TEXT NOT NULL, ends_at TEXT NOT NULL, invoice_limit INTEGER NOT NULL CHECK (invoice_limit >= 0), extended_at TEXT, extended_by TEXT);
-- The end of a pilot (21 Dec 2026, 0042_pilot_end.sql; cloud/src/pilotEnd.ts): its notices, its close, and the receipt
-- its owners check the deletion with. Nothing of the company's: the row stays after the purge.
CREATE TABLE IF NOT EXISTS pilot_end (tenant_id TEXT NOT NULL PRIMARY KEY, ends_at TEXT NOT NULL, told_ending_at TEXT, told_ended_at TEXT, ended_reached_at TEXT, ended_tries INTEGER NOT NULL DEFAULT 0, receipt TEXT NOT NULL UNIQUE, closed_at TEXT, delete_after TEXT, deleted_at TEXT);
-- The approval keys of a company that closed, still in its engine (21 Dec 2026, 0044_company_closing.sql;
-- cloud/src/closing.ts): written with the close itself, gone once the engine dropped them.
CREATE TABLE IF NOT EXISTS closing_keys (tenant_id TEXT NOT NULL PRIMARY KEY, since TEXT NOT NULL);
-- A passkey or a linked account that names no company is looked up across them (cloud/src/auth.ts, cloud/src/oidc.ts).
CREATE INDEX IF NOT EXISTS credentials_by_credential ON credentials (credential_id);
CREATE INDEX IF NOT EXISTS identity_links_by_account ON identity_links (provider, issuer, subject);
CREATE TABLE IF NOT EXISTS pilot_releases (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, released_at TEXT NOT NULL, scenario TEXT NOT NULL, fraud INTEGER NOT NULL CHECK (fraud IN (0, 1)), filed TEXT NOT NULL, invoice_id TEXT, status TEXT, payable INTEGER, findings TEXT NOT NULL DEFAULT '', doc TEXT, ms INTEGER, PRIMARY KEY (tenant_id, seq));
CREATE TABLE IF NOT EXISTS claude_reads (tenant_id TEXT NOT NULL, doc TEXT NOT NULL, reader TEXT NOT NULL CHECK (reader IN ('claude', 'parser')), reason TEXT, started_at TEXT NOT NULL, ms INTEGER, practice INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, doc));
CREATE INDEX IF NOT EXISTS claude_reads_by_reader ON claude_reads (tenant_id, reader);
-- The models of authenticator a company enrols approval keys from (one row, id 'main'; P08-006, cloud/src/passkeyAaguid.ts):
-- aaguids a JSON list of AAGUIDs, [] or no row for none. When set, a new approval passkey or security key whose stated
-- AAGUID is not on it is refused. The AAGUID is the authenticator's own claim (attestation none): it proves no model.
CREATE TABLE IF NOT EXISTS passkey_aaguid_policy (tenant_id TEXT NOT NULL, id TEXT NOT NULL, aaguids TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- A person's access (12 Dec 2026, 0030_people_access.sql; cloud/src/people.ts): deactivated (by whom, when) and their
-- last sign-in, one row per person. A deactivated person's sessions and keys stop and they cannot sign in.
CREATE TABLE IF NOT EXISTS people_access (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, deactivated_at TEXT, deactivated_by TEXT, last_sign_in_at TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id));

-- The pages a company's console menu shows (12 Dec 2026, 0031_console_pages.sql; cloud/src/consolePages.ts): non_ap
-- shows or hides Receivables, Agents and Tokenisation in the menu (their routes stay). No row: hidden for a pilot company.
CREATE TABLE IF NOT EXISTS console_pages (tenant_id TEXT NOT NULL, id TEXT NOT NULL, non_ap INTEGER NOT NULL CHECK (non_ap IN (0, 1)), updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- Post-quantum in Purser Cloud (12 Dec 2026; cloud/migrations/0033_cloud_pq.sql adds these to an older database).
-- tenant_pq_policy: a company whose data keys are all wrapped hybrid (X-Wing inside the KEK's wrap; cloud/src/tenantDek.ts);
-- from then on a classical-only wrapping is refused (no downgrade). security_checkpoints: signed checkpoints (Ed25519 +
-- ML-DSA-65) over the company's security events, each chained to the one before (cloud/src/securityCheckpoints.ts).
CREATE TABLE IF NOT EXISTS tenant_pq_policy (tenant_id TEXT NOT NULL, id TEXT NOT NULL, deks_hybrid_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS security_checkpoints (tenant_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), id TEXT NOT NULL, at TEXT NOT NULL, events INTEGER NOT NULL CHECK (events >= 0), head TEXT NOT NULL, statement TEXT NOT NULL, sig_ed25519 TEXT NOT NULL, sig_ml_dsa_65 TEXT NOT NULL, key_id TEXT NOT NULL, PRIMARY KEY (tenant_id, n));
-- The pilot made for a real company's records (12 Dec 2026, 0032_pilot_logic.sql; cloud/src/pilotFigures.ts): the
-- company's own supplier list (never a full IBAN; on it is not on file), what the company did with each invoice in its
-- own process (Shadow mode's comparison), and the invoices the sandbox tools generated (practice, apart from its own).
CREATE TABLE IF NOT EXISTS supplier_list (tenant_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, country TEXT NOT NULL, iban_last4 TEXT NOT NULL, iban_sha256 TEXT, imported_at TEXT NOT NULL, imported_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, name_key));
CREATE TABLE IF NOT EXISTS shadow_marks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('mark', 'csv')), invoice_id TEXT, invoice_no TEXT, did TEXT NOT NULL CHECK (did IN ('paid', 'would_pay', 'rejected')), amount_cents INTEGER, paid_on TEXT, by_user TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS shadow_marks_by_invoice ON shadow_marks (tenant_id, invoice_id);
CREATE TABLE IF NOT EXISTS sandbox_generated (tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, scenario TEXT NOT NULL, fraud INTEGER NOT NULL CHECK (fraud IN (0, 1)), doc TEXT, at TEXT NOT NULL, PRIMARY KEY (tenant_id, invoice_id));
-- Agent passports and Purser's spend counter for them (12 Dec 2026, 0034_agent_passports.sql; src/agentpass/).
CREATE TABLE IF NOT EXISTS agent_passports (tenant_id TEXT NOT NULL, passport_id TEXT NOT NULL, sha256 TEXT NOT NULL, agent_id TEXT NOT NULL, body_json TEXT NOT NULL, company_sig_json TEXT NOT NULL, cfo_sig_json TEXT NOT NULL, issued_at TEXT NOT NULL, issued_by TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, passport_id), UNIQUE (tenant_id, sha256));
CREATE TABLE IF NOT EXISTS agent_spend_nonces (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, nonce TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 1), at TEXT NOT NULL, request_sha256 TEXT, payee TEXT, currency TEXT, approved_by TEXT CHECK (approved_by IS NULL OR approved_by IN ('passport', 'cfo_passkey')), PRIMARY KEY (tenant_id, passport_sha256, nonce));
CREATE TABLE IF NOT EXISTS agent_spend_days (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, day TEXT NOT NULL, cents INTEGER NOT NULL, limit_cents INTEGER NOT NULL, CONSTRAINT within_day CHECK (cents >= 0 AND cents <= limit_cents), PRIMARY KEY (tenant_id, passport_sha256, day));
CREATE TABLE IF NOT EXISTS agent_spend_months (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, month TEXT NOT NULL, cents INTEGER NOT NULL, limit_cents INTEGER NOT NULL, CONSTRAINT within_month CHECK (cents >= 0 AND cents <= limit_cents), PRIMARY KEY (tenant_id, passport_sha256, month));
CREATE TABLE IF NOT EXISTS agent_spend_asks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, request_sha256 TEXT NOT NULL, request_json TEXT NOT NULL, payee TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 1), currency TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting', 'first_approved', 'approved', 'rejected')), asked_at TEXT NOT NULL, first_by TEXT, first_at TEXT, decided_at TEXT, decided_by TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, request_sha256));
-- Delegation and the status list of agent passports (20 Dec 2026, 0039_agent_delegations.sql; src/agentpass/delegation.ts, vc.ts).
CREATE TABLE IF NOT EXISTS agent_delegations (tenant_id TEXT NOT NULL, sha256 TEXT NOT NULL, root_sha256 TEXT NOT NULL, parent_sha256 TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 3), agent_id TEXT NOT NULL, body_json TEXT NOT NULL, sig_json TEXT NOT NULL, registered_at TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, sha256));
CREATE TABLE IF NOT EXISTS agent_status_entries (tenant_id TEXT NOT NULL, idx INTEGER NOT NULL CHECK (idx >= 0 AND idx < 131072), sha256 TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('passport', 'delegation')), assigned_at TEXT NOT NULL, PRIMARY KEY (tenant_id, idx), UNIQUE (tenant_id, sha256));
-- try_second_invites (0035_try_second_invites.sql): the hands-on demo's invite for a second approver in another browser
-- session, for one ask: the SHA-256 of its one-time token and of the CFO browser's mark (never either), its end, when
-- another session opened it (the SHA-256 of that session's secret) and when that session's own passkey signed the ask.
CREATE TABLE IF NOT EXISTS try_second_invites (tenant_id TEXT NOT NULL, id TEXT NOT NULL, ask_id TEXT NOT NULL, token_sha256 TEXT NOT NULL, mark_sha256 TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, opened_at TEXT, session_sha256 TEXT, used_at TEXT, credential_id TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, token_sha256));
-- try_ask_rules (0035_try_second_invites.sql): a hands-on test company's ask rule, switched by its visitor to "the CFO
-- alone approves asks", when and by whom; no other company has a row (their asks always need two people).
CREATE TABLE IF NOT EXISTS try_ask_rules (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'asks'), cfo_alone_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- Headless Purser (0036_headless.sql; cloud/src/headless/): asks, chat links, the ask-mail allow-list and its
-- quarantined notes, the CFO's delegations, auditors' links, the CFO app's push devices and the sandbox KYB.
CREATE TABLE IF NOT EXISTS headless_asks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('payment','supplier','limit_change','rule','pause_agent')), source TEXT NOT NULL CHECK (source IN ('mcp','api','email','slack','teams','talk','acp')), terms_json TEXT NOT NULL, terms_sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting','filed','rejected')), proposed_by TEXT NOT NULL, proposed_at TEXT NOT NULL, expires_at TEXT NOT NULL, filed_by TEXT, filed_at TEXT, engine_proposal_id TEXT, decided_by TEXT, decided_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS headless_asks_status ON headless_asks (tenant_id, status, proposed_at);
CREATE TABLE IF NOT EXISTS headless_channel_links (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('slack','teams')), external_id TEXT NOT NULL, linked_by TEXT NOT NULL, linked_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS headless_channel_links_external ON headless_channel_links (channel, external_id);
CREATE TABLE IF NOT EXISTS headless_email_senders (tenant_id TEXT NOT NULL, id TEXT NOT NULL, sender_sha256 TEXT NOT NULL, masked TEXT NOT NULL, added_by TEXT NOT NULL, added_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS headless_quarantine (tenant_id TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL, sender_sha256 TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS headless_delegations (tenant_id TEXT NOT NULL, id TEXT NOT NULL, deputy_user TEXT NOT NULL, max_cents INTEGER NOT NULL CHECK (max_cents > 0), currency TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, terms_json TEXT NOT NULL, terms_sha256 TEXT NOT NULL, cfo_user TEXT NOT NULL, credential_id TEXT NOT NULL, signed_at TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, terms_sha256));
CREATE TABLE IF NOT EXISTS headless_auditor_links (tenant_id TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS headless_push_subs (tenant_id TEXT NOT NULL, id TEXT NOT NULL, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS headless_kyb (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'kyb'), company_json TEXT NOT NULL, ubos_json TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- A2A tasks of a company's counterparties (21 Dec 2026, 0040_a2a_tasks.sql; cloud/src/a2aCounterparty.ts).
CREATE TABLE IF NOT EXISTS a2a_tasks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT NOT NULL, key_id TEXT NOT NULL, message_id TEXT NOT NULL, request_sha256 TEXT NOT NULL, skill TEXT NOT NULL CHECK (skill IN ('invoice_submit')), state TEXT NOT NULL CHECK (state IN ('filing', 'filed', 'failed')), invoice_id TEXT, invoice_no TEXT NOT NULL, doc_sha256 TEXT NOT NULL CHECK (length(doc_sha256) = 64), filed_kind TEXT, failure TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, counterparty, message_id));
-- The pilot in 5 minutes (21 Dec 2026, 0043_pilot_five.sql; cloud/src/try/pilotFive.ts): a signed-in visitor's sandbox company, its stand-ins, its one-cent change and its shared report.
CREATE TABLE IF NOT EXISTS pilot_five (tenant_id TEXT NOT NULL PRIMARY KEY, identity_sha256 TEXT NOT NULL, company TEXT NOT NULL, limit_cents INTEGER NOT NULL CHECK (limit_cents > 0), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, terms_version TEXT, terms_sha256 TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS pilot_five_one_per_account ON pilot_five (identity_sha256);
CREATE TABLE IF NOT EXISTS pilot_five_standins (tenant_id TEXT NOT NULL, original_id TEXT NOT NULL, standin_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, original_id));
CREATE TABLE IF NOT EXISTS pilot_five_events (tenant_id TEXT NOT NULL, proposal_id TEXT NOT NULL, kind TEXT NOT NULL, outcome TEXT NOT NULL, signed_sha256 TEXT, sent_sha256 TEXT, changed TEXT NOT NULL, pq INTEGER NOT NULL DEFAULT 0 CHECK (pq IN (0, 1)), at TEXT NOT NULL, PRIMARY KEY (tenant_id, proposal_id, kind));
CREATE TABLE IF NOT EXISTS pilot_five_reports (id TEXT NOT NULL PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, body_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pilot_five_reports_by_tenant ON pilot_five_reports (tenant_id);
-- A company's files encrypted at rest (22 Dec 2026, 0045_sealed_files.sql; cloud/src/sealedFiles.ts,
-- cloud/src/engine/fileKey.ts). sealed_files: one row per encrypted object of the document store, with the file's own key
-- wrapped under the company's 'documents' data key (or its own KMS key): without the row the object does not open; live 0
-- until the object is written. file_seal_state: since when a plain file is refused for the company, since when every file
-- key is under its own KMS key, and what the last check counted; job_lease: the daily job at work on it. engine_file_keys: the one key, wrapped the same way, of
-- the documents and texts its engine keeps. Never exported, never restored; purged first when the company is purged.
CREATE TABLE IF NOT EXISTS sealed_files (tenant_id TEXT NOT NULL, blob_key TEXT NOT NULL, fid TEXT NOT NULL, wrapped TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0), live INTEGER NOT NULL DEFAULT 0 CHECK (live IN (0, 1)), sealed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, blob_key, fid));
CREATE TABLE IF NOT EXISTS file_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), plain_refused_at TEXT, customer_key_at TEXT, plain_left INTEGER, unopenable INTEGER, checked_at TEXT, engine_encrypted INTEGER, engine_plain_left INTEGER, engine_unopenable INTEGER, engine_key_wrong INTEGER, engine_checked_at TEXT, job_lease TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS engine_file_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), wrapped TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- The signed pilot agreement of a company (22 Dec 2026, 0051_pilot_agreement.sql; cloud/src/pilotAgreement.ts): the
-- version of the text, the day, who signed. Without a row no invoice of the company's own is taken in.
CREATE TABLE IF NOT EXISTS pilot_agreement (tenant_id TEXT NOT NULL PRIMARY KEY, version TEXT NOT NULL, signed_on TEXT NOT NULL, signatory_name TEXT NOT NULL, signatory_role TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, keep_until TEXT NOT NULL);
-- The language and the SHA-256 of each text accepted with it (24 Dec 2026, 0085_agreement_texts.sql): of exactly the
-- record with this version and recorded_at, so one that replaces it without texts never shows these.
CREATE TABLE IF NOT EXISTS pilot_agreement_texts (tenant_id TEXT NOT NULL PRIMARY KEY, version TEXT NOT NULL, recorded_at TEXT NOT NULL, language TEXT NOT NULL, texts_json TEXT NOT NULL);
-- A recorded agreement that was withdrawn (24 Dec 2026): it stops new invoices of the company's own and deletes nothing.
CREATE TABLE IF NOT EXISTS pilot_agreement_withdrawals (tenant_id TEXT NOT NULL, recorded_at TEXT NOT NULL, version TEXT NOT NULL, withdrawn_at TEXT NOT NULL, withdrawn_by TEXT NOT NULL, PRIMARY KEY (tenant_id, recorded_at));
-- Whom Purser calls at the company when its data may have leaked (24 Dec 2026), recorded with the agreement.
CREATE TABLE IF NOT EXISTS pilot_leak_contacts (tenant_id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL);
-- Purser's own agreement with each subprocessor (24 Dec 2026): who, which document, its date, who read it. No company's data.
CREATE TABLE IF NOT EXISTS subprocessor_agreements (provider TEXT NOT NULL PRIMARY KEY, counterparty TEXT NOT NULL, document TEXT NOT NULL, agreed_on TEXT NOT NULL, read_by TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, withdrawn_at TEXT, withdrawn_by TEXT);
-- What a pilot company says invoices cost it today (23 Dec 2026, 0052_time_told.sql; cloud/src/savings.ts): how many it
-- gets and the hours they take, a week or a month. Its own answer, changed by asking again; no invoice is in it.
CREATE TABLE IF NOT EXISTS time_told (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), invoices INTEGER NOT NULL CHECK (invoices >= 1), invoices_per TEXT NOT NULL CHECK (invoices_per IN ('week', 'month')), hours REAL NOT NULL CHECK (hours > 0), hours_per TEXT NOT NULL CHECK (hours_per IN ('week', 'month')), told_by TEXT NOT NULL, told_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- What a company was shown about a data leak that touched it (24 Dec 2026, 0099_breach_desk.sql; cloud/src/breach/store.ts):
-- one row per version, numbers and words, no personal data.
CREATE TABLE IF NOT EXISTS breach_notices (tenant_id TEXT NOT NULL, case_id TEXT NOT NULL, version INTEGER NOT NULL CHECK (version >= 1), at TEXT NOT NULL, body_json TEXT NOT NULL, PRIMARY KEY (tenant_id, case_id, version));
-- What a person answered to a finding of the Finder (24 Dec 2026, 0089_finder_answers.sql; cloud/src/finder.ts): right, or
-- not this one, and the euros it stood for then. No supplier's name and no invoice text: what it was about is a hash.
CREATE TABLE IF NOT EXISTS finder_answers (tenant_id TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, answer TEXT NOT NULL CHECK (answer IN ('right', 'wrong', 'open')), currency TEXT NOT NULL, basis TEXT CHECK (basis IN ('once', 'year')), cents INTEGER, claims_json TEXT NOT NULL, by_user TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- headless_delegation_proofs: the CFO's passkey signature under a delegation and the public key it verifies with (24 Dec
-- 2026, 0059_delegation_proofs.sql; cloud/src/headless/delegation.ts), so an auditor checks it without asking Purser.
-- A delegation signed before has no row: its signature was checked when it was made, not kept. Public data only.
CREATE TABLE IF NOT EXISTS headless_delegation_proofs (tenant_id TEXT NOT NULL, id TEXT NOT NULL, x TEXT NOT NULL, y TEXT NOT NULL, authenticator_data TEXT NOT NULL, client_data_json TEXT NOT NULL, signature TEXT NOT NULL, signed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- The company's own ledger accounts, cost centres and VAT codes, each with the code of Purser's it stands for (22 Dec
-- 2026, 0053_book_codes.sql; cloud/src/bookCodes.ts).
CREATE TABLE IF NOT EXISTS book_codes (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('account', 'cost_centre', 'vat')), theirs TEXT NOT NULL, ours TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, kind, theirs, ours));
CREATE UNIQUE INDEX IF NOT EXISTS book_codes_ours ON book_codes (tenant_id, kind, ours) WHERE ours <> '';
-- A supplier's agent's own corrections (24 Dec 2026, 0073_a2a_corrections.sql; cloud/src/a2aCorrections.ts): which of its
-- tasks one replaces, with which, and its reason. While a row is not ended, the old invoice is not proposed or approved.
CREATE TABLE IF NOT EXISTS a2a_corrections (tenant_id TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT NOT NULL, old_task_id TEXT NOT NULL, old_invoice_id TEXT NOT NULL, new_task_id TEXT NOT NULL, reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 200), created_at TEXT NOT NULL, ended_at TEXT, ended_by TEXT, PRIMARY KEY (tenant_id, id));
CREATE UNIQUE INDEX IF NOT EXISTS a2a_corrections_one_open ON a2a_corrections (tenant_id, old_invoice_id) WHERE ended_at IS NULL;
-- The hosted engine's business events (24 Dec 2026, 0074_engine_events.sql; cloud/src/engine/events.ts): one row per event,
-- written before it is sent, so a repeated feed or two workers send it once. Ids, amounts and days; no name, no account.
CREATE TABLE IF NOT EXISTS engine_events (tenant_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('payment.paid', 'approval.needed', 'books.closed')), invoice_id TEXT, data_json TEXT NOT NULL, created_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3), tried_at TEXT NOT NULL DEFAULT '', sent_at TEXT, PRIMARY KEY (tenant_id, id));
-- The end of a pilot (24 Dec 2026, 0055_pilot_next.sql; cloud/src/pilotNext.ts). pilot_next: somebody of the company asked
-- to go on or to talk, or wrote in the Pilot desk around the end (kind desk): what they want, how and when to reach them (contact is sealed), one question; handled_at once the
-- platform's owner answered, reminded_at when they were last told that it waits. Gone the moment the company leaves (one
-- nobody answered before Purser closed the company: when its data is deleted). pilot_answers: the three questions at the end, once.
CREATE TABLE IF NOT EXISTS pilot_next (tenant_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('go_on', 'talk', 'desk')), want TEXT, reach TEXT NOT NULL CHECK (reach IN ('mail', 'phone')), contact TEXT NOT NULL, suits TEXT NOT NULL DEFAULT '', question TEXT NOT NULL DEFAULT '', by_user TEXT NOT NULL, at TEXT NOT NULL, handled_at TEXT, handled_by TEXT, reminded_at TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS pilot_answers (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), miss TEXT CHECK (miss IN ('very', 'bit', 'not')), missing TEXT NOT NULL DEFAULT '', quote_ok INTEGER NOT NULL DEFAULT 0 CHECK (quote_ok IN (0, 1)), by_user TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- The accounts' fingerprints as marks under each company's own key (24 Dec 2026, 0140_account_marks.sql;
-- cloud/src/accountMarks.ts): which key a company's marks here were made with, and how many plain ones the daily job has
-- left to move. Nothing is written without the Worker setting PURSER_SEAL_ACCOUNTS.
CREATE TABLE IF NOT EXISTS account_mark_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), kid TEXT NOT NULL, plain_left INTEGER, checked_at TEXT, PRIMARY KEY (tenant_id, id));
-- Since when a company's papers are all under its own KMS key (cloud/src/sealedFields.ts moveToCustomerKey): a readable one
-- found after that is refused, and never encrypted as if it were the company's.
CREATE TABLE IF NOT EXISTS paper_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), customer_key_at TEXT, PRIMARY KEY (tenant_id, id));
-- A signed payment that was taken back (0118_approvals_ended.sql).
CREATE TABLE IF NOT EXISTS approvals_ended (tenant_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, ended_at TEXT NOT NULL, PRIMARY KEY (tenant_id, terms_sha256));
-- A planned change of this cloud's own sealing keys (25 Dec 2026, 0110_sealing_key_changes.sql; cloud/src/sealingChange.ts):
-- the public ids of the two keys, when it began, how much it moved, and since when nothing here needs the old key.
CREATE TABLE IF NOT EXISTS sealing_key_changes (setting TEXT NOT NULL CHECK (setting IN ('OAUTH_TOKEN_KEY', 'PURSER_DEK_PQ_KEY')), to_id TEXT NOT NULL, from_id TEXT NOT NULL, began_at TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0 CHECK (moved >= 0), free_since TEXT, PRIMARY KEY (setting, to_id, from_id));
-- How often the keys that matter were used (25 Dec 2026, 0111_key_uses.sql; cloud/src/keyUse.ts): per company, key and hour
-- a count, for an approval key and for the key that opens the company's data keys. No person, amount or address.
CREATE TABLE IF NOT EXISTS key_uses (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('approval', 'policy', 'agreement', 'callback', 'card', 'action', 'sealing')), key_id TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), last_at TEXT NOT NULL, unusual TEXT, PRIMARY KEY (tenant_id, kind, key_id, hour));
-- Two choices an owner makes for the company on its Security settings page (25 Dec 2026, cloud/src/securityChoices.ts):
-- how soon a session nobody uses ends (idle_minutes; 0: as the role says, and never longer), and how many days an e-mail
-- stays that brought no invoice (mail_days). One row per company, id 'main'; every query carries tenant_id.
CREATE TABLE IF NOT EXISTS security_choices (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), idle_minutes INTEGER NOT NULL DEFAULT 0, mail_days INTEGER NOT NULL DEFAULT 30, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- Copies outside Purser Cloud when a person or a company is erased (25 Dec 2026; cloud/src/copiesElsewhere.ts): one row
-- per place that may hold one, with who asks for it, from which day, by when, and what came of it. No name or address:
-- `about` is 'company' or 'person:<id>', refs the numbers of messages still to delete at the message service (left) and
-- how many there were (n). receipt: the address the answer is read at. from_on null: it starts when the company's data
-- is deleted. Kept after the company is gone, as the proof, until a year after the last row was done.
CREATE TABLE IF NOT EXISTS copies_elsewhere (tenant_id TEXT NOT NULL, about TEXT NOT NULL, service TEXT NOT NULL, id TEXT NOT NULL UNIQUE, receipt TEXT NOT NULL, way TEXT NOT NULL CHECK (way IN ('purser', 'itself', 'owner', 'theirs', 'nothing')), made_at TEXT NOT NULL, from_on TEXT, due_on TEXT, refs TEXT NOT NULL DEFAULT '', reminded_at TEXT, done_at TEXT, done_by TEXT, outcome TEXT CHECK (outcome IN ('erased', 'none_found', 'kept_by_law', 'period_ended')), proof TEXT, PRIMARY KEY (tenant_id, about, service));
CREATE INDEX IF NOT EXISTS copies_elsewhere_by_receipt ON copies_elsewhere (receipt);
-- A CFO's sign-in passkeys that an owner removed (26 Dec 2026; cloud/src/cfoStop.ts): the public half only, kept so the
-- CFO can still say no when an owner first takes their passkey away and then their place. Such a passkey signs nothing
-- in: it only stops, on the page /cfo-stop, their own removal and an approval key someone else just got. The row goes
-- when the person is erased, when the company closes and with the company's purge.
-- The public key is part of the key: whoever makes a passkey chooses its id, so no other key takes the place of one here.
CREATE TABLE IF NOT EXISTS cfo_old_passkeys (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, user_id TEXT NOT NULL, x TEXT NOT NULL, y TEXT NOT NULL, created_at TEXT NOT NULL, removed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, credential_id, user_id, x, y));
-- The kinds of approval key the FIDO Alliance reports unsafe (26 Dec 2026, cloud/src/keyModels.ts): one row for every
-- company, id 'current'. When its list was last tried and how that went, and the last list that was read well: its number,
-- when the next is due, and the models it stops (JSON: model id, status, name). No company's data.
CREATE TABLE IF NOT EXISTS key_models (id TEXT PRIMARY KEY CHECK (id = 'current'), tried_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('running', 'read', 'failed')), code TEXT, failing_since TEXT, read_at TEXT, list_no INTEGER, next_update TEXT, models TEXT);
-- What was ended on a company's own runner (0150_runner_ended.sql; cloud/src/runnerEnded.ts).
CREATE TABLE IF NOT EXISTS runner_ended (tenant_id TEXT NOT NULL, ledger TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, ledger, n));
-- The next secret of a runner's key, as its SHA-256 (0151_key_renewals.sql; cloud/src/keyRenewal.ts).
CREATE TABLE IF NOT EXISTS key_renewals (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, secret_sha256 TEXT NOT NULL, offered_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));
-- What a browser refused on a page of Purser Cloud, counted (26 Dec 2026, cloud/src/browserReports.ts): the day, the rule of
-- the content security policy and how often. No page, no address, no person.
CREATE TABLE IF NOT EXISTS browser_reports (day TEXT NOT NULL, rule TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), PRIMARY KEY (day, rule));
-- An emergency act of a platform admin that started at once (26 Dec 2026, cloud/src/platformActs.ts): what, why and who, and
-- what somebody wrote within three days when they looked back on it. No company's data.
CREATE TABLE IF NOT EXISTS platform_look_backs (id TEXT PRIMARY KEY, what TEXT NOT NULL, reason TEXT NOT NULL, by_admin TEXT NOT NULL, at TEXT NOT NULL, due_at TEXT NOT NULL, done_at TEXT, done_by TEXT, note TEXT);
-- Which browser a payment was signed on, as a mark that says nothing by itself (cloud/src/sameBrowser.ts): two people's
-- signatures from one browser are told to the owners. Kept 30 days.
CREATE TABLE IF NOT EXISTS approval_browsers (tenant_id TEXT NOT NULL, proposal_id TEXT NOT NULL, user_id TEXT NOT NULL, mark TEXT NOT NULL, at TEXT NOT NULL, same_as TEXT, PRIMARY KEY (tenant_id, proposal_id, user_id));
-- Where each person signs in, as coarse as a browser's name and a country, 90 days; and where a live session was signed in
-- (cloud/src/newPlace.ts).
CREATE TABLE IF NOT EXISTS sign_in_places (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, first_session TEXT NOT NULL, strange INTEGER NOT NULL CHECK (strange IN (0, 1)), PRIMARY KEY (tenant_id, user_id, browser, country));
CREATE TABLE IF NOT EXISTS session_places (session_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, at TEXT NOT NULL);
-- How many people, invites and keys one company may make in a day, raised for some days by the platform (26 Dec 2026,
-- cloud/src/companyQuota.ts). Without a row the usual numbers hold.
CREATE TABLE IF NOT EXISTS company_quotas (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), times INTEGER NOT NULL CHECK (times BETWEEN 2 AND 10), until TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- API keys bound to a program's own key pair (26 Dec 2026, RFC 9449; cloud/src/dpop.ts): the public key's thumbprint, and the
-- hashed ids of proofs used in the last minutes, so none is used twice.
CREATE TABLE IF NOT EXISTS api_key_bindings (tenant_id TEXT NOT NULL, key_id TEXT PRIMARY KEY, jkt TEXT NOT NULL, bound_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dpop_proofs (id TEXT PRIMARY KEY, until TEXT NOT NULL);
-- What the platform's owner answered under a pilot's note (28 Dec 2026, 0158_note_answers.sql; cloud/src/noteAnswers.ts): the
-- company, the note (pilot_feedback.id), which answer it is (three at most), the words, which admin, when, and what became
-- of the mail that said so. Restricted: free text to a person. Deleted with that person's notes, and with the company.
CREATE TABLE IF NOT EXISTS note_answers (tenant_id TEXT NOT NULL, note_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n BETWEEN 1 AND 3), text TEXT NOT NULL, by_admin TEXT NOT NULL, at TEXT NOT NULL, mail TEXT CHECK (mail IN ('sent', 'no_address', 'no_access', 'no_provider', 'not_sent')), PRIMARY KEY (tenant_id, note_id, n));
-- That an owner of a sandbox company ticked that Purser and Claude may read the invoices it uploads (29 Dec 2026,
-- 0159_own_read_consents.sql; cloud/src/ownReadConsent.ts): one row for each company and person, with the version, the language
-- and the committed SHA-256 of the words, when, and when and by whom it was withdrawn. No word of any invoice.
CREATE TABLE IF NOT EXISTS own_read_consents (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, text_version TEXT NOT NULL, language TEXT NOT NULL CHECK (language IN ('en', 'nl')), text_sha256 TEXT NOT NULL CHECK (length(text_sha256) = 64), given_at TEXT NOT NULL, withdrawn_at TEXT, withdrawn_by TEXT, PRIMARY KEY (tenant_id, user_id));
-- A connection ended in Purser that its provider has not confirmed yet (30 Dec 2026, 0160_oauth_revocations.sql;
-- cloud/src/connectEnd.ts): the token that asks for the end, sealed for this one use, until the provider confirms or
-- keep_until; then token_sealed is gone and given_up_at says when. account_ref: the account there (Xero's organisation), as
-- in the connection. One row per company and provider.
CREATE TABLE IF NOT EXISTS oauth_revocations (tenant_id TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('airwallex', 'moneybird', 'xero', 'quickbooks', 'exact')), account_ref TEXT, token_sealed TEXT, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, keep_until INTEGER NOT NULL, since TEXT NOT NULL, given_up_at TEXT, PRIMARY KEY (tenant_id, provider), CHECK ((token_sealed IS NULL) = (given_up_at IS NOT NULL)));
-- The files a person made for the company's bookkeeping package (30 Dec 2026, 0162_book_exports.sql; cloud/src/bookFiles.ts):
-- who, when, for which package, what was in it by id, and the file's SHA-256. The file itself is not kept.
CREATE TABLE IF NOT EXISTS book_exports (tenant_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), at TEXT NOT NULL, by_user TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('xero', 'quickbooks', 'exact', 'lines', 'ubl')), what TEXT NOT NULL CHECK (what IN ('bills', 'journals', 'all')), scope TEXT NOT NULL CHECK (scope IN ('new', 'period')), from_day TEXT, to_day TEXT, bills INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0, entries INTEGER NOT NULL DEFAULT 0, sha256 TEXT NOT NULL CHECK (length(sha256) = 64), items_json TEXT NOT NULL, left_json TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (tenant_id, n));
-- What the company's bookkeeping package calls a journal and a supplier, asked once (30 Dec 2026, 0163_book_export_codes.sql;
-- cloud/src/bookFiles.ts). A supplier's name can be a person's.
CREATE TABLE IF NOT EXISTS book_export_codes (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('journal', 'supplier')), key TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, kind, key));
-- That a person asked a supplier for a better invoice (31 Dec 2026, 0165_supplier_questions.sql; cloud/src/questions.ts): for
-- which findings, who, when and when to ask again; no text of a mail. Purser sends nothing.
CREATE TABLE IF NOT EXISTS supplier_questions (tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n IN (1, 2)), codes TEXT NOT NULL, lang TEXT NOT NULL CHECK (lang IN ('nl', 'en')), asked_by TEXT NOT NULL, asked_at TEXT NOT NULL, ask_again_on TEXT NOT NULL, closed_at TEXT, closed_by TEXT, closed_why TEXT CHECK (closed_why IN ('released', 'not_paid', 'paid', 'by_person')), answer_invoice_id TEXT, not_same TEXT, no_other_at TEXT, no_other_by TEXT, PRIMARY KEY (tenant_id, invoice_id, n), CHECK ((closed_at IS NULL) = (closed_why IS NULL)));
-- The company's payment day, set by an owner, and what the company was told, so that no message goes out twice (31 Dec 2026,
-- 0166_payday.sql; cloud/src/payday.ts). Neither files, approves or pays anything.
CREATE TABLE IF NOT EXISTS payday_settings (tenant_id TEXT PRIMARY KEY, weekday INTEGER CHECK (weekday BETWEEN 1 AND 5), hour INTEGER NOT NULL CHECK (hour BETWEEN 7 AND 18), brief INTEGER NOT NULL CHECK (brief IN (0, 1)), set_by TEXT NOT NULL, set_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS told_messages (tenant_id TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, key));
-- "Ask for the key": a colleague in a call is asked whether it is really them, and answers with their own passkey and the two digits that
-- stand in the call (1 Jan 2027, 0171_key_checks.sql; cloud/src/askKey.ts). It approves, signs and pays nothing.
CREATE TABLE IF NOT EXISTS key_checks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, answer_id TEXT NOT NULL UNIQUE, stage_id TEXT NOT NULL UNIQUE, asked_by TEXT NOT NULL, asked_of TEXT NOT NULL, code TEXT NOT NULL, amount TEXT, currency TEXT, asked_at TEXT NOT NULL, ends_at TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'here', 'not_me', 'none')), ended_at TEXT, why TEXT CHECK (why IN ('time', 'digits', 'back')), key_made TEXT, warned TEXT, seen_at TEXT, told TEXT NOT NULL DEFAULT '', statement TEXT, credential_id TEXT, signature TEXT, PRIMARY KEY (tenant_id, id), CHECK ((state = 'open') = (ended_at IS NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS key_checks_open ON key_checks (tenant_id, asked_of) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS key_checks_ends ON key_checks (tenant_id, state, ends_at);
