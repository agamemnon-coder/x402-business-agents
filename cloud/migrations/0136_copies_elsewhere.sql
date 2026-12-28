-- Copies outside Purser Cloud when a person or a company is erased (25 Dec 2026; cloud/src/copiesElsewhere.ts): one row
-- per place that may hold one, with who asks for it, from which day, by when, and what came of it. No name or address:
-- `about` is 'company' or 'person:<id>', refs the numbers of messages still to delete at the message service (left) and
-- how many there were (n). receipt: the address the answer is read at. from_on null: it starts when the company's data
-- is deleted. Kept after the company is gone, as the proof, until a year after the last row was done.
CREATE TABLE IF NOT EXISTS copies_elsewhere (tenant_id TEXT NOT NULL, about TEXT NOT NULL, service TEXT NOT NULL, id TEXT NOT NULL UNIQUE, receipt TEXT NOT NULL, way TEXT NOT NULL CHECK (way IN ('purser', 'itself', 'owner', 'theirs', 'nothing')), made_at TEXT NOT NULL, from_on TEXT, due_on TEXT, refs TEXT NOT NULL DEFAULT '', reminded_at TEXT, done_at TEXT, done_by TEXT, outcome TEXT CHECK (outcome IN ('erased', 'none_found', 'kept_by_law', 'period_ended')), proof TEXT, PRIMARY KEY (tenant_id, about, service));
CREATE INDEX IF NOT EXISTS copies_elsewhere_by_receipt ON copies_elsewhere (receipt);
