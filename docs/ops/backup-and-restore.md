<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Backup, restore and break-glass

**What is backed up today and what is not, the recovery targets, a restore drill that also checks that no payout is sent twice, and the break-glass access a second person must hold.**

[![Targets, not measured](https://img.shields.io/badge/RTO%2FRPO-targets%2C_not_measured-46596a?style=flat-square&labelColor=0b1c2c)](#targets)&nbsp;[![Restore drills: on test data](https://img.shields.io/badge/restore_drills-on_test_data-46596a?style=flat-square&labelColor=0b1c2c)](#drill-record)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](../go-live.md)

[What is backed up](#what-is-backed-up-today) · [Targets](#targets) · [The drill](#the-restore-drill) · [Break-glass](#break-glass) · [Record](#drill-record)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer | 1.0 | 30 November 2026 | After the first drill, and at least on 30 May 2027 |

> [!IMPORTANT]
> **Targets, not measurements.** No restore of Purser Cloud's production stores has been rehearsed: the export and
> import round trip is tested in code (`test/cloud-restore.test.ts`), D1 Time Travel and Durable Object point-in-time
> recovery have not been tried on the account ([docs/cloud.md](../cloud.md#backups-and-restore),
> [go-live.md](../go-live.md)). No customer uses Purser Cloud; test money only. The runbook for incidents is
> [docs/runbook.md](../runbook.md).

## What is backed up today

| Store | Holds | Backed up by | Window | Today |
|---|---|---|---|---|
| **D1** `purser-cloud` (and `purser-try`) | Every company's rows: people, keys, invoices, the ledger, the audit chain, security events | Cloudflare **D1 Time Travel**: restore the whole database to any minute | 30 days on Workers Paid, 7 on Free ([Cloudflare's page](https://developers.cloudflare.com/d1/reference/time-travel/), read 30 November 2026) | Automatic; **never rehearsed**. The account's plan, so the window, is not recorded. **Three tables do not go back with it** (22 December): `tenant_deks`, `sealed_files` and `engine_file_keys` hold the only keys to the companies' files; the script copies them before and puts them back after |
| **R2** documents bucket (**none today**: these are in D1, the first row) | Once there is one: invoice documents, e-mails, the engines' vaults, staged exports | **Nothing** would back it up: R2 has no point-in-time restore here and no second copy is made | none | A document is written once under its SHA-256 and never changed, so the risk is deletion, not change. **A gap to close first:** a deleted or lost bucket would not be recoverable |
| **Durable Objects** `CompanyEngine` (SQLite) | Each company's engine: its ledger, approval passkeys, the `company_key` the payout request ids derive from | Cloudflare's **point-in-time recovery** of SQLite-backed objects, per object, through the storage API | 30 days ([Cloudflare's post](https://blog.cloudflare.com/sqlite-in-durable-objects)) | **No code or command uses it yet**: a restore needs a one-off Worker calling the object's bookmark API. Never rehearsed |
| **Durable Objects** `RelayObject` (the site's Worker) | The approval relay's state; pilot requests, the Growth desk and the owner's records of companies | The same point-in-time recovery | 30 days ([Cloudflare's page](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api), read 22 December 2026) | Not used; never rehearsed. A restore brings back what was erased since: erase it again first |
| **A company's export** | Every row of every table but secrets, and the document list | The company itself (`POST /v1/export/staged`), and the import (`importTenant`, [cloud/src/restore.ts](../../cloud/src/restore.ts)) | As long as the company keeps it | Tested in code, both hash chains and every document checked before anything is written; **no route or command runs an import in production** |
| **Worker secrets** (`SESSION_SECRET`, `OAUTH_TOKEN_KEY`, the admin token's hash) | Keys | **Nothing.** Cloudflare does not show a secret again | none | `OAUTH_TOKEN_KEY` is set: never set a new one ([key-management.md](../security/key-management.md#the-sealing-key-set-and-left-alone)). Losing it means that, since 22 December, **no company's files open again** ([key-management.md](../security/key-management.md#the-companys-files)), and owners connect their accounts and set their alert targets again ([data-inventory.md](../privacy/data-inventory.md#secrets-at-rest-in-purser-cloud)) |
| **The repository** | Code, docs, the records | GitHub, and each clone | — | Releases signed ([release-verification.md](../security/release-verification.md)) |

## Targets

Stated as **targets**, for real data at the scale of a few pilot companies. Nothing has been measured; the first drill
records what a restore actually takes.

| | Target | What it rests on |
|---|---|---|
| **RPO** (data that may be lost) | **1 hour** for the database and the engines (minutes in principle: Time Travel and point-in-time recovery restore to a minute); **0** for documents already listed in a company's export; anything a gap above leaves is not covered by a target | D1 Time Travel, DO point-in-time recovery |
| **RTO** (time to serve again) | **4 hours** for Purser Cloud to answer `/v1/health` and sign-in again after a store is lost; **1 working day** to restore one company's data from its export into a fresh company | The drill below, the maintainer's availability |
| **Payments during an outage** | **None sent twice** when a company's engine is restored, on either route. Through Airwallex: the bill's request id comes out the same, and Airwallex holds one transfer per request id. From the company's own bank there is no bank to refuse the repeat, so Purser asks before it plans and again before it makes the file: Airwallex, under the bill's request id and its next three attempts, when it holds the payee; and D1 (`filed_payouts`, by tenant id), where every file's request id is written before the file is made. Both routes ask D1, and a read that fails is a no ([src/payouts/outside.ts](../../src/payouts/outside.ts), [cloud/src/engine/filedPayouts.ts](../../cloud/src/engine/filedPayouts.ts), `test/cloud-own-bank-restore.test.ts`). **Not covered**: a D1 Time Travel restore to a point before a file was made takes its row back too, so do not restore D1 and an engine to before the same file; and the runner on a company's own machine keeps no such register, so a ledger restored there needs a person to compare its bank files with the bank before anything is planned | The derived payout request ids (below), Airwallex's one transfer per request id, and the register in D1 |
| **Revoked approval keys** | **Revoked again before the engine acts**, with the key log on or off: every approval key and post-quantum leg the engine holds as revoked is written to D1 (`approval_key_revocations`, by tenant id) after the action that revoked it, and that action answers an error, never success, while D1 does not hold the row (the key is revoked in the engine; the error says the restore safeguard is missing, and a security event is recorded where D1 takes one). When an engine opens, the kept list is read (a D1 that cannot be read fails the open) and each key still active in a restored copy is revoked again, what it signed and has not run goes back, and every owner is told ([cloud/src/keylog/revocations.ts](../../cloud/src/keylog/revocations.ts), `test/engine-restore-revocations.test.ts`, `test/cloud-keylog-revocations.test.ts`). **Not covered**: a D1 Time Travel restore to a point before a revocation takes the kept row back too; and a revocation whose D1 write failed is in force only in the engine until it is written | The engine's revoked rows, mirrored to D1 |
| **A stop of all payments** | **Stands again before the engine acts**: each stop a person set is written to D1 (`payment_stops`, by tenant id) after the action that set it, and read when an engine opens (a D1 that cannot be read fails the open). A stop lifted in the ledger but not yet in D1 catches up; one lifted in D1 but standing in a restored ledger keeps standing, and takes the passkey again ([cloud/src/engine/stopsKept.ts](../../cloud/src/engine/stopsKept.ts), `test/cloud-person-stop.test.ts`). **Not covered**: a D1 restore to before the stop, together with an engine restored to before it; and a stop D1 refused to write, until the next action writes it | The engine's audit rows, mirrored to D1 |

### Before real money

Two gaps of the register of files made for a company's own bank (`filed_payouts`). Both take test money only today, and both
must be closed before the first real IBAN is allowed:

1. **The register is not filled again when an engine opens.** A file's row is written before the file is made, and again when
   it is downloaded. A D1 restored to before a file loses the row; nothing writes it back until someone downloads the file, and
   an engine restored in that time would not know of it. Closing it: when an engine opens, write every row of its `bank_files` to D1.
2. **The register does not know which company key its request ids came from.** They are derived from the ledger's own key
   (`company_key`). An engine that comes back with another key derives other ids, so neither D1 nor Airwallex recognises the
   bill. Closing it: keep a fingerprint of the key in D1, and refuse to plan any payment when the engine's key has another one.

## The restore drill

Run on a **copy**, never on the production database: a scratch D1 database, a scratch company. Test money only. Each
step is recorded in the [drill record](#drill-record).

1. **Before.** Note the time, `GET /v1/health` (version, commit), and for one test company: the export's manifest
   hash, the audit chain's last hash, the ledger's last hash, and one paid supplier invoice: its proposal, the signed
   terms' `transfer_request_id`, the transfer's id and status at Airwallex (sandbox).
2. **D1.** Time Travel restores a database **in place** (it overwrites it; the command prints a bookmark that undoes
   it), so the drill uses a dedicated drill database, never production: create `purser-drill` (`--location weur`),
   load test companies into it, note the bookmark (`wrangler d1 time-travel info purser-drill`), change and delete some
   rows, then `wrangler d1 time-travel restore purser-drill --bookmark=<the bookmark>` and check the rows are back.
   Run the cloud against it. Time it. Copy `tenant_deks`, `sealed_files` and `engine_file_keys` before and put them back after, as
   the script does on production (its `drill` rehearses that with a made-up row), and open a file stored after the bookmark: without its row it does not open.
3. **A company from its export.** Import the test company's staged export into a fresh company (`importTenant`). It
   must refuse to write unless both hash chains verify and every document matches its SHA-256. Compare the reports.
4. **The engine.** For the test company's `CompanyEngine`, restore a scratch copy to the same point (a one-off Worker
   using the object's point-in-time bookmark). Check the `company_key` row is the one from before.
5. **No payout twice** (the derived request id, [src/payouts/requestId.ts](../../src/payouts/requestId.ts)). On the
   restored engine, for the paid invoice of step 1:
   - its signed terms still carry the **same `transfer_request_id`**;
   - plan the same bill again: the new plan derives **the same request id** (same company key, same bill, same attempt
     count). Send it to the **sandbox**: Airwallex refuses it as `duplicate_request_id`; the executor adopts the
     existing transfer only if it is exactly this payout, and otherwise **stops for a person**; no second transfer
     appears in the sandbox;
   - restore to a point **before** the payout was planned and plan the bill again: the same request id comes out, and
     the same refusal; `npm run reconcile` reports the transfer Airwallex holds as a difference;
   - do the same with a bill **filed for the company's own bank**: restored to before the file, the bill is planned on
     neither route, and `filed_payouts` in D1 still holds its request id;
   - record any case where a new id came out (the known open risk: an attempt Airwallex never recorded, which a restore
     forgot, leaves the ledger one id behind: [docs/zero-trust.md](../zero-trust.md)).
6. **After.** `npm run verify` on the restored ledger (both chains), the reports equal to those of step 1, sign-in with
   a test passkey. Record the times: that is the measured RTO; the bookmark's age is the RPO.
7. **Clean up.** Delete the scratch database, company and object.

## Off-site sealed backups

Since 5 December (`src/ops/offsiteBackup.ts`; [runbook.md](../runbook.md#recovery)):

| Store | Command | Where it goes |
|---|---|---|
| The runner's ledger | `npm run backup:offsite -- ledger --to <owner.pub>` (the runner's scheduler, nightly) | The second location: `PURSER_BACKUP_DEST` (https PUT, GET and DELETE) or `--dest dir:<path>` outside any repository |
| Purser Cloud's D1 (purser-cloud and purser-try, a job each) | `offsite-backup.yml`, nightly: `wrangler d1 export`, then `npm run backup:offsite -- d1` | The same |
| D1 in place, to a minute | `npm run cloud:time-travel -- restore …` (the undo bookmark first; production only with `--confirm <name>` and `--keys-file <new file>`: `tenant_deks`, `sealed_files` and `engine_file_keys` are copied there first and put back after; delete the file once the restore is checked) | Cloudflare's Time Travel window |

**How long.** The nightly job writes a new copy every night. That is a sealed off-site copy of everything in the database,
people who were erased since included. So each off-site copy has an end: 90 days, or `PURSER_BACKUP_KEEP_DAYS` (7 to 365;
`--keep-days` on the command line). The run that made a new copy and read it back then deletes the copies past it. It
deletes only a copy whose index the owner's backup key signed, of the same database, older than the days kept. The nightly
GitHub job does not pass the setting on, so there it is 90.

Where that is not enough:

- **The store must take DELETE.** One that refuses it keeps the copy. The run then says so in its output and still
  succeeds, as the new copy stands. Set an expiry rule on the store too, **before** the job is switched on
  ([owner-checklist.md](../privacy/owner-checklist.md), item 21). The job does not check that rule.
- **No new copy, no delete.** When the job stops running, the old copies stay until the store's own rule ends them.
- **Copies made before 24 December 2026** have no end note beside them and are never deleted by this code.
  Nor is a copy more than 430 days old, which happens when the job stood still, or the store refused
  to delete, for months.
- **The store's token can then delete.** Whoever steals it can delete the copies. A store with a lock on young files
  (object lock, a retention rule) limits that.

Each backup is checked before it is sealed (integrity, every table's rows, every hash chain), sealed with X-Wing to the
owner's recipient key with its facts in a sealed manifest, pushed, and read back. The owner's secret key alone opens it:
`npm run backup:offsite -- restore --kind ledger|d1 --name <backup> --key <owner.key> --scratch <new file>` refuses a
changed byte, another backup's manifest, another key and a database whose rows or chains are not the manifest's.
Rehearsed on test data: `npm run drill:backup -- record` ([backup-drill.md](../evidence/backup-drill.md)).

## Break-glass

When the maintainer cannot act (ill, away, locked out), someone else must be able to stop payments and keep the data
safe. Today **nobody can**: one person holds every role ([incident-response.md](../compliance/incident-response.md#roles)).

**Owner action:** name a **trusted second person** and give them, sealed and stored apart from the maintainer's own:

| What | Lets them | Where it is kept |
|---|---|---|
| A second Cloudflare account member with the least role that can roll back a deploy and switch a Worker variable | Switch the agents' payouts off (`awx_act` off), roll back a bad deploy | **[owner to fill: where, never in this repository]** |
| A second named platform admin key ([docs/cloud.md](../cloud.md)) | Be the second of the two admins an owner recovery needs | **[owner to fill]** |
| Read access to the Airwallex sandbox (later the production) account | See and freeze payouts at the rail | **[owner to fill]** |
| This document and [docs/runbook.md](../runbook.md) | Know what to do | The repository |

Rules: the envelope is opened only when the maintainer cannot be reached for **[n hours, owner to set]** during an
incident, or with the maintainer's consent; every opening is written in the incident record; credentials are rotated
afterwards. The second person signs a confidentiality undertaking (the
[DPA template](../compliance/templates/dpa.md#4-confidentiality) names the roles with access).

## Drill record

| Date | Drill | RPO measured | RTO measured | Payout twice? | By | Notes |
|---|---|---|---|---|---|---|
| 5 December 2026 | Sealed off-site round trip, both stores, on test data, local (`npm run drill:backup`) | the backup | under a second ([backup-drill.md](../evidence/backup-drill.md), the procedure, not a large store) | not in scope (the payout drill: [restore-drill.md](../evidence/restore-drill.md)) | Claude, for the maintainer | 17 of 17 steps; D1 Time Travel not rehearsed on the account |

## See also

- [slo.md](slo.md): service levels and the external monitor.
- [../cloud.md](../cloud.md#backups-and-restore): the export and import.
- [../runbook.md](../runbook.md): incidents, an Airwallex outage, `npm run reconcile`.
