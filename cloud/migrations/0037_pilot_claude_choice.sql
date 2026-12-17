-- The company's own say over Claude (17 Dec 2026; cloud/src/pilotReads.ts, cloud/src/pilotProgram.ts): a signed-in owner
-- or CFO of a pilot company may turn Claude's reading off. Off: no invoice text of the company goes to Anthropic; the
-- parser and Purser's checks read every invoice, and each one is marked as read by the parser with the reason. No row:
-- on (a pilot is made with Claude on wherever the deployment has it). set_by: the person's user id. The same table is in
-- 0001_init.sql for a new database.
CREATE TABLE IF NOT EXISTS company_claude (tenant_id TEXT NOT NULL PRIMARY KEY, claude TEXT NOT NULL CHECK (claude IN ('on', 'off')), set_by TEXT NOT NULL, set_at TEXT NOT NULL);
