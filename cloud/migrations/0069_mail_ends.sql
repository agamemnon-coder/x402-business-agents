-- What became of an e-mail that is no bookkeeping (cloud/src/mailEnds.ts): when its owners were asked to look at it, and
-- when its stored message was deleted, 30 days after a person said it was no invoice. The mail's id and two times only.
CREATE TABLE IF NOT EXISTS mail_ends (tenant_id TEXT NOT NULL, mail_id TEXT NOT NULL, reminded_at TEXT, deleted_at TEXT, PRIMARY KEY (tenant_id, mail_id));
