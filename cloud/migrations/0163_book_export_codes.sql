-- What a bookkeeping package calls a journal and a supplier (30 Dec 2026; cloud/src/bookFiles.ts, docs/connections.md): Exact
-- Online's import refuses a purchase without the code of its journal and of its supplier. Asked once, filled in every file after.
-- `key` is purchase or memorial for a journal, and the supplier's name in lower case for a supplier; `name` is that name as written.
CREATE TABLE IF NOT EXISTS book_export_codes (
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('journal', 'supplier')),
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, kind, key)
);
