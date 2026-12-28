-- Which announced change (src/lib/announced.ts: a new service that gets a company's data, a new model) each company was
-- told of (cloud/src/announcedTold.ts). told_at: when the notice was written in the company's own log, once. mailed: the
-- ids of the owners whose e-mail went out; mail_done_at: when that was all of them. Until then the e-mail is tried again
-- the next day for the owners who are left. No name, no address, no document.
CREATE TABLE IF NOT EXISTS announced_told (tenant_id TEXT NOT NULL, announced_id TEXT NOT NULL, told_at TEXT NOT NULL, mailed TEXT NOT NULL DEFAULT '', mail_done_at TEXT, PRIMARY KEY (tenant_id, announced_id));
