-- A person's stop of all payments, kept outside the company's engine (22 Dec 2026, cloud/src/engine/stopsKept.ts): one
-- row per stop, so an engine restored to an earlier point stands stopped. An id, the id of who stopped, and when it was set and
-- lifted. Also made by the code itself.
CREATE TABLE IF NOT EXISTS payment_stops (tenant_id TEXT NOT NULL, stop_id TEXT NOT NULL, stopped_at TEXT NOT NULL, stopped_by_id TEXT, lifted_at TEXT, PRIMARY KEY (tenant_id, stop_id));
