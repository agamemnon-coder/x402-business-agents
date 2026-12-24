-- Google Chat, Discord and Telegram beside Slack and Microsoft Teams (24 Dec 2026; cloud/src/messageAddress.ts), both as
-- a company's channel (chat_hooks) and as a person's alert target (alert_targets). A target also keeps how often it
-- failed in a row and since when it is switched off, as chat_hooks already does (cloud/src/alerts.ts countOutcome).
-- SQLite cannot change a CHECK in place, so each table is copied once into one with the wider CHECK (the same rows and
-- keys; nothing references either), then renamed back, as 0027_alert_ntfy.sql did.

PRAGMA defer_foreign_keys = true;
DROP TABLE IF EXISTS alert_targets_with_chats;
CREATE TABLE alert_targets_with_chats (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'slack', 'teams', 'googlechat', 'discord', 'telegram', 'ntfy')),
  target TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  disabled_at TEXT,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO alert_targets_with_chats (tenant_id, id, channel, target, created_at, created_by)
  SELECT tenant_id, id, channel, target, created_at, created_by FROM alert_targets;
DROP TABLE alert_targets;
ALTER TABLE alert_targets_with_chats RENAME TO alert_targets;

DROP TABLE IF EXISTS chat_hooks_with_chats;
CREATE TABLE chat_hooks_with_chats (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL CHECK (id IN ('slack', 'teams', 'googlechat', 'discord', 'telegram')),
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_status INTEGER,
  disabled_at TEXT,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO chat_hooks_with_chats (tenant_id, id, url, created_at, created_by, consecutive_failures, last_attempt_at, last_status, disabled_at)
  SELECT tenant_id, id, url, created_at, created_by, consecutive_failures, last_attempt_at, last_status, disabled_at FROM chat_hooks;
DROP TABLE chat_hooks;
ALTER TABLE chat_hooks_with_chats RENAME TO chat_hooks;
PRAGMA defer_foreign_keys = false;

-- The notes of what is still to be told (cloud/src/businessEvents.ts), which the five-minute job looks for: few, among many rows.
CREATE INDEX IF NOT EXISTS alert_deliveries_open_notes ON alert_deliveries (created_at) WHERE target_id = 'event.note' AND status = 'sending';
