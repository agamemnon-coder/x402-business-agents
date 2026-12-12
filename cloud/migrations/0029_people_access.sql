-- A person's access (12 Dec 2026; cloud/src/people.ts, docs/pilot/admin-guide.md "People"): an owner deactivates a
-- person (their sessions and keys stop at once and they cannot sign in until an owner reactivates them), and the
-- access review reads each person's last sign-in. One row per person; every row carries the company's id and every
-- query names it. The same table is in 0001_init.sql for a new database. Nothing references it.
CREATE TABLE IF NOT EXISTS people_access (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, deactivated_at TEXT, deactivated_by TEXT, last_sign_in_at TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id));
