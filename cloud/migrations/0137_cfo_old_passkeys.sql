-- A CFO's sign-in passkeys that an owner removed (26 Dec 2026; cloud/src/cfoStop.ts): the public half only, kept so the
-- CFO can still say no when an owner first takes their passkey away and then their place. Such a passkey signs nothing
-- in: it only stops, on the page /cfo-stop, their own removal and an approval key someone else just got. The row goes
-- when the person is erased, when the company closes and with the company's purge.
-- The public key is part of the key: whoever makes a passkey chooses its id, so no other key takes the place of one here.
CREATE TABLE IF NOT EXISTS cfo_old_passkeys (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, user_id TEXT NOT NULL, x TEXT NOT NULL, y TEXT NOT NULL, created_at TEXT NOT NULL, removed_at TEXT NOT NULL, PRIMARY KEY (tenant_id, credential_id, user_id, x, y));
