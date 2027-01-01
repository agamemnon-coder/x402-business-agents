<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Backup, restore and break-glass

**What is backed up today and what is not, the recovery targets, a restore drill that also checks that no payout is sent twice, and the break-glass access a second person must hold.**

[![Targets, not measured](../assets/badges/RTO~2FRPO-targets~2C_not_measured-46596a.svg)](#targets)&nbsp;[![Restore drills: on test data](../assets/badges/restore_drills-on_test_data-46596a.svg)](#drill-record)&nbsp;[![Test money only](../assets/badges/money-test_only-007f78.svg)](../go-live.md)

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
| **D1** `purser-cloud` (and `purser-try`) | Every company's rows: people, keys, invoices, the ledger, the audit chain, security events | Cloudflare **D1 Time Travel**: restore the whole database to any minute | 30 days on Workers Paid, 7 on Free ([Cloudflare's page](https://developers.cloudflare.com/d1/reference/time-travel/), read 30 November 2026) | Automatic; **never rehearsed**. The account's plan, so the window, is not recorded. **Three tables do not go back with it** (22 December): `tenant_deks`, `sealed_files` and `engine_file_keys` hold the only keys to the companies' files; the script copies them before and puts them back after. Since 24 December nor does **what it keeps of payments** (`filed_payouts`, `awx_act_spend`, `payment_stops`, `approval_key_revocations`, `engine_key_prints`): copied and put back the same way |
| **R2** documents bucket (**none today**: these are in D1, the first row) | Once there is one: invoice documents, e-mails, the engines' vaults, staged exports | **Nothing** would back it up: R2 has no point-in-time restore here and no second copy is made | none | A document is written once under its SHA-256 and never changed, so the risk is deletion, not change. **A gap to close first:** a deleted or lost bucket would not be recoverable |
| **Durable Objects** `CompanyEngine` (SQLite) | Each company's engine: its ledger, approval passkeys, the `company_key` the payout request ids derive from | Cloudflare's **point-in-time recovery** of SQLite-backed objects, per object, through the storage API | 30 days ([Cloudflare's post](https://blog.cloudflare.com/sqlite-in-durable-objects)) | **No code or command uses it yet**: a restore needs a one-off Worker calling the object's bookmark API. Never rehearsed. The owner's own copy takes each engine's file too ([below](#your-own-copy)); **not run live yet** |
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
| **Payments during an outage** | **None sent twice** when a company's engine is restored, on either route. Through Airwallex: the bill's request id comes out the same, and Airwallex holds one transfer per request id. A batch still waiting there for approval holds no transfer yet, so every batch this ledger does not know is read as well, and a bill in one is held for a person, until that batch itself says that it ended unpaid; one that is no longer listed or not found is looked up at Airwallex by a person ([what to do](#a-bill-that-stays-stopped-after-a-restore), [src/payouts/openBatches.ts](../../src/payouts/openBatches.ts)). From the company's own bank there is no bank to refuse the repeat, so Purser asks before it plans and again before it makes the file: Airwallex, under the bill's request id and its next three attempts, when it holds the payee; and D1 (`filed_payouts`, by tenant id), where every file's request id is written before the file is made. Both routes ask D1, and a read that fails is a no ([src/payouts/outside.ts](../../src/payouts/outside.ts), [cloud/src/engine/filedPayouts.ts](../../cloud/src/engine/filedPayouts.ts), `test/cloud-own-bank-restore.test.ts`). **After any restore** (24 December) two more things hold before a payment is planned, filed or sent. An engine writes every file its ledger holds back to D1 when it opens, and answers no bill before it could; the hourly run opens every engine, so a D1 that lost its rows has them again. And D1 keeps a fingerprint of each company's key (`engine_key_prints`): an engine that comes back with another key would make other request ids for the same bills, so it plans and pays nothing until a person has compared its records with the bank ([runbook](../runbook.md#an-engine-that-came-back-with-another-key)). **Not covered**: D1 put back by hand, past `npm run cloud:time-travel`, together with an engine put back to before the same file, with the engine not opened in between; what is written to D1 **while `npm run cloud:time-travel` runs** (a bank file, a stop, a revoked key), between its copy and the restore: it is in neither, and an engine that was already open does not write its files back until it opens again. So switch the platform freeze on before the command and again right after it (the freeze goes back in time too), and lift it only once the Worker is deployed again, which opens every engine anew; and the runner on a company's own machine, which keeps no such register, so a ledger restored there needs a person to compare its bank files with the bank before anything is planned. What goes through Airwallex is looked up there by the payment's own request id before its first send: exactly this payout is taken over, anything else waits for a person, and no answer sends nothing (`test/restored-conversion.test.ts`) | The derived payout request ids (below), Airwallex's one transfer per request id, and the register in D1 |
| **Revoked approval keys** | **Revoked again before the engine acts**, with the key log on or off: every approval key and post-quantum leg the engine holds as revoked is written to D1 (`approval_key_revocations`, by tenant id) after the action that revoked it, and that action answers an error, never success, while D1 does not hold the row (the key is revoked in the engine; the error says the restore safeguard is missing, and a security event is recorded where D1 takes one). When an engine opens, the kept list is read (a D1 that cannot be read fails the open) and each key still active in a restored copy is revoked again, what it signed and has not run goes back, and every owner is told ([cloud/src/keylog/revocations.ts](../../cloud/src/keylog/revocations.ts), `test/engine-restore-revocations.test.ts`, `test/cloud-keylog-revocations.test.ts`). `npm run cloud:time-travel` carries the kept rows over a restore of D1. **Not covered**: a D1 put back by hand to before a revocation, together with its engine; and a revocation whose D1 write failed is in force only in the engine until it is written | The engine's revoked rows, mirrored to D1 |
| **A stop of all payments** | **Stands again before the engine acts**: each stop a person set is written to D1 (`payment_stops`, by tenant id) after the action that set it, and read when an engine opens (a D1 that cannot be read fails the open). A stop lifted in the ledger but not yet in D1 catches up; one lifted in D1 but standing in a restored ledger keeps standing, and takes the passkey again ([cloud/src/engine/stopsKept.ts](../../cloud/src/engine/stopsKept.ts), `test/cloud-person-stop.test.ts`). `npm run cloud:time-travel` carries the kept stops over a restore of D1. **Not covered**: a D1 put back by hand to before the stop, together with an engine restored to before it; and a stop D1 refused to write, until the next action or the next open writes it | The engine's audit rows, mirrored to D1 |

| **Who and what was removed** | **Gets no access back** (25 December). `npm run cloud:time-travel` reads who has access right before the restore (ids and roles only) and ends, right after it, every person, passkey, API key, invite, linked sign-in, passport, deputy, auditor's link, alert and webhook that was not there, and every session. A restore only ever takes access away. A CFO whose passkey is younger than the restore point keeps their place with a passkey that signs nothing, so no owner approves alone because of a restore; they get a new passkey by an invite. A company imported from its backup follows the same rule: where the company still stands, its people of now decide, and elsewhere the import is refused until the operator names who is still there ([cloud/src/accessKept.ts](../../cloud/src/accessKept.ts), `test/cloud-access-after-restore.test.ts`, `test/offsite-backup.test.ts`). An undo of a restore is a restore too: it also ends the access given after the restore point, so those people are invited again (the first restore's `.access` file lists them). **Not covered**: a D1 put back by hand, past that command | A list read before the restore, applied after it |
| **The rule by which invoices are paid by themselves** | **Off, unless it is exactly the one that stood.** One hash of the rule is written to D1 (`self_pay_kept`) after every change and compared when an engine opens: another one, or none, and the rule is switched off in the ledger until the CFO signs it again. The day's number and sum are counted in D1 too (`self_pay_runs`), so a restored engine does not start the day again |
| **A signed payment that was taken back** | **Does not run again.** A payment cancelled in the cancel window, one whose approval stopped counting, or one taken back after the first of two signatures (of two people, or one person's passkey before their security key), is written to D1 (`approvals_ended`, by the SHA-256 of its terms) after the action that ended it, and goes back again when an older engine opens. Its bill then takes a person's signature, also within the limit to pay alone ([cloud/src/engine/approvalsKept.ts](../../cloud/src/engine/approvalsKept.ts)). `npm run cloud:time-travel` carries the rows over a restore of D1 | The engine's rows, mirrored to D1 |
| **A bill a person said no to** | **Is not paid by code alone.** A refused payment, a rejected bill and one closed as paid another way are kept in the same list, by the SHA-256 of the bill's number. An older copy that does not know of the no writes it into its log when it opens, and the bill then takes a person's signature ([src/policy/refusedBefore.ts](../../src/policy/refusedBefore.ts)). By number alone, so another supplier's bill with that number waits for a person there too. On a company's own runner the list is the file beside its keys | The engine's rows, mirrored to D1 |
| **The same on a company's own runner** | A file beside the runner's keys, `ended-access.jsonl`, names every passkey, agent, agent key, token and signed payment that ended, by ledger. A runner only goes forward: one of an older version does not read a line of a kind that came later, and then does not start. It is read when the runner (`npm run relay`) starts, before it does anything, and a runner whose file does not read does not start ([src/ops/endedKept.ts](../../src/ops/endedKept.ts), `test/ended-kept.test.ts`). With Purser Cloud connected the same lines go there too, only ever added to, and a new machine without the file, or with an older one, takes them from there before it starts; when they cannot be read, or do not hold together, the start waits for a person. A machine that asked once starts without the cloud from then on ([src/cloudsync/ended.ts](../../src/cloudsync/ended.ts), `test/ended-kept-cloud.test.ts`). **Not covered**: what ended while the runner was off and never ran again; a runner without Purser Cloud whose keys folder is lost | That file, never in the ledger's backup, and the company's rows in Purser Cloud |

### Before real money

Two ways round the register of files (`filed_payouts`) were open until 24 December. Both are closed, each with a test that
made a second file before (`test/cloud-own-bank-restore.test.ts`, "after any restore"):

1. **The register was not filled again when an engine opened.** Now it is ([cloud/src/engine/filedPayouts.ts](../../cloud/src/engine/filedPayouts.ts), `refill`).
2. **The register did not know which company key its request ids came from.** Now an engine with another key pays nothing
   ([cloud/src/engine/companyKeyKept.ts](../../cloud/src/engine/companyKeyKept.ts)). A company from before this gets its fingerprint
   the first time its engine opens, but only when nothing it ever paid is on record, or when the ledger is the one that paid:
   its audit log starts as the copy in D1 does, or it holds a request id kept there. Otherwise it is refused and nothing is learned.
   That proof has to be there before the engine comes. A refused engine writes none of its files, audit rows or archive documents under the
   company's name, and hands out no bank file: its own rows would vouch for it the next time, and they may be another company's.
   The same goes for the stop, the frozen suppliers and the revoked keys it held when it was first refused: they stand in that engine, but are
   not written to D1 under this company until its key is accepted, and neither are its approval keys and its audit
   checkpoints: the key log and the checkpoints go on inside that engine, but no owner is told of them and no anchor is written ([cloud/src/engine/heldAtOpen.ts](../../cloud/src/engine/heldAtOpen.ts)).
   What Purser Cloud holds for the company is still put into the engine, and a stop or a revoked key a person makes in it is written, at the next open too when D1 refused it.

Still to do before the first real IBAN: a restore of both stores, rehearsed on the account. What is written here is tested
on test data only.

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

### The whole rehearsal

`npm run drill:whole` does a whole restore in one go, on made-up data, in seconds and with no network
([src/ops/restoreRehearsal.ts](../../src/ops/restoreRehearsal.ts), `test/restore-rehearsal.test.ts`). A company with 5,000 paid bills copies itself
as it does at night, is lost, and is put back from that copy. Then it says, each as passed or failed:

1. the copy opens with the owner's key, and every row and the audit chain are as they were sealed;
2. bill by bill, what the ledger says is paid is what the bank paid. One bill lost, changed or doubled fails it. What was
   paid after the copy is named: look at those first, and pay nothing before;
3. who lost access after the copy gets none back;
4. a payment that was cut off is finished with one transfer, never two;
5. how old the copy was and how long it took, beside the targets above, with the commit and the versions.

`-- --record <file.json>` keeps the answer. `-- --database purser-drill` adds the platform's own restore to a minute, on that scratch
database; `purser-cloud` and `purser-try` are refused before anything runs. A copy of last night is hours old, so the one-hour
target rests on the platform's restore, not on the copy. The time of a real restore also holds what a person does.

### A bill that stays stopped after a restore

Purser may say of a bill that it "is in batch ... at Airwallex, which is not in these records", or "may have been paid" in one. It sends nothing for that bill until
that batch itself says that it ended unpaid. What to do:

1. Look up the batch in Airwallex by the number in the message.
2. **It was cancelled or failed there:** cancel this payment and pay the bill again, with a new signature. Purser asks the batch once more and then goes on.
3. **It paid the bill, or it still may:** do not pay it again. Once it is paid, cancel the payment, or the batch it was signed in, and close the bill with "Already paid another way?". Purser cannot always
   cancel: a payment that may be at the bank stays as it is. Its bill can be closed like that once its signed time is over and nothing of it runs. An owner or a clerk does it, and it
   pays nothing.
4. **You cannot find the batch:** Purser does not pay this bill any more, also not in a file for your own bank. Pay it yourself if it is still owed, after you are sure that it was not
   paid, and close it in the same way. This is also so for a draft that somebody deleted at Airwallex: Airwallex then answers that there is no such batch. Everything that was signed
   together with a bill of that batch waits too, because nobody can see what else was in it: cancel that payment, pay those bills yourself if they are still owed, and close them in the same way.
5. **Purser says that the batch "could not be read in full":** it names the batch and why: Airwallex showed fewer lines than the batch has, did not say how many it has, gave an error, or did not let Purser see
   it. Nothing is sent. Try again in a few minutes. If it stays like this, open that batch at Airwallex. Is the bill in it? Do not pay it again. Is it not? Cancel the payment and pay the bill from your own bank.

Good to know:

- After you close a bill like that, Purser still looks for its payment each hour, and says beside the bill that it may have paid it too. Look at the bank whether it was paid twice.
- "Open it again" puts the bill through every check, and it stops again for as long as the batch is not seen to have ended.
- What Purser reads in such a batch counts for every bill in it, also for one that nobody asked about yet. If it is the very batch you signed, sent before the restore, the
  whole batch waits, and none of its lines is paid on its own.
- A line that failed in a batch that is still a draft at Airwallex counts as open: somebody can put it right and submit that draft.
- Purser does not read such a batch again by itself. It asks when somebody tries the payment, so the message can be older than what Airwallex shows.
- Until 1 January 2027 Purser took a batch that was not listed any more for one that had ended. That counts no longer: such a bill is asked about again at its next payment, and may read "may have been
  paid" until then.

## Off-site sealed backups

Since 5 December (`src/ops/offsiteBackup.ts`; [runbook.md](../runbook.md#recovery)):

| Store | Command | Where it goes |
|---|---|---|
| The runner's ledger | `npm run backup:offsite -- ledger --to <owner.pub>` (the runner's scheduler, nightly) | The second location: `PURSER_BACKUP_DEST` (https PUT/GET) or `--dest dir:<path>` outside any repository |
| Purser Cloud's D1 (purser-cloud and purser-try, a job each) | `offsite-backup.yml`, nightly, on `main` only: `wrangler d1 export` with the Cloudflare token alone, then `npm run backup:offsite -- d1` without it | The same |
| D1 in place, to a minute | `npm run cloud:time-travel -- restore …` (the undo bookmark first; production only with `--confirm <name>` and `--keys-file <new file>`: `tenant_deks`, `sealed_files` and `engine_file_keys` are copied there first and put back after; delete the file once the restore is checked) | Cloudflare's Time Travel window |

**How long.** The nightly job writes a new copy every night. That is a sealed off-site copy of everything in the database,
people who were erased since included. Purser's code never deletes it: the store takes PUT and GET only. So the store the owner picks
needs its own rule that deletes a copy after 30 days, set **before** the job is switched on
([owner-checklist.md](../privacy/owner-checklist.md), item 21). The job does not check that rule.

Each backup is checked before it is sealed (integrity, every table's rows, every hash chain), sealed with X-Wing to the
owner's recipient key with its facts in a sealed manifest, pushed, and read back. The owner's secret key alone opens it:
`npm run backup:offsite -- restore --kind ledger|d1 --name <backup> --key <owner.key> --scratch <new file>` refuses a
changed byte, another backup's manifest, another key and a database whose rows or chains are not the manifest's.
Rehearsed on test data: `npm run drill:backup -- record` ([backup-drill.md](../evidence/backup-drill.md)).

### Copies nobody can replace

A copy that the machine it came from can also delete is gone with that machine. So each backup says which kind its
destination is, tried and not assumed: after the push `npm run backup:offsite` writes a small object of its own there and
tries, with the same token, to replace and to delete it. Only a destination where the first bytes still stand afterwards
counts as locked (`src/ops/offsiteBackup.ts` `lockOf`, `test/offsite-backup-lock.test.ts`).

| Setting | What it does |
|---|---|
| `PURSER_BACKUP_LOCK_DAYS` | Each copy is sent with S3's object lock (mode COMPLIANCE) for so many days: nobody replaces or deletes it before, the bucket's owner included. The bucket has to be made with object lock |
| `PURSER_BACKUP_LOCK` | `required`: a destination where the test object could be replaced or deleted fails the run (exit 1), although the copy was made |
| `PURSER_BACKUP_MAX_AGE_HOURS` | 48 by default: once the last copy that was read back whole is older, the runner's health raises `offsite_copy_old` (`src/ops/backupFreshness.ts`) |

## Your own copy

Since 24 December the owner can take a copy of everything Purser Cloud holds, on their own computer, without a route of
Purser's: the database and every company's engine, from the exports Cloudflare itself gives
([src/ops/platformCopy.ts](../../src/ops/platformCopy.ts)). **Not run live yet**: it is tested against a stand-in of Cloudflare's two programs
(`test/platform-copy.test.ts`), so the first real run is a rehearsal to watch.

**Once.** Make two pairs of keys in a folder of your own (under your user folder, where no other user of the computer looks) and put a copy of each `.key` file on two USB sticks
kept in two places **before** the first copy is taken. Without `recipient.key` no copy opens again, and nobody can help.

```powershell
mkdir $HOME\purser-keys
npm.cmd run export-sealed -- keygen --out $HOME\purser-keys
npm.cmd run backup:offsite -- signing-keygen --out $HOME\purser-keys
npm.cmd install --prefix $HOME\purser-tools cf@1.4.0
```

**Take one**, signed in to Cloudflare as the owner (`CLOUDFLARE_API_TOKEN` in that window, or both programs' own sign-in):

```powershell
npm.cmd run copy:take -- --to $HOME\purser-keys\recipient.pub --signing-key $HOME\purser-keys\backup-signing.key --cf $HOME\purser-tools\node_modules\cf --out E:\purser-copies
npm.cmd run copy:check -- --from E:\purser-copies --key $HOME\purser-keys\recipient.key --signer-pub $HOME\purser-keys\backup-signing.pub.json
```

In PowerShell it is `npm.cmd`, not `npm`: npm's own PowerShell script drops the `--`, and every option with it. On a Mac or
Linux it is `npm`. `--database purser-try` takes the demo's.

- **`copy:take`** checks each part (whole, every row counted, every hash chain, and whose engine it is), seals it to your
  public key, signs it, writes it to the folder and reads it back. A part it could not take is named: "NOT COMPLETE", and
  the command ends with code 1. An export the platform marks incomplete counts as not taken.
- **`copy:check`** opens every part with your key, in memory, counts it again and compares. It writes nothing to disk. It
  proves that the copy was **read back and checked**, not that a company was put back from it.
- While `copy:take` runs, **the plain data is on that computer** for a moment, in a private temporary folder: use one with
  its disk encrypted (BitLocker, FileVault). Each plain file is deleted as soon as it is sealed, also after a failure. A run
  that was killed can leave the folder; the next one refuses and says which to delete.
- Cloudflare says a database answers no question while it is exported, and that **an engine's newest writes can be missing**
  from its export. So the database is taken first, and an engine with fewer audit rows than the database knows is named.
- **Each company has a key of its own** (since 25 December, [src/ops/copyKeys.ts](../../src/ops/copyKeys.ts)). `copy:take`
  makes it the first time and keeps it in `company-keys` beside your own key (`--company-keys` for another folder), sealed to
  your key. Without that folder no engine opens: keep it on the same two USB sticks as your `.key` files, copied again after
  a run that added a company. Never beside the copies: the command refuses that. A new key of your own needs a new folder:
  `copy:take` refuses the old one, and the old folder and key stay as long as the older copies do.
- **When a company was deleted** in Purser Cloud: `npm.cmd run copy:forget -- --company <id> --company-keys
  $HOME\purser-keys\company-keys --from E:\purser-copies --signing-key $HOME\purser-keys\backup-signing.key`. It destroys
  that company's key, on every stick where you keep the folder (run it on each). Its engine then opens in no copy, also not
  for you, and there is no way back. Only a copy from before 25 December 2026, sealed to your own key, still opens: the
  command names those in the folder you give, and you delete them. It prints a proof to write down on the Companies page, and names the copies of the
  database: those still hold the company's rows, so take a new copy, check it, and delete the ones from before that day.
  A solid-state disk can keep old cells of a deleted file: keep the folder on an encrypted disk.
- **What it does not hold**: the Worker's secrets. Fields and files that Purser keeps encrypted stay encrypted in the copy,
  and open only with `OAUTH_TOKEN_KEY` ([key-management.md](../security/key-management.md)). There is no R2 bucket today; if one is added, the copy names it as missing.
- **What is not built**: putting an engine back into Purser Cloud from this copy.

### Each engine's own nightly copy

Since 26 December each company's engine can make a sealed copy of itself every night, from its own alarm, with nobody at a
computer ([cloud/src/engine/nightlyCopy.ts](../../cloud/src/engine/nightlyCopy.ts), `test/engine-nightly-copy.test.ts`). It is **off until its place is set**, and it has
not run live.

- **How.** After everything a payment needs, the ledger is read in one step, so no payment is half in it. It is sealed to
  your public key, signed, and put in your bucket. Purser cannot open it: it has the public half only. The key it sends
  with should only be able to add files; it never writes over one.
- **Set it** with one Worker secret, `PURSER_NIGHTLY_COPY`, as JSON: `worker` (`purser-cloud`), `to` (the text of
  `recipient.pub`), `signing_seed` (32 random bytes in base64url, a pair of its own), `endpoint`, `bucket`, `prefix`, `region`,
  `access_key_id`, `secret_access_key`, and `lock_days` (1 to 55) where the bucket has object lock. Half of it is refused
  and said in the log by the field's name, never by its value.
- **When.** Between one and four at night (UTC), each company at its own minute. A night on which nothing changed makes no
  new copy, but once a week it does. A filed document goes in files of its own, again after a month.
- **When it fails** no payment waits for it: it is tried again, later each time, at most hourly. Three nights without a
  copy are an alarm of the platform, once a day.
- **Give the bucket a rule that deletes everything older than two months.** What a company that left had then goes too.
  Purser cannot delete there. These copies are sealed to your own key, so `copy:forget` does not close them.
- **Check them**, with the bucket's files in a folder: `npm.cmd run copy:nightly -- --from E:\nightly --key
  $HOME\purser-keys\recipient.key --signer-pub $HOME\purser-keys\nightly-signing.pub.json --company <id>`. It opens the newest
  copy in memory, counts everything again and brings the documents beside it. It ends with 1 when a copy is older than eight
  days (a quiet week has one), changed, or lacks a document.
- **What it does not hold**: the database (take that with `copy:take`), the Worker's secrets, and a ledger of more than 16 MB
  of text, which is refused and said. The test opens the engine again on such a copy: its chains hold, and the bill that
  was paid stays paid. Putting one back into Purser Cloud is not built.

## A copy of the code

The repository itself, with every branch, tag and commit, in one sealed file of the owner's: if the account that hosts it is
lost or locked, the code is not. In a clone that has everything (`git fetch --all --tags`):

```sh
npm run repo:copy -- <folder outside any repository> --to <recipient.pub>
npm run repo:copy -- check <the same folder> --key <recipient.key> --signer-pub <backup-signing.pub.json>
```

The first command seals it to the owner's key and signs it as the off-site copies are, with the key in
`PURSER_BACKUP_SIGNING_KEY_FILE`. The second proves it: it opens the newest copy, lets git verify it, makes a repository from
it and compares every branch and tag with the list inside; with `--out <new folder>` it keeps that repository. A copy counts
once it was checked. A changed byte, a missing branch, another signer and a clone with only part of the history are refused
([test/repo-copy.test.ts](../../test/repo-copy.test.ts)).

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
