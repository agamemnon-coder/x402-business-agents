-- A pilot user's feedback (11 Dec 2026, X-591-074; POST /v1/feedback, read by the platform operator with GET
-- /v1/admin/feedback): the company, who sent it (the internal user or key id), the text (at most 2,000 characters) and
-- when. Restricted: free text a person wrote. Kept until the company is purged.
CREATE TABLE IF NOT EXISTS pilot_feedback (tenant_id TEXT NOT NULL, id TEXT NOT NULL, by_actor TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tenant_id, id));
CREATE INDEX IF NOT EXISTS pilot_feedback_by_day ON pilot_feedback (tenant_id, by_actor, at);
