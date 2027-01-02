-- Invoices that are paid by themselves, by a rule the CFO signed (1 Jan 2027; cloud/src/selfPayRun.ts, docs/security/
-- payment-controls.md "5. Paid by itself"): one row for each invoice that came in while the rule was on, written before the
-- engine is asked, so that none is tried twice and the page can say why it waits. `outcome` started: the engine was asked
-- and no answer came. `day`: the business day whose number and sum it counts in. No name, no account, no word of the invoice.
CREATE TABLE IF NOT EXISTS self_pay_runs (tenant_id TEXT NOT NULL, invoice_id TEXT NOT NULL, doc_sha256 TEXT NOT NULL, at TEXT NOT NULL, day TEXT NOT NULL, cents INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('started', 'paid', 'sent', 'waits')), why TEXT, proposal_id TEXT, PRIMARY KEY (tenant_id, invoice_id));
-- What that rule stands on in the company's engine, as one hash (empty: off), so that an engine put back from a backup
-- never brings back a rule that was taken back or made stricter since (cloud/src/engine/selfPayKept.ts).
CREATE TABLE IF NOT EXISTS self_pay_kept (tenant_id TEXT PRIMARY KEY, mark TEXT NOT NULL, at TEXT NOT NULL);
