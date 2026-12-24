-- Invoices by the day they came in (24 Dec 2026; docs/portal-speed.md): the register of approvals, the Home page and the
-- agents' figures read a company's invoices in this order, and had to read and sort all of them for it. Tenant first, as
-- every index. Nothing depends on it but the time a page takes.
CREATE INDEX IF NOT EXISTS invoices_by_received ON invoices (tenant_id, received_at);
