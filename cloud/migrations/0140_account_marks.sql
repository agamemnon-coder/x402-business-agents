-- The accounts' fingerprints as marks under each company's own key (24 Dec 2026, 0140_account_marks.sql;
-- cloud/src/accountMarks.ts): which key a company's marks here were made with, and how many plain ones the daily job has
-- left to move. Nothing is written without the Worker setting PURSER_SEAL_ACCOUNTS.
CREATE TABLE IF NOT EXISTS account_mark_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), kid TEXT NOT NULL, plain_left INTEGER, checked_at TEXT, PRIMARY KEY (tenant_id, id));
-- Since when a company's papers (cloud/src/sealedContentColumns.ts) are all under its own KMS key: one that stands readable
-- or under Purser's key after that was put there behind Purser's back, and stays refused (cloud/src/sealedFields.ts).
CREATE TABLE IF NOT EXISTS paper_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), customer_key_at TEXT, PRIMARY KEY (tenant_id, id));
