-- The signed pilot agreement of a company (22 Dec 2026, 0051_pilot_agreement.sql; cloud/src/pilotAgreement.ts): the
-- version of the text, the day, who signed. Without a row no invoice of the company's own is taken in.
CREATE TABLE IF NOT EXISTS pilot_agreement (tenant_id TEXT NOT NULL PRIMARY KEY, version TEXT NOT NULL, signed_on TEXT NOT NULL, signatory_name TEXT NOT NULL, signatory_role TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, keep_until TEXT NOT NULL);
