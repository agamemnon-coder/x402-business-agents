-- A2A for a company's counterparties (21 Dec 2026; cloud/src/a2aCounterparty.ts, docs/integrations/a2a.md). The same
-- table is in 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- a2a_tasks: one A2A task a supplier's agent started with this company over POST /v1/a2a (message/send, skill
-- invoice_submit): the supplier it is bound to (its key's supplier ref, so a new key for the same supplier sees its
-- earlier tasks and no other supplier's), the key that sent it, the message's own id and the SHA-256 of what it asked
-- (unique per supplier: the same messageId again answers the same task and files nothing; another message under it is
-- refused), its state (filing before the engine is called, then filed or failed), the invoice it filed and how. No
-- invoice text is kept here: the invoice is the company's own record, read from the engine on every answer.
CREATE TABLE IF NOT EXISTS a2a_tasks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT NOT NULL, key_id TEXT NOT NULL, message_id TEXT NOT NULL, request_sha256 TEXT NOT NULL, skill TEXT NOT NULL CHECK (skill IN ('invoice_submit')), state TEXT NOT NULL CHECK (state IN ('filing', 'filed', 'failed')), invoice_id TEXT, filed_kind TEXT, failure TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, counterparty, message_id));
