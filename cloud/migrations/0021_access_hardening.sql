-- Access hardening (5 Dec 2026; docs/controls.md A4f, A8; cloud/src/stepUp.ts, cloud/src/pendingChanges.ts,
-- cloud/src/keyNetwork.ts). The same tables are in 0001_init.sql for a new database.
--
-- "Ask again before sensitive changes" is on by default: every company that had it off (the old default, or an
-- owner's choice under it) has it on again. An owner may switch it off once more, with a fresh passkey assertion (stored
-- as -1); the code reads the old 0 as on whether this ran or not.
UPDATE security_settings SET step_up = 1, updated_at = '2026-12-05T00:00:00.000Z', updated_by = 'purser:migration-0021' WHERE step_up = 0;

-- A change an API key proposed (a key, a person, a passkey enrolment, an erasure, a runner's pinned sync key): it runs
-- only once a signed-in owner confirms it with a fresh passkey assertion. route: "METHOD pattern"; params_json: the
-- path's parameters; body: the JSON body as proposed (body_mac: HMAC-SHA256 under a Worker key over the change, checked
-- before it runs); confirm_challenge: the id of the one passkey challenge issued to confirm this change.
-- status: pending, confirmed, rejected; expires_at a day after proposed_at.
CREATE TABLE IF NOT EXISTS pending_changes (tenant_id TEXT NOT NULL, id TEXT NOT NULL, route TEXT NOT NULL, params_json TEXT NOT NULL, body TEXT NOT NULL, body_mac TEXT NOT NULL, confirm_challenge TEXT, proposed_by TEXT NOT NULL, proposed_by_user TEXT, proposed_at TEXT NOT NULL, expires_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected')), decided_by TEXT, decided_at TEXT, result_status INTEGER, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS pending_changes_by_status ON pending_changes (tenant_id, status, expires_at);

-- The networks a company's API keys may call from (one row, id 'main'): cidrs a JSON list of CIDR ranges, [] or no row
-- for none. When set, a key call from anywhere else, or without an address, is refused.
CREATE TABLE IF NOT EXISTS key_ip_allowlist (tenant_id TEXT NOT NULL, id TEXT NOT NULL, cidrs TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
