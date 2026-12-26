-- How many people, invites and keys one company may make in a day, raised for some days by the platform (26 Dec 2026,
-- cloud/src/companyQuota.ts). Without a row the usual numbers hold.
CREATE TABLE IF NOT EXISTS company_quotas (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), times INTEGER NOT NULL CHECK (times BETWEEN 2 AND 10), until TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
-- API keys bound to a program's own key pair (26 Dec 2026, RFC 9449; cloud/src/dpop.ts): the public key's thumbprint, and the
-- hashed ids of proofs used in the last minutes, so none is used twice.
CREATE TABLE IF NOT EXISTS api_key_bindings (tenant_id TEXT NOT NULL, key_id TEXT PRIMARY KEY, jkt TEXT NOT NULL, bound_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dpop_proofs (id TEXT PRIMARY KEY, until TEXT NOT NULL);
