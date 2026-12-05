# Off-site backup and restore drill: 2026-12-05

`npm run drill:backup -- record` (src/ops/backupDrill.ts), run on 2026-12-05. Code `c7ee10f409e2`; Node v22.23.5 on linux x64. The machine-readable record is [backup-drill.json](backup-drill.json); the procedure is in [backup-and-restore.md](../ops/backup-and-restore.md#off-site-sealed-backups).

**PASS: 17 of 17 steps passed.** On test data, fully local: no network, no money.

## Steps

| Step | What | Result | Detail |
|---|---|---|---|
| `keys` | the owner's X-Wing key pair, made in memory (the secret never written) | pass | suite purser.pqenc/x-wing-aes256gcm/v1, key id cb160fa7afb2dd4a… |
| `ledger.pushed` | the ledger sealed to the owner's key and pushed to the second location, read back byte for byte | pass | runner-ledger-runner-2026-12-05t09-00-00-000z: 860160 bytes, 88 tables, 15 audit rows, 1 sealed text intact and 1 erased |
| `ledger.index_plain_only` | the destination can read the index only: no row count, chain head or table name | pass | index fields: format, name, kind, created_at, data_sha256, data_bytes, manifest_sha256, recipient_kid, signature |
| `ledger.disaster` | the runner's ledger deleted with its -wal and -shm | pass | nothing of the ledger left where it ran |
| `ledger.restored` | fetched, opened with the owner's secret key, restored into a scratch database: every table's rows and the audit chain as the manifest says | pass | 19 rows in 88 tables; chain of 15 rows, head 90fed40231ca76e7… |
| `ledger.restart_check` | the restart plan's checks on the restored ledger (B2): chain whole, the last step, interrupted steps to resume by key | pass | ready; last step row 15 (audit.text_erased); 1 interrupted step to resume by its key (drill-action-1/payout); 0 proposals to propose again |
| `d1.pushed` | a test D1 database (the cloud's schema, two companies) exported as SQL, sealed and pushed | pass | d1-purser-drill-2026-12-05t09-00-00-000z: 28732 bytes of SQL, 61 tables, companies t-drill-a, t-drill-b |
| `d1.restored` | restored into a scratch database: each company's audit and ledger chains verify, every table's rows as the manifest says | pass | t-drill-a: 5 audit rows, 3 ledger entries; t-drill-b: 5 audit rows, 3 ledger entries |
| `refuse.changed_byte` | one byte changed in the sealed ledger: refused | pass | the sealed database's SHA-256 is not the index's: changed or another backup's |
| `refuse.other_manifest` | another backup's manifest beside the ledger: refused | pass | the sealed manifest's SHA-256 is not the index's: changed or another backup's |
| `refuse.other_key` | a secret key the backup was not sealed to: refused | pass | sealed to another key: this secret key does not open it |
| `refuse.broken_chain` | a D1 export whose audit row was changed: not backed up as if whole | pass | company t-drill-a: audit chain: number 3's hash does not match its content |
| `refuse.forged` | a self-consistent backup sealed to the owner's public key but signed by another key: refused | pass | signed by another key than the pinned backup-signing key: refused |
| `refuse.attach` | SQL with an ATTACH on the same line as an INSERT: refused before anything runs | pass | statement 96 is not one a D1 export holds (CREATE TABLE, INDEX or TRIGGER, INSERT INTO a main table): refused |
| `refuse.no_second_location` | no second location set: refused | pass | no second location: set PURSER_BACKUP_DEST (an https base URL, a secret) or pass --dest dir:<path>; a backup that stays only where the original is protects nothing |
| `refuse.inside_repository` | a destination inside the repository: refused | pass | the destination <repository>/docs is inside a git working tree (<repository>): a backup is kept outside any repository |
| `refuse.overwrite` | a restore onto a database file that exists: refused | pass | <drill dir>/restored/taken.sqlite exists: a restore never writes over a database |

## Measured

| | ms |
|---|---|
| ledger seal | 96.42 |
| ledger push | 2.76 |
| ledger restore | 39.38 |
| d1 seal | 66.99 |
| d1 push | 0.62 |
| d1 restore | 224.36 |

A small test ledger's and database's numbers on one machine: they measure the procedure, not a large store.

## Simulated, and how

- The second location is a directory standing for it; the same code pushes to an https destination (PURSER_BACKUP_DEST), whose PUT and GET are tested against a stand-in (test/offsite-backup.test.ts).
- The data is test data made by the drill: a runner ledger with audit rows, sealed text beside the chain and an interrupted money step; a D1 database on the cloud's schema with two test companies. No real company, no money.
- The owner's X-Wing key pair is made in memory for the drill and dropped with it; only its key id prefix is recorded.

## Not in this drill

- D1 Time Travel (point-in-time restore in place) needs the Cloudflare account: npm run cloud:time-travel -- drill --database purser-drill rehearses it on a scratch database; not run here.
- A backup of the production D1 (purser-cloud has no production deployment) or of purser-try's D1: the nightly offsite-backup workflow does it once the owner sets its secrets; no run is recorded yet.
