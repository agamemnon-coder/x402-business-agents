-- A legal hold on a company's records (11 Dec 2026, P15-017; POST and DELETE /v1/admin/tenants/{id}/legal-hold, a
-- platform admin only): while a row is here the retention purge passes the company by and no person's data is erased.
-- The reason names the order or request (never personal data); who set it and when. Released by deleting the row.
CREATE TABLE IF NOT EXISTS legal_holds (tenant_id TEXT PRIMARY KEY, reason TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL);
