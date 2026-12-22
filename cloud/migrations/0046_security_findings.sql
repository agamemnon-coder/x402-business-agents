-- Standing security findings (22 Dec 2026, cloud/src/securityLog.ts recordFinding): one row per company, kind and
-- the details that name it; raised when it first appears and at most once a day after. Also made by the code itself.
CREATE TABLE IF NOT EXISTS security_findings (tenant_id TEXT NOT NULL, what TEXT NOT NULL, fingerprint TEXT NOT NULL, first_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, last_raised_at TEXT, seen INTEGER NOT NULL DEFAULT 0, raised INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, what, fingerprint));
CREATE INDEX IF NOT EXISTS security_findings_by_seen ON security_findings (last_seen_at);
