-- The AP clerk (30 November; docs/security/roles.md): a role that uploads supplier invoices and works the held ones,
-- and never approves, signs, pays or changes policy, payees or alert targets. For a database made before it:
-- 1. users takes the role 'clerk'. SQLite cannot change a CHECK in place, so the table is copied once into one with
--    the wider CHECK (the same columns, rows and keys; nothing references users), then renamed back.
-- 2. invoice_work: the clerk's work on a held invoice, the table cloud/migrations/0001_init.sql also creates.

PRAGMA defer_foreign_keys = true;
DROP TABLE IF EXISTS users_with_clerk;
CREATE TABLE users_with_clerk (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'cfo', 'accountant', 'viewer', 'clerk')),
  language TEXT CHECK (language IN ('nl', 'en')),
  created_at TEXT NOT NULL,
  erased_at TEXT,
  session_gen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO users_with_clerk (tenant_id, id, display_name, email, role, language, created_at, erased_at, session_gen)
  SELECT tenant_id, id, display_name, email, role, language, created_at, erased_at, session_gen FROM users;
DROP TABLE users;
ALTER TABLE users_with_clerk RENAME TO users;
PRAGMA defer_foreign_keys = false;

-- The AP clerk's work on a held invoice (cloud/src/apWork.ts): a note, a supplier call-back asked for, or a call-back
-- recorded as made on a number already on file. Who (the person's id) and when; never a phone number (a call-back
-- says only "on file"), and never an approval: the invoice is still paid only on the CFO's passkey.
CREATE TABLE IF NOT EXISTS invoice_work (tenant_id TEXT NOT NULL, id TEXT NOT NULL, invoice_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('note', 'callback_requested', 'callback_confirmed')), by_user TEXT NOT NULL, at TEXT NOT NULL, text TEXT, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS invoice_work_by_invoice ON invoice_work (tenant_id, invoice_id, at);
