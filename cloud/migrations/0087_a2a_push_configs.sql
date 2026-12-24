-- Push notifications for a supplier's agent (24 Dec 2026; cloud/src/a2a/push.ts, A2A 1.0 4.3). The same table is in
-- 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- a2a_push_configs: one address a supplier's agent asked to be nudged at when one of its own tasks changes, kept only
-- after that address answered a challenge. id is Purser's own; given_id is the name its agent knows it by, and version the
-- A2A version it was asked in, so the nudge is in it too. secret: the signing secret and the supplier's own token, sealed together
-- (cloud/src/sealedFields.ts). told_state: the state it was last nudged about. failures: tries in a row that failed, with
-- next_at the earliest next one; off_reason says why it is off.
CREATE TABLE IF NOT EXISTS a2a_push_configs (tenant_id TEXT NOT NULL, id TEXT NOT NULL, given_id TEXT NOT NULL, version TEXT NOT NULL CHECK (version IN ('0.3', '1.0')), counterparty TEXT NOT NULL, key_id TEXT NOT NULL, task_id TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('live', 'off')), told_state TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0), next_at TEXT NOT NULL, created_at TEXT NOT NULL, last_attempt_at TEXT, last_status INTEGER, off_reason TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS a2a_push_configs_due ON a2a_push_configs (state, next_at);
-- a2a_push_hosts: the hosts an owner of the company allows such an address at (cloud/src/a2a/pushHosts.ts); no other is called.
CREATE TABLE IF NOT EXISTS a2a_push_hosts (tenant_id TEXT NOT NULL, host TEXT NOT NULL, added_by TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (tenant_id, host));
