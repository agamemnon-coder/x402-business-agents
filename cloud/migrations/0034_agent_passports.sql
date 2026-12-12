-- Agent passports (12 Dec 2026; src/agentpass/passport.ts, cloud/src/agentPass.ts, docs/security/agent-passport.md): the
-- CFO's spending authority, carried by one agent, and Purser's one spend counter for it. The same tables are in
-- 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- agent_passports: a passport the company signed with its composite key and the CFO signed with the passkey (body,
-- both signatures, as JSON), its SHA-256, the agent it is for, who issued it and when; revoked_at once the company
-- revoked it (a revoked passport is refused everywhere; never un-revoked: a new passport is issued instead).
CREATE TABLE IF NOT EXISTS agent_passports (tenant_id TEXT NOT NULL, passport_id TEXT NOT NULL, sha256 TEXT NOT NULL, agent_id TEXT NOT NULL, body_json TEXT NOT NULL, company_sig_json TEXT NOT NULL, cfo_sig_json TEXT NOT NULL, issued_at TEXT NOT NULL, issued_by TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, passport_id), UNIQUE (tenant_id, sha256));
-- agent_spend_nonces: each spend request reserved, once (its nonce under the passport): a second reservation of the same
-- nonce fails the whole reservation (replayed). Kept at least twice the request window; amounts in integer cents. With
-- the request's SHA-256, payee, currency and who allowed it (the passport, or the CFO's passkey over an ask): what the
-- paying company's receipt for the spend says (GET /v1/agents/receipts).
CREATE TABLE IF NOT EXISTS agent_spend_nonces (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, nonce TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 1), at TEXT NOT NULL, request_sha256 TEXT, payee TEXT, currency TEXT, approved_by TEXT CHECK (approved_by IS NULL OR approved_by IN ('passport', 'cfo_passkey')), PRIMARY KEY (tenant_id, passport_sha256, nonce));
-- agent_spend_days, agent_spend_months: what a passport spent in one UTC day and month (Purser's clock), against its
-- limit. The CHECK is the limit: a reservation that would take a total over it fails, and with it the nonce and the
-- other total in the same transaction (one atomic step across every receiver and concurrent request).
CREATE TABLE IF NOT EXISTS agent_spend_days (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, day TEXT NOT NULL, cents INTEGER NOT NULL, limit_cents INTEGER NOT NULL, CONSTRAINT within_day CHECK (cents >= 0 AND cents <= limit_cents), PRIMARY KEY (tenant_id, passport_sha256, day));
CREATE TABLE IF NOT EXISTS agent_spend_months (tenant_id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, month TEXT NOT NULL, cents INTEGER NOT NULL, limit_cents INTEGER NOT NULL, CONSTRAINT within_month CHECK (cents >= 0 AND cents <= limit_cents), PRIMARY KEY (tenant_id, passport_sha256, month));
-- agent_spend_asks: a spend over its passport, kept for the CFO (one per request, by its SHA-256): the request as the
-- agent signed it, its payee, amount (integer cents) and currency, why it is over, and the CFO's decision. Approved, the
-- CFO's passkey signed SHA-256("purser/approve/v1" || request_sha256) over exactly this request (invariant 1); at or
-- above the company's four-eyes limit a second, different person (an owner or another CFO) signs it too (first_by, first_at).
CREATE TABLE IF NOT EXISTS agent_spend_asks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, passport_sha256 TEXT NOT NULL, request_sha256 TEXT NOT NULL, request_json TEXT NOT NULL, payee TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 1), currency TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('waiting', 'first_approved', 'approved', 'rejected')), asked_at TEXT NOT NULL, first_by TEXT, first_at TEXT, decided_at TEXT, decided_by TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, request_sha256));
