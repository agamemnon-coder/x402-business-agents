-- The end of a pilot, and which Claude reads were for practice invoices (21 Dec 2026; cloud/src/pilotEnd.ts and
-- cloud/src/pilotReads.ts). For a database made before it (0001_init.sql has the same for a new one).
-- 1. pilot_end: per pilot company, the window's end its notices are about, when its owners were told (five days before
--    and at the end), when that last notice reached someone and how often it was tried, the receipt its owners check the
--    deletion with, when it was closed and when everything was gone.
--    No name, address or figure of the company: the row stays after the purge, as the proof of it.
-- 2. claude_reads.practice: 1 for an invoice Purser generated, so practice never uses up the reads kept for the
--    company's own. The rows there already are marked from what the pilot released and generated. A new database has the
--    column from 0001_init.sql, and SQLite has no "add it if it is not there": the table is copied into the wider one.
CREATE TABLE IF NOT EXISTS pilot_end (tenant_id TEXT NOT NULL PRIMARY KEY, ends_at TEXT NOT NULL, told_ending_at TEXT, told_ended_at TEXT, ended_reached_at TEXT, ended_tries INTEGER NOT NULL DEFAULT 0, receipt TEXT NOT NULL UNIQUE, closed_at TEXT, delete_after TEXT, deleted_at TEXT);
DROP TABLE IF EXISTS claude_reads_next;
CREATE TABLE claude_reads_next (tenant_id TEXT NOT NULL, doc TEXT NOT NULL, reader TEXT NOT NULL CHECK (reader IN ('claude', 'parser')), reason TEXT, started_at TEXT NOT NULL, ms INTEGER, practice INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, doc));
INSERT INTO claude_reads_next (tenant_id, doc, reader, reason, started_at, ms, practice)
  SELECT c.tenant_id, c.doc, c.reader, c.reason, c.started_at, c.ms,
    (EXISTS (SELECT 1 FROM pilot_releases r WHERE r.tenant_id = c.tenant_id AND r.doc = c.doc) OR EXISTS (SELECT 1 FROM sandbox_generated g WHERE g.tenant_id = c.tenant_id AND g.doc = c.doc))
  FROM claude_reads c;
DROP TABLE claude_reads;
ALTER TABLE claude_reads_next RENAME TO claude_reads;
CREATE INDEX IF NOT EXISTS claude_reads_by_reader ON claude_reads (tenant_id, reader);
