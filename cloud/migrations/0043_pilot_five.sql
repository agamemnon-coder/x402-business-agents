-- The pilot in 5 minutes (21 Dec 2026; cloud/src/try/pilotFive.ts): a signed-in visitor's own sandbox company on the
-- hands-on deployment (purser-try), its invoices read and checked, its report shareable. Each is a try company
-- (try_companies, t_try_<16 hex>) and is swept with it after 7 days, or erased at once when the visitor deletes it.
-- pilot_five: whose it is as a keyed hash of the account's fixed id at its sign-in provider (HMAC; never the e-mail), one
-- trial per account at a time (a unique index), the
-- limit the visitor chose once at the start (cents, EUR), the company name as typed, and the terms the visitor ticked
-- (their version and the SHA-256 of the set, while the site's terms are live). Every query names the company.
-- pilot_five_standins: a sandbox stand-in (a supplier on file, a test IBAN) re-filed with one of the visitor's own
-- invoices' terms. pilot_five_events: the one-cent change the visitor tried on a signed stand-in, and its outcome, and
-- whether the request carried the post-quantum key's signature beside the passkey's (pq).
-- pilot_five_reports: a report's snapshot for its share link (no PDF content, no IBAN, no supplier name, no e-mail),
-- deleted with the company (its 7 days, or on delete). The same tables are in 0001_init.sql for a new database.
CREATE TABLE IF NOT EXISTS pilot_five (tenant_id TEXT NOT NULL PRIMARY KEY, identity_sha256 TEXT NOT NULL, company TEXT NOT NULL, limit_cents INTEGER NOT NULL CHECK (limit_cents > 0), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, terms_version TEXT, terms_sha256 TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS pilot_five_one_per_account ON pilot_five (identity_sha256);
CREATE TABLE IF NOT EXISTS pilot_five_standins (tenant_id TEXT NOT NULL, original_id TEXT NOT NULL, standin_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, original_id));
CREATE TABLE IF NOT EXISTS pilot_five_events (tenant_id TEXT NOT NULL, proposal_id TEXT NOT NULL, kind TEXT NOT NULL, outcome TEXT NOT NULL, signed_sha256 TEXT, sent_sha256 TEXT, changed TEXT NOT NULL, pq INTEGER NOT NULL DEFAULT 0 CHECK (pq IN (0, 1)), at TEXT NOT NULL, PRIMARY KEY (tenant_id, proposal_id, kind));
CREATE TABLE IF NOT EXISTS pilot_five_reports (id TEXT NOT NULL PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, body_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pilot_five_reports_by_tenant ON pilot_five_reports (tenant_id);
