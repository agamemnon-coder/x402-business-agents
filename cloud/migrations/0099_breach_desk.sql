-- The breach desk (24 Dec 2026, cloud/src/breach/store.ts): what happened in a possible data leak, one line per thing,
-- hash-chained and never changed or deleted; and the notice a touched company was shown, one row per version. No
-- personal data in either: ids, numbers, times and the owner's own words. breach_events is also made by the code itself.
CREATE TABLE IF NOT EXISTS breach_events (case_id TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), at TEXT NOT NULL, by_admin TEXT NOT NULL, kind TEXT NOT NULL, tenant_id TEXT, body_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (case_id, n));
CREATE TRIGGER IF NOT EXISTS breach_events_no_update BEFORE UPDATE ON breach_events BEGIN SELECT RAISE(ABORT, 'breach_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS breach_events_no_delete BEFORE DELETE ON breach_events BEGIN SELECT RAISE(ABORT, 'breach_events is append-only'); END;
CREATE TABLE IF NOT EXISTS breach_notices (tenant_id TEXT NOT NULL, case_id TEXT NOT NULL, version INTEGER NOT NULL CHECK (version >= 1), at TEXT NOT NULL, body_json TEXT NOT NULL, PRIMARY KEY (tenant_id, case_id, version));
