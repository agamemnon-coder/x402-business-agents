-- Which announced change (src/lib/announced.ts: a new service that gets a company's data, a new model) each company was
-- told of, and when (cloud/src/announcedTold.ts), so its owners are told once. No name, no address, no document.
CREATE TABLE IF NOT EXISTS announced_told (tenant_id TEXT NOT NULL, announced_id TEXT NOT NULL, told_at TEXT NOT NULL, PRIMARY KEY (tenant_id, announced_id));
