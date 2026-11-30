-- The security review of 30 November: the tables cloud/migrations/0001_init.sql also creates, for a database made before
-- it. Additive only: three new tables, no column changed.

-- When a new or changed alert target, signed webhook or chat hook starts to hear about payments (cloud/src/activation.ts):
-- id is alert.<target id>, chat.<slack|teams> or webhook.main. No row: live (rows written before this). active_from in
-- the future: it hears nothing yet, unless a second owner confirms it (confirmed_by, never the one who made the change).
CREATE TABLE IF NOT EXISTS target_activations (tenant_id TEXT NOT NULL, id TEXT NOT NULL, active_from TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, confirmed_by TEXT, confirmed_at TEXT, PRIMARY KEY (tenant_id, id));

-- Each time a company engine's audit checkpoints start afresh (cloud/src/engine/checkpoints.ts): the first use, an anchor
-- an owner set to n 0, or an anchor that was missing while checkpoints were stored. A critical security event; told_at
-- once every owner was told. Never a key or a checkpoint's signature.
CREATE TABLE IF NOT EXISTS engine_checkpoint_resets (tenant_id TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL, stored INTEGER NOT NULL, key_id TEXT NOT NULL, told_at TEXT, PRIMARY KEY (tenant_id, id));

-- Each company engine's checkpoint public key (Ed25519, base64url), so a customer can check its checkpoints outside
-- Purser (GET /v1/audit/checkpoint-keys). Public by nature; one row per key the company's chain has used.
CREATE TABLE IF NOT EXISTS engine_checkpoint_keys (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, public_key TEXT NOT NULL, first_seen TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id));

-- Where a company's engine (its Durable Object) lives (cloud/src/engine/client.ts): jurisdiction 'eu' (created with
-- ENGINE.jurisdiction("eu")) or 'global' (the object made before 30 Nov, without one). No row: 'global', so an existing
-- company keeps reading the object it has; a new company gets a row when it is made.
CREATE TABLE IF NOT EXISTS engine_placements (tenant_id TEXT PRIMARY KEY, jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('eu', 'global')), at TEXT NOT NULL);
