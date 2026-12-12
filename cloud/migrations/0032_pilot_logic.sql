-- The pilot made for a real company's records (12 Dec 2026; numbered 0032 after next-8's 0029 to 0031; cloud/src/pilotFigures.ts, cloud/src/valueRoutes.ts): the
-- company's own supplier list, what the company says it did with each invoice in its current process, and which
-- invoices the sandbox tools generated (so "your invoices" and "practice invoices" are counted apart). The same tables
-- are in 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- supplier_list: the suppliers a signed-in person brought at the start of the pilot (POST /v1/suppliers/import, a CSV of
-- name, IBAN or its last four, country). Never the full IBAN: its last four and, when the full IBAN was given, the
-- SHA-256 of the account as Purser hashes it everywhere (src/payouts/routes.ts accountKey, src/agents/invoice.ts
-- ibanSha). A supplier on this list is NOT on file and is never paid for being on it: a new supplier still waits for a
-- person's verification and the CFO's passkey over a payee_add (src/ap/vendors.ts). The list only lets the pages say
-- that an invoice's supplier is one the company named, and whether its account matches what the company gave.
CREATE TABLE IF NOT EXISTS supplier_list (tenant_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, country TEXT NOT NULL, iban_last4 TEXT NOT NULL, iban_sha256 TEXT, imported_at TEXT NOT NULL, imported_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, name_key));

-- shadow_marks: what the company did with an invoice in its own process, as a signed-in person says (did: paid, would_pay,
-- rejected; source 'mark', one per invoice, POST /v1/shadow/marks) or as its payments export shows (source 'csv': invoice
-- number, amount in integer cents, the day it was paid; POST /v1/shadow/import). Shadow mode compares Purser with these,
-- never with Purser's own hold. It pays, approves and releases nothing.
CREATE TABLE IF NOT EXISTS shadow_marks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('mark', 'csv')), invoice_id TEXT, invoice_no TEXT, did TEXT NOT NULL CHECK (did IN ('paid', 'would_pay', 'rejected')), amount_cents INTEGER, paid_on TEXT, by_user TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS shadow_marks_by_invoice ON shadow_marks (tenant_id, invoice_id);

-- sandbox_generated: an invoice the sandbox tools generated (POST /v1/sandbox/generate): its id, scenario, whether it is
-- one of the generator's fraud cases, and its document's hash (16 hex). With pilot_releases, these are the practice
-- invoices; every other invoice is the company's own.
CREATE TABLE IF NOT EXISTS sandbox_generated (tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, scenario TEXT NOT NULL, fraud INTEGER NOT NULL CHECK (fraud IN (0, 1)), doc TEXT, at TEXT NOT NULL, PRIMARY KEY (tenant_id, invoice_id));
