-- The models each agent was seen running, per company and kind of task (22 Dec 2026, cloud/src/agentModels.ts): a model
-- new to an agent and task tells every owner once. Also made by the code itself. Purged with the company (cloud/src/
-- privacy.ts EDGE_TENANT_TABLES) and with a swept trial (cloud/src/try/sweep.ts).
CREATE TABLE IF NOT EXISTS agent_models_seen (tenant_id TEXT NOT NULL, agent TEXT NOT NULL, task TEXT NOT NULL, model TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (tenant_id, agent, task, model));
