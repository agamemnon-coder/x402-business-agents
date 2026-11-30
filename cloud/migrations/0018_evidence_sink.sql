-- The external evidence sink of 30 November: the tables cloud/migrations/0001_init.sql also creates, for a database made
-- before it. Additive only: three new tables, no column changed.

-- The company's evidence sink (cloud/src/evidenceSink.ts, 30 Nov): an S3-compatible bucket outside Purser's account
-- that receives every new audit checkpoint and every security event of the company, one signed JSON object each,
-- under a content-addressed key, never overwritten (If-None-Match: *). One per company (id 'main'). The bucket's
-- secret access key and the objects' signing secret are kept sealed in `credential` (cloud/src/sealedFields.ts); the
-- rest is where to write and how far the chain of objects has come (seq, head: the SHA-256 of the last object written).
CREATE TABLE IF NOT EXISTS evidence_sinks (tenant_id TEXT NOT NULL, id TEXT NOT NULL, endpoint TEXT NOT NULL, bucket TEXT NOT NULL, region TEXT NOT NULL, prefix TEXT NOT NULL, access_key_id TEXT NOT NULL, credential TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, head TEXT, last_attempt_at TEXT, last_status INTEGER, last_key TEXT, consecutive_failures INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, id));

-- What waits to go to a company's evidence sink besides its security events: the audit checkpoints its engine signs
-- (cloud/src/engine/checkpoints.ts), written by the engine and sent by the Worker. One row per checkpoint, kept until sent.
CREATE TABLE IF NOT EXISTS evidence_outbox (tenant_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, data_json TEXT NOT NULL, PRIMARY KEY (tenant_id, kind, ref));

-- How far each outside copy has come, per company: webhook.events (security events sent to the signed webhook as
-- security.events), sink.events and sink.outbox (the evidence sink). `upto` is the rowid of the last row sent.
CREATE TABLE IF NOT EXISTS evidence_cursors (tenant_id TEXT NOT NULL, dest TEXT NOT NULL, upto INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, dest));

-- A company that has security events already: its signed webhook hears the ones written from now on (security.events),
-- not its whole history at once.
INSERT OR IGNORE INTO evidence_cursors (tenant_id, dest, upto, at) SELECT tenant_id, 'webhook.events', MAX(rowid), strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM security_events GROUP BY tenant_id;
