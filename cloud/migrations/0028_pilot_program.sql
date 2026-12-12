-- The pilot programme (12 Dec 2026; cloud/src/pilotProgram.ts, cloud/src/pilotReads.ts): a pilot company sees Purser
-- work end to end on 100 invoices. The same tables are in 0001_init.sql for a new database. Every row carries the
-- company's id, and every query names it.
--
-- pilot_program: one row per company (id 'main'). started_at: when a person of the company started it (NULL: not yet,
-- the row only holds the manual baseline). pace: realtime (30 days), 10x (3 days) or now (the rest at once). The drip's
-- clock is virtual: clock_ms of pilot time had passed at clock_at, and it runs at the pace's speed since; a change of
-- pace moves clock_ms and clock_at and never goes back in time. released: how many of the schedule's `total` invoices
-- went into the inbox (claimed one at a time, compare-and-set). stopped: why the drip waits or stopped, in a word
-- (claude_allowance, invoice_quota, engine_off, failed) or NULL. manual_minutes: the editable assumption the time saved
-- is reckoned against (minutes a person takes per invoice by hand), shown as an assumption, never as measured.
CREATE TABLE IF NOT EXISTS pilot_program (tenant_id TEXT NOT NULL, id TEXT NOT NULL, started_at TEXT, started_by TEXT, pace TEXT NOT NULL DEFAULT 'realtime' CHECK (pace IN ('realtime', '10x', 'now')), clock_ms INTEGER NOT NULL DEFAULT 0, clock_at TEXT, total INTEGER NOT NULL DEFAULT 100 CHECK (total BETWEEN 1 AND 100), released INTEGER NOT NULL DEFAULT 0 CHECK (released >= 0), stopped TEXT, manual_minutes INTEGER NOT NULL DEFAULT 12 CHECK (manual_minutes BETWEEN 1 AND 240), updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));

-- Each invoice the drip released: its place in the schedule, when, what the engine filed (its id and status, whether it
-- may be paid, the checks' finding codes), the scenario the generator made (fraud 1: one of its fraud cases), the
-- document's hash (16 hex) and how long Purser took to file it, read and checked (ms, the cloud's own clock).
CREATE TABLE IF NOT EXISTS pilot_releases (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, released_at TEXT NOT NULL, scenario TEXT NOT NULL, fraud INTEGER NOT NULL CHECK (fraud IN (0, 1)), filed TEXT NOT NULL, invoice_id TEXT, status TEXT, payable INTEGER, findings TEXT NOT NULL DEFAULT '', doc TEXT, ms INTEGER, PRIMARY KEY (tenant_id, seq));

-- Claude's reads of a pilot company's invoices, one row per document (its hash, 16 hex, as the engine names the read):
-- reader 'claude' counts against the pilot's allowance of 100; reader 'parser' is a document filed after the allowance
-- was used, read by Purser's parser and checks only, with the reason. started_at and ms: when the read began and how long
-- the read and checks took (the cloud's own clock; NULL until it ends, and for the parser). Generated invoices and the
-- company's own (upload, mail, AI submit) alike: every invoice Claude reads counts.
CREATE TABLE IF NOT EXISTS claude_reads (tenant_id TEXT NOT NULL, doc TEXT NOT NULL, reader TEXT NOT NULL CHECK (reader IN ('claude', 'parser')), reason TEXT, started_at TEXT NOT NULL, ms INTEGER, PRIMARY KEY (tenant_id, doc));
CREATE INDEX IF NOT EXISTS claude_reads_by_reader ON claude_reads (tenant_id, reader);
