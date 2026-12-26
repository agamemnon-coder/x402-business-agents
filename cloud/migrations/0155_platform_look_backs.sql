-- An emergency act of a platform admin that started at once (26 Dec 2026, cloud/src/platformActs.ts): what, why and who, and
-- what somebody wrote within three days when they looked back on it. No company's data. 0001_init.sql has the same.
CREATE TABLE IF NOT EXISTS platform_look_backs (id TEXT PRIMARY KEY, what TEXT NOT NULL, reason TEXT NOT NULL, by_admin TEXT NOT NULL, at TEXT NOT NULL, due_at TEXT NOT NULL, done_at TEXT, done_by TEXT, note TEXT);
