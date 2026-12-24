-- Events for the company's signed webhook (24 Dec 2026; cloud/src/webhookOutbox.ts): each one is written before it is
-- sent, and one its receiver did not take is sent again by the five-minute job, with the same id, until it is given up.
-- hook_ref says which webhook it was for, so an old event never goes to a new address. body is emptied once it is done.
CREATE TABLE IF NOT EXISTS webhook_outbox (tenant_id TEXT NOT NULL, id TEXT NOT NULL, hook_ref TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting', 'delivered', 'given_up', 'stopped')), attempts INTEGER NOT NULL, created_at TEXT NOT NULL, next_at TEXT, last_attempt_at TEXT, last_status INTEGER, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS webhook_outbox_due ON webhook_outbox (status, next_at);
