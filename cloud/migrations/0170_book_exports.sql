-- The files a person made for the company's bookkeeping package (30 Dec 2026; cloud/src/bookFiles.ts, docs/connections.md): who,
-- when, for which package, what was in it by id, and the SHA-256 of the file as it was downloaded. The file itself is not kept:
-- it is made again from the ledger and must have the same hash. What is in one file is not put in the next one by itself.
CREATE TABLE IF NOT EXISTS book_exports (
  tenant_id TEXT NOT NULL,
  n INTEGER NOT NULL CHECK (n >= 1),
  at TEXT NOT NULL,
  by_user TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('xero', 'quickbooks', 'exact', 'lines', 'ubl')),
  what TEXT NOT NULL CHECK (what IN ('bills', 'journals', 'all')),
  scope TEXT NOT NULL CHECK (scope IN ('new', 'period')),
  from_day TEXT,
  to_day TEXT,
  bills INTEGER NOT NULL DEFAULT 0,
  credits INTEGER NOT NULL DEFAULT 0,
  entries INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  items_json TEXT NOT NULL,
  left_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (tenant_id, n)
);
