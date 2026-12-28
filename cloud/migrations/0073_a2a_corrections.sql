-- A supplier's agent's own corrections (24 Dec 2026, 0073_a2a_corrections.sql; cloud/src/a2aCorrections.ts): which of its
-- tasks one replaces, with which, and its reason. While a row is not ended, the old invoice is not proposed or approved.
CREATE TABLE IF NOT EXISTS a2a_corrections (tenant_id TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT NOT NULL, old_task_id TEXT NOT NULL, old_invoice_id TEXT NOT NULL, new_task_id TEXT NOT NULL, reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 200), created_at TEXT NOT NULL, ended_at TEXT, ended_by TEXT, PRIMARY KEY (tenant_id, id));
CREATE UNIQUE INDEX IF NOT EXISTS a2a_corrections_one_open ON a2a_corrections (tenant_id, old_invoice_id) WHERE ended_at IS NULL;
