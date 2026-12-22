-- Files made for a company's own bank, kept outside its engine (22 Dec 2026, cloud/src/engine/filedPayouts.ts): one row
-- per request id, written before the file is made, so an engine restored from an earlier copy never files or pays that
-- bill again. Ids, a hash and times only: no account number, no amount. Also made by the code itself.
CREATE TABLE IF NOT EXISTS filed_payouts (tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, bill_id TEXT NOT NULL, filed_at TEXT NOT NULL, made_at TEXT, PRIMARY KEY (tenant_id, request_id));
