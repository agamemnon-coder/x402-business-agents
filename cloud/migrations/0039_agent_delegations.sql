-- Delegation with attenuation and the status list of agent passports (20 Dec 2026; src/agentpass/delegation.ts, vc.ts,
-- cloud/src/agentPassRoutes.ts, docs/security/agent-passport.md). The same tables are in 0001_init.sql for a new
-- database. Every row carries the company's id, and every query names it.
--
-- agent_delegations: a sub-passport an agent cut from its passport for a sub-agent, registered with the company once its
-- whole chain verified (the parent agent's signature, every field no wider than its parent's): its SHA-256, the CFO's
-- passport at the top, its parent, its depth (1 to 3), the sub-agent's id, the body and the parent agent's signature
-- (JSON; public keys and signatures only), when it was registered; revoked_at once an owner or the CFO revoked it (then
-- every link below it is refused too). A spend under a chain is reserved only while every link is here and unrevoked.
CREATE TABLE IF NOT EXISTS agent_delegations (tenant_id TEXT NOT NULL, sha256 TEXT NOT NULL, root_sha256 TEXT NOT NULL, parent_sha256 TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 3), agent_id TEXT NOT NULL, body_json TEXT NOT NULL, sig_json TEXT NOT NULL, registered_at TEXT NOT NULL, revoked_at TEXT, revoked_by TEXT, PRIMARY KEY (tenant_id, sha256));
-- agent_status_entries: a passport's or sub-passport's index in the company's Bitstring Status List, given once (when its
-- credential is first asked for, or the sub-passport registered) and never moved: idx is unique per company.
CREATE TABLE IF NOT EXISTS agent_status_entries (tenant_id TEXT NOT NULL, idx INTEGER NOT NULL CHECK (idx >= 0 AND idx < 131072), sha256 TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('passport', 'delegation')), assigned_at TEXT NOT NULL, PRIMARY KEY (tenant_id, idx), UNIQUE (tenant_id, sha256));
