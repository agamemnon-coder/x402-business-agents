-- The model each agent was last seen running, per company (22 Dec 2026, cloud/src/agentModels.ts): a change tells every
-- owner once. Also made by the code itself. Purged with the company (cloud/src/privacy.ts EDGE_TENANT_TABLES).
CREATE TABLE IF NOT EXISTS agent_models_seen (tenant_id TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (tenant_id, agent));
