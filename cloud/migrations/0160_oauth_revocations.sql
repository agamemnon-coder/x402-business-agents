-- A connection ended in Purser that its provider has not confirmed yet (30 Dec 2026, 0160_oauth_revocations.sql;
-- cloud/src/connectEnd.ts): the token that asks for the end, sealed for this one use, until the provider confirms or
-- keep_until; then token_sealed is gone and given_up_at says when. account_ref: the account there (Xero's organisation), as
-- in the connection. One row per company and provider.
CREATE TABLE IF NOT EXISTS oauth_revocations (tenant_id TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('airwallex', 'moneybird', 'xero', 'quickbooks', 'exact')), account_ref TEXT, token_sealed TEXT, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, keep_until INTEGER NOT NULL, since TEXT NOT NULL, given_up_at TEXT, PRIMARY KEY (tenant_id, provider), CHECK ((token_sealed IS NULL) = (given_up_at IS NOT NULL)));
