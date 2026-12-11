-- ntfy as an approval-alert channel (11 Dec 2026, X-591-050; cloud/src/alerts.ts ntfyNotifier): a payment waiting for
-- the CFO's Face ID can also reach the CFO's iPhone through an ntfy topic (ntfy.sh or the company's own server). The
-- target is the topic's https URL, sealed like every target; only its host is ever shown. For a database made before
-- it, alert_targets takes the channel 'ntfy': SQLite cannot change a CHECK in place, so the table is copied once into
-- one with the wider CHECK (the same columns, rows and keys; nothing references alert_targets), then renamed back.

PRAGMA defer_foreign_keys = true;
DROP TABLE IF EXISTS alert_targets_with_ntfy;
CREATE TABLE alert_targets_with_ntfy (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'slack', 'teams', 'ntfy')),
  target TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO alert_targets_with_ntfy (tenant_id, id, channel, target, created_at, created_by)
  SELECT tenant_id, id, channel, target, created_at, created_by FROM alert_targets;
DROP TABLE alert_targets;
ALTER TABLE alert_targets_with_ntfy RENAME TO alert_targets;
PRAGMA defer_foreign_keys = false;
