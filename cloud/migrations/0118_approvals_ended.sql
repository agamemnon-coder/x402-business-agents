-- A signed payment that was taken back, kept outside the company's engine (25 Dec 2026, cloud/src/engine/approvalsKept.ts):
-- the SHA-256 of its terms and when, so an engine restored to an earlier point does not run it again. No name, no amount.
-- Also made by the code itself.
CREATE TABLE IF NOT EXISTS approvals_ended (tenant_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, ended_at TEXT NOT NULL, PRIMARY KEY (tenant_id, terms_sha256));
