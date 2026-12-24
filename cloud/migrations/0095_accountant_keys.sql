-- The public keys of the accountants a company seals exports for (24 Dec 2026, 0095_accountant_keys.sql;
-- cloud/src/accountantKeys.ts): the key, its fingerprint, who added it and who checked it by phone. Never a secret key: that
-- stays with the accountant. A changed key is a new row and a new check; a removed one stays as "removed".
CREATE TABLE IF NOT EXISTS accountant_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, public_key TEXT NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'removed')), added_by TEXT NOT NULL, added_at TEXT NOT NULL, checked_by TEXT, checked_at TEXT, removed_at TEXT, PRIMARY KEY (tenant_id, id));
