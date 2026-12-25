-- How often the keys that matter were used (25 Dec 2026, cloud/src/keyUse.ts): per company, key and hour a count, for an
-- approval key (its public credential id) and for the key that opens the company's data keys (its public id). unusual:
-- why a notice went out for that hour. No person, no amount, no address, never a key. Also made by the code itself.
CREATE TABLE IF NOT EXISTS key_uses (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('approval', 'sealing')), key_id TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), last_at TEXT NOT NULL, unusual TEXT, PRIMARY KEY (tenant_id, kind, key_id, hour));
