-- Two choices an owner makes for the company on its Security settings page (25 Dec 2026, cloud/src/securityChoices.ts):
-- how soon a session nobody uses ends (idle_minutes; 0: as the role says, and never longer), and how many days an e-mail
-- stays that brought no invoice (mail_days). One row per company, id 'main'; every query carries tenant_id.
CREATE TABLE IF NOT EXISTS security_choices (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), idle_minutes INTEGER NOT NULL DEFAULT 0, mail_days INTEGER NOT NULL DEFAULT 30, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
