-- Ask Purser for a signed-in company (10 Dec 2026). The same table is in 0001_init.sql for a new database.
-- Ask Purser for a signed-in company (10 Dec 2026, X-PLAN-113; cloud/src/ask/limits.ts askCompanyLive): the company's own
-- kill switch, one row (id 'main'): live 1 (or no row) answers, 0 refuses every question. Set only by an owner; each
-- change is a security event. Nothing of a question or an answer is kept here.
CREATE TABLE IF NOT EXISTS ask_settings (tenant_id TEXT NOT NULL, id TEXT NOT NULL, live INTEGER NOT NULL CHECK (live IN (0, 1)), updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
