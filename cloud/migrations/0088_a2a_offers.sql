-- Early-payment offers by a supplier's agent (24 Dec 2026; cloud/src/a2a/offers.ts). The same table is in 0001_init.sql for
-- a new database. Every row carries the company's id, and every query names it.
--
-- a2a_offers: "2% off if paid by Friday", on one of the supplier's own invoices, as a card for a person of the company. It
-- changes no invoice and no amount: what it would save is worked out by the engine when a person looks. Accepted by a signed-in person, it becomes a new invoice for the lower amount
-- (replacement_id) and a new proposal (proposal_id), which the CFO signs as any other. One open offer an invoice.
CREATE TABLE IF NOT EXISTS a2a_offers (tenant_id TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT NOT NULL, key_id TEXT NOT NULL, message_id TEXT NOT NULL, request_sha256 TEXT NOT NULL, task_id TEXT NOT NULL, invoice_id TEXT NOT NULL, invoice_no TEXT NOT NULL, currency TEXT NOT NULL, original_cents INTEGER NOT NULL CHECK (original_cents > 0), percent_bps INTEGER NOT NULL CHECK (percent_bps > 0), agreed_cents INTEGER CHECK (agreed_cents > 0 AND agreed_cents < original_cents), pay_by TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('open', 'accepting', 'accepted', 'declined', 'replaced')), made_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, replacement_id TEXT, replacement_no TEXT, proposal_id TEXT, attempt TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, counterparty, message_id));
CREATE UNIQUE INDEX IF NOT EXISTS a2a_offers_one_open ON a2a_offers (tenant_id, invoice_id) WHERE state IN ('open', 'accepting');
