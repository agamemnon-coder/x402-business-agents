-- A company's files encrypted at rest (22 Dec 2026; cloud/src/sealedFiles.ts, cloud/src/engine/fileKey.ts,
-- docs/security/key-management.md). The same tables are in 0001_init.sql for a new database. Apply before the Worker
-- that uses it is deployed.
--
-- 1. tenant_deks takes a third purpose, 'documents'. SQLite cannot change a CHECK in place: the table is built again
--    beside itself, every row copied (ids, versions and wrappings unchanged: nothing is sealed again), and renamed.
--    lost_at: when it was replaced because its sealing key was declared lost; such a data key is never deleted by the
--    daily job (an engine keeps what it wrapped where no query sees it), only with the company. A version is not unique any
--    more: it is part of what a wrapping is bound to, so two data keys made on both sides of a Time Travel restore must
--    both keep theirs (cloud/scripts/d1TimeTravel.ts). One active data key per purpose stays the rule (the index below).
CREATE TABLE IF NOT EXISTS tenant_deks_0045 (tenant_id TEXT NOT NULL, id TEXT NOT NULL, purpose TEXT NOT NULL CHECK (purpose IN ('oauth', 'fields', 'documents')), version INTEGER NOT NULL CHECK (version >= 1), wrapped TEXT NOT NULL, kek_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('active', 'retired')), created_at TEXT NOT NULL, retired_at TEXT, lost_at TEXT, PRIMARY KEY (tenant_id, id));
INSERT INTO tenant_deks_0045 (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) SELECT tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at FROM tenant_deks;
DROP TABLE tenant_deks;
ALTER TABLE tenant_deks_0045 RENAME TO tenant_deks;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_deks_one_active ON tenant_deks (tenant_id, purpose) WHERE state = 'active';
-- 2. The encrypted files, what is known of each company's, and its engine's file key.
-- sealed_files: one row per encrypted object of the document store, with the file's own key
-- wrapped under the company's 'documents' data key (or its own KMS key): without the row the object does not open; live 0
-- until the object is written. file_seal_state: since when a plain file is refused for the company, since when every file
-- key is under its own KMS key, and what the last check counted; job_lease: the daily job at work on it. engine_file_keys: the one key, wrapped the same way, of
-- the documents and texts its engine keeps. Never exported, never restored; purged first when the company is purged.
CREATE TABLE IF NOT EXISTS sealed_files (tenant_id TEXT NOT NULL, blob_key TEXT NOT NULL, fid TEXT NOT NULL, wrapped TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0), live INTEGER NOT NULL DEFAULT 0 CHECK (live IN (0, 1)), sealed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, blob_key, fid));
CREATE TABLE IF NOT EXISTS file_seal_state (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), plain_refused_at TEXT, customer_key_at TEXT, plain_left INTEGER, unopenable INTEGER, checked_at TEXT, engine_encrypted INTEGER, engine_plain_left INTEGER, engine_unopenable INTEGER, engine_key_wrong INTEGER, engine_checked_at TEXT, job_lease TEXT, PRIMARY KEY (tenant_id, id));
CREATE TABLE IF NOT EXISTS engine_file_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), wrapped TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
