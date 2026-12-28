-- headless_delegation_proofs: the CFO's passkey signature under a delegation and the public key it verifies with (24 Dec
-- 2026, 0059_delegation_proofs.sql; cloud/src/headless/delegation.ts), so an auditor checks it without asking Purser.
-- A delegation signed before has no row: its signature was checked when it was made, not kept. Public data only.
CREATE TABLE IF NOT EXISTS headless_delegation_proofs (tenant_id TEXT NOT NULL, id TEXT NOT NULL, x TEXT NOT NULL, y TEXT NOT NULL, authenticator_data TEXT NOT NULL, client_data_json TEXT NOT NULL, signature TEXT NOT NULL, signed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
