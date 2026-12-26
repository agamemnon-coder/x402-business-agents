-- Every passkey signature that matters is counted, not only an approval (26 Dec 2026, cloud/src/keyUse.ts): a policy change,
-- an agreement (an agent's passport, who may prepare payments), a call-back, a card action and an owner's bound action. SQLite
-- cannot change a CHECK, so the counts are copied into a table that knows the kinds, as in 0145_mail_without_invoice.sql.
DROP TABLE IF EXISTS key_uses_next;
CREATE TABLE key_uses_next (tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('approval', 'policy', 'agreement', 'callback', 'card', 'action', 'sealing')), key_id TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), last_at TEXT NOT NULL, unusual TEXT, PRIMARY KEY (tenant_id, kind, key_id, hour));
CREATE TABLE IF NOT EXISTS key_uses (tenant_id TEXT NOT NULL, kind TEXT NOT NULL, key_id TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL, last_at TEXT NOT NULL, unusual TEXT, PRIMARY KEY (tenant_id, kind, key_id, hour));
INSERT INTO key_uses_next (tenant_id, kind, key_id, hour, n, last_at, unusual) SELECT tenant_id, kind, key_id, hour, n, last_at, unusual FROM key_uses;
DROP TABLE key_uses;
ALTER TABLE key_uses_next RENAME TO key_uses;
-- Which browser a payment was signed on, as a mark that says nothing by itself (cloud/src/sameBrowser.ts): two people's
-- signatures from one browser are told to the owners. Kept 30 days.
CREATE TABLE IF NOT EXISTS approval_browsers (tenant_id TEXT NOT NULL, proposal_id TEXT NOT NULL, user_id TEXT NOT NULL, mark TEXT NOT NULL, at TEXT NOT NULL, same_as TEXT, PRIMARY KEY (tenant_id, proposal_id, user_id));
-- Where each person signs in, as coarse as a browser's name and a country, 90 days; and where a live session was signed in
-- (cloud/src/newPlace.ts).
CREATE TABLE IF NOT EXISTS sign_in_places (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, first_session TEXT NOT NULL, strange INTEGER NOT NULL CHECK (strange IN (0, 1)), PRIMARY KEY (tenant_id, user_id, browser, country));
CREATE TABLE IF NOT EXISTS session_places (session_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, browser TEXT NOT NULL, country TEXT NOT NULL, at TEXT NOT NULL);
