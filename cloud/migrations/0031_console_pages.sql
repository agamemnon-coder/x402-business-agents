-- The pages a company's console menu shows (12 Dec 2026; cloud/src/consolePages.ts, docs/pilot/admin-guide.md
-- "Menu"): non_ap 1 shows the pages outside accounts payable (Receivables, Agents, Tokenisation), 0 hides them from
-- the menu; their routes stay. No row: hidden for a pilot company, shown for every other. One row per company (id
-- 'main'), set by an owner; every query names the company's id. The same table is in 0001_init.sql for a new database.
CREATE TABLE IF NOT EXISTS console_pages (tenant_id TEXT NOT NULL, id TEXT NOT NULL, non_ap INTEGER NOT NULL CHECK (non_ap IN (0, 1)), updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
