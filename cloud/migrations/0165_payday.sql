-- The company's payment day, set by an owner (31 Dec 2026; cloud/src/payday.ts, docs/payday.md): the weekday (1 is Monday, 5 is
-- Friday; empty: no fixed day), the hour of the message in Amsterdam, and whether another working day gets a short message when
-- something was stopped or not signed in time. Without a row nothing is on. It files, approves and pays nothing.
CREATE TABLE IF NOT EXISTS payday_settings (
  tenant_id TEXT PRIMARY KEY,
  weekday INTEGER CHECK (weekday BETWEEN 1 AND 5),
  hour INTEGER NOT NULL CHECK (hour BETWEEN 7 AND 18),
  brief INTEGER NOT NULL CHECK (brief IN (0, 1)),
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL
);
-- What a company was told, written before the message goes out, so that two clocks never send it twice: key 'day|2027-01-08' for
-- the message of a day, 'lapsed|P-0012' for a request nobody signed in time. No words of a message, no name and no amount.
CREATE TABLE IF NOT EXISTS told_messages (
  tenant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
