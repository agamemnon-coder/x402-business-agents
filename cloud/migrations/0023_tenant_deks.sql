-- Each company's own data encryption keys (P04-003, ASVS V6.4.2; cloud/src/tenantDek.ts, docs/security/key-management.md).
-- The same table is in 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- tenant_deks: one data encryption key per company and purpose ('oauth': its OAuth tokens; 'fields': its webhook
-- secret, alert targets, chat hooks and evidence sink credential), 32 random bytes kept only wrapped (AES-256-GCM)
-- under a subkey of the Worker secret OAUTH_TOKEN_KEY, the key encryption key, bound to the company, the purpose, the
-- key's id and version. id: 8 random characters, named in each value sealed under it (v4.<id>.<iv>.<ciphertext>);
-- kek_id: which Worker secret wrapped it (an id derived from it, telling nothing of it). One active key per company
-- and purpose; a rotation retires it and makes the next version, and a retired key still opens what it sealed until
-- the daily job has sealed it all again, then it is deleted. Never exported, never restored; purged with the company.
CREATE TABLE IF NOT EXISTS tenant_deks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, purpose TEXT NOT NULL CHECK (purpose IN ('oauth', 'fields')), version INTEGER NOT NULL CHECK (version >= 1), wrapped TEXT NOT NULL, kek_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('active', 'retired')), created_at TEXT NOT NULL, retired_at TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, purpose, version));
CREATE UNIQUE INDEX IF NOT EXISTS tenant_deks_one_active ON tenant_deks (tenant_id, purpose) WHERE state = 'active';
