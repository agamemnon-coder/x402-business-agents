-- The kinds of approval key the FIDO Alliance reports unsafe (26 Dec 2026, cloud/src/keyModels.ts): one row for every
-- company, id 'current'. When its list was last tried and how that went, and the last list that was read well: its number,
-- when the next is due, and the models it stops (JSON: model id, status, name). No company's data.
CREATE TABLE IF NOT EXISTS key_models (id TEXT PRIMARY KEY CHECK (id = 'current'), tried_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('running', 'read', 'failed')), code TEXT, failing_since TEXT, read_at TEXT, list_no INTEGER, next_update TEXT, models TEXT);
