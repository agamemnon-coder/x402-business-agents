-- The company's own ledger accounts, cost centres and VAT codes, each with the code of Purser's it stands for (22 Dec
-- 2026; cloud/src/bookCodes.ts, docs/book-codes.md). `ours` is '' for a code of theirs no code of Purser's points to; one
-- code of theirs may stand for several of ours, and one of ours for one of theirs at most (the index).
CREATE TABLE IF NOT EXISTS book_codes (
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('account', 'cost_centre', 'vat')),
  theirs TEXT NOT NULL,
  ours TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kind, theirs, ours)
);
CREATE UNIQUE INDEX IF NOT EXISTS book_codes_ours ON book_codes (tenant_id, kind, ours) WHERE ours <> '';
