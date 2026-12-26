-- E-mails that became no invoice (24 Dec 2026; cloud/src/mailLeft.ts). For a database made before it (0001_init.sql has
-- the same for a new one). On inbound_mail: filed, how many of its files are invoices here (null: filed before this, or
-- by a runner that does not say); left_json, the files left out, each its place in the mail and a code; settled_at,
-- settled_by and settled_as, the person who said what the mail was. Nothing the mail says is kept here: the sender, the
-- subject and the file names stay in the encrypted message only.
-- The columns are in 0001_init.sql already on a new database and SQLite has no "add it if it is not there", so the table
-- is copied into the wider one, as in 0042_pilot_end.sql.
DROP TABLE IF EXISTS inbound_mail_next;
CREATE TABLE inbound_mail_next (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'done', 'refused')),
  note TEXT,
  filed INTEGER,
  left_json TEXT,
  settled_at TEXT,
  settled_by TEXT,
  settled_as TEXT,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO inbound_mail_next (tenant_id, id, blob_key, sha256, size, received_at, status, note)
  SELECT tenant_id, id, blob_key, sha256, size, received_at, status, note FROM inbound_mail;
DROP TABLE inbound_mail;
ALTER TABLE inbound_mail_next RENAME TO inbound_mail;
