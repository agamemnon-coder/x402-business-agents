-- The end of a pilot, and which Claude reads were for practice invoices (21 Dec 2026; cloud/src/pilotEnd.ts and
-- cloud/src/pilotReads.ts). For a database made before it (0001_init.sql has the same for a new one).
-- 1. pilot_end: per pilot company, the window's end its notices are about, when its owners were told (five days before
--    and at the end), the receipt its owners check the deletion with, when it was closed and when everything was gone.
--    No name, address or figure of the company: the row stays after the purge, as the proof of it.
-- 2. claude_reads.practice: 1 for an invoice Purser generated, so practice never uses up the reads kept for the
--    company's own. The rows there already are marked from what the pilot released and generated.
CREATE TABLE IF NOT EXISTS pilot_end (tenant_id TEXT NOT NULL PRIMARY KEY, ends_at TEXT NOT NULL, told_ending_at TEXT, told_ended_at TEXT, receipt TEXT NOT NULL UNIQUE, closed_at TEXT, delete_after TEXT, deleted_at TEXT);
ALTER TABLE claude_reads ADD COLUMN practice INTEGER NOT NULL DEFAULT 0;
UPDATE claude_reads SET practice = 1 WHERE EXISTS (SELECT 1 FROM pilot_releases r WHERE r.tenant_id = claude_reads.tenant_id AND r.doc = claude_reads.doc)
  OR EXISTS (SELECT 1 FROM sandbox_generated g WHERE g.tenant_id = claude_reads.tenant_id AND g.doc = claude_reads.doc);
