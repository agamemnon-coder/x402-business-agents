-- ListTasks for a supplier's agent (24 Dec 2026; cloud/src/a2a/tasks.ts, A2A 1.0 3.1.4). The same table is in
-- 0001_init.sql for a new database. Every row carries the company's id, and every query names it.
--
-- a2a_task_states: the state a supplier's task was last seen in, and since when. The task's state is the company's record's
-- (the engine's invoice), read on every answer and never from here: this row only keeps the moment a change was first seen,
-- which is what the list is ordered by and what a poll for changes asks. The states are the few a supplier may see.
CREATE TABLE IF NOT EXISTS a2a_task_states (tenant_id TEXT NOT NULL, task_id TEXT NOT NULL, counterparty TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('submitted', 'working', 'completed', 'rejected', 'failed')), since TEXT NOT NULL, PRIMARY KEY (tenant_id, task_id));
