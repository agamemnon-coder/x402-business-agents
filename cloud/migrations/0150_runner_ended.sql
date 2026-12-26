-- What was ended on a company's own runner, kept outside its machine (26 Dec 2026; cloud/src/runnerEnded.ts, P07-023):
-- each removed passkey, revoked agent, replaced agent key and payment that was taken back, by id or hash, with when. The
-- runner writes the list and reads it back when it starts on a new machine. Per ledger numbered from 1, each line with the
-- hash of the one before it; only ever added to. No name, no key, no amount.
CREATE TABLE IF NOT EXISTS runner_ended (tenant_id TEXT NOT NULL, ledger TEXT NOT NULL, n INTEGER NOT NULL CHECK (n >= 1), kind TEXT NOT NULL, ref TEXT NOT NULL, at TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (tenant_id, ledger, n));
