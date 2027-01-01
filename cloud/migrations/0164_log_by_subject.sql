-- What the log says of one invoice or one payment request, and the payouts of one invoice, found without reading a company's whole
-- log (31 Dec 2026; cloud/src/billState.ts, cloud/src/stands.ts). Whether a payment may be out is asked for every open invoice, by
-- the dashboard, the lists, a supplier's statement and an AI client. Only two indexes: no row changes, and older code works with them.
CREATE INDEX IF NOT EXISTS audit_rows_by_subject ON audit_rows (tenant_id, subject, event);
CREATE INDEX IF NOT EXISTS payments_by_invoice ON payments (tenant_id, invoice_id);
