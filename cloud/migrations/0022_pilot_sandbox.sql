-- The pilot sandbox (10 Dec 2026; docs/pilot/sandbox.md, cloud/src/pilot.ts). The same tables are in 0001_init.sql for a
-- new database. Every row carries the company's id, and every query names it.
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
