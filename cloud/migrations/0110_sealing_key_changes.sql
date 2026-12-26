-- A planned change of this cloud's own sealing keys (25 Dec 2026, cloud/src/sealingChange.ts): one row per change, with the
-- public ids of the two keys, when it began, how much it moved and when nothing in this database needed the old key any
-- more. Never a key. The platform's own: no company in it. Also made by the code itself.
CREATE TABLE IF NOT EXISTS sealing_key_changes (setting TEXT NOT NULL CHECK (setting IN ('OAUTH_TOKEN_KEY', 'PURSER_DEK_PQ_KEY')), to_id TEXT NOT NULL, from_id TEXT NOT NULL, began_at TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0 CHECK (moved >= 0), free_since TEXT, PRIMARY KEY (setting, to_id, from_id));
