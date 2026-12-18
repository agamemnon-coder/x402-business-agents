-- The pilot's window (18 Dec 2026; cloud/src/pilotWindow.ts): a pilot company runs 30 days and 100 of its own invoices
-- (the practice invoices are not counted); then it stays readable and nothing new is taken in, released or paid until
-- the platform owner extends it (POST /v1/admin/tenants/{id}/pilot/window). extended_by: "platform:<admin key id>".
-- The same table is in 0001_init.sql for a new database.
CREATE TABLE IF NOT EXISTS pilot_window (tenant_id TEXT NOT NULL PRIMARY KEY, started_at TEXT NOT NULL, ends_at TEXT NOT NULL, invoice_limit INTEGER NOT NULL CHECK (invoice_limit >= 0), extended_at TEXT, extended_by TEXT);
