-- The hands-on demo's second approver from another browser session (13 Dec 2026; cloud/src/try/agentsDemo.ts). The
-- owner found he could hold both passkeys of agent to agent in one browser; the second approval now needs an invite the
-- test CFO's session makes for one ask, opened in another browser session (a phone, by QR code or link). The same table
-- is in 0001_init.sql for a new database. Every row carries the test company's id, and every query names it.
--
-- try_second_invites: one invite for one ask: the SHA-256 of its one-time token (never the token), the SHA-256 of the
-- mark the CFO's browser got with it (never the mark), who made it, when it ends; opened_at and the SHA-256 of the
-- second session's secret once another browser opened it (once); used_at and the credential once that session's own new
-- passkey signed the ask.
CREATE TABLE IF NOT EXISTS try_second_invites (tenant_id TEXT NOT NULL, id TEXT NOT NULL, ask_id TEXT NOT NULL, token_sha256 TEXT NOT NULL, mark_sha256 TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, opened_at TEXT, session_sha256 TEXT, used_at TEXT, credential_id TEXT, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, token_sha256));
--
-- try_ask_rules (13 Dec 2026, the owner: a visitor with no second device must still finish the demo, honestly): a test
-- company's own ask rule, switched by its visitor to "the CFO alone approves asks" (id 'asks'), when and by whom. Only a
-- test company of the hands-on demo has a row; every other company's asks always need two people.
CREATE TABLE IF NOT EXISTS try_ask_rules (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'asks'), cfo_alone_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
