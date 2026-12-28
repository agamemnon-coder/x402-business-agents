-- The fingerprint of each company's payout key, kept outside its engine (24 Dec 2026, cloud/src/engine/companyKeyKept.ts).
-- The request ids of a company's payments are derived from a key in its engine (company_key). An engine that comes back
-- with another key derives other ids, and neither the bank nor filed_payouts would recognise a bill already paid: it pays
-- nothing until a person has compared. A SHA-256 of 32 random bytes and a time: never the key. Also made by the code itself.
CREATE TABLE IF NOT EXISTS engine_key_prints (tenant_id TEXT PRIMARY KEY, print TEXT NOT NULL, kept_at TEXT NOT NULL);
