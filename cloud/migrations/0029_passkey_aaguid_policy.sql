-- A company's AAGUID allowlist for its approval keys (12 Dec 2026, P08-006; cloud/src/passkeyAaguid.ts, GET and POST
-- /v1/security/passkey-aaguids, a signed-in owner with a fresh passkey assertion): off until set. Set, a new approval
-- passkey or security key whose registration states an AAGUID not on the list is refused before the engine sees it.
-- The AAGUID is the authenticator's own claim (attestation none): it keeps honest devices of the wrong kind out and
-- proves nothing against a forged one. One row per company, id 'main'; every query carries tenant_id.
CREATE TABLE IF NOT EXISTS passkey_aaguid_policy (tenant_id TEXT NOT NULL, id TEXT NOT NULL, aaguids TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
