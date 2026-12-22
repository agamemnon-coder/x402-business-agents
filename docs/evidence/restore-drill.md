# Restore drill: 2026-12-22

`npm run drill:restore -- record`, run on 2026-12-22 17:10 UTC. Code `601f77f185bc`; Node v22.23.5 on linux x64. The machine-readable record is [restore-drill.json](restore-drill.json); the procedure is in [runbook.md](../runbook.md#restore-drill).

**PASS: 12 of 12 steps passed.**

## Measured

| | |
|---|---|
| Backup (ledger, -wal and checkpoint file copied, runner stopped) | 1.15 ms, 1056497 bytes in 2 files |
| Files copied back | 0.61 ms |
| Ledger opened by a fresh process | 3.57 ms |
| Hash chain and signed checkpoints verified | 22.8 ms |
| **Ready to pay** (files gone to a verified ledger) | **26.99 ms** |
| Payments settled with Airwallex (one re-run, one re-planned, both adopted) | 153.43 ms |
| **RTO** (files gone to every payment settled) | **204.69 ms** |
| Recovery point | the backup: 16 audit rows written after it were lost; the money they recorded was recovered from Airwallex by the derived request ids (2 adopted, 0 created) |

These are a small demo company's numbers on one machine: they measure the procedure, not a large ledger. The person's time (noticing, deciding to restore, accepting the restore against the outside checkpoints) is not in them.

## Steps

| Step | What | Result | Detail |
|---|---|---|---|
| `company.before_backup` | a demo company with a payment made and one planned and approved | pass | SLL-2026-11 paid (transfer tr_4); BTX-2026-11 approved, not yet paid, request id 30c32021-820a-5291-9d95-e2230ee381e5 |
| `backup.taken` | the ledger and its checkpoint file copied while the runner is stopped | pass | ledger.sqlite (1011712 bytes), ledger.sqlite.checkpoints.jsonl (44785 bytes) in 1.15 ms |
| `company.after_backup` | the runner ran on after the backup: one payment made from the plan in the backup, one planned and paid; a customer paid in | pass | BTX-2026-11 and BTX-2026-12 paid; EUR 3700.00 came in from a customer; Airwallex holds 3 transfers; the ledger has 37 audit rows (16 since the backup), 12 checkpoint lines |
| `disaster` | the ledger, its -wal and its checkpoint file deleted | pass | nothing of the company is left on the runner |
| `restore.chain` | the restored ledger's hash chain is whole from its genesis | pass | 21 audit rows, head 5229b9dced035262… |
| `restore.checkpoints` | the restored ledger matches its signed checkpoints (npm run verify-audit's check, the key pinned) | pass | 4 checkpoint(s); latest 4 covers 14 rows, key 0552c3b7d1e71817 |
| `restore.seen_from_outside` | against the checkpoints kept outside since, the restored ledger shows as older than the latest one: a restore is never silent | pass | replay: the ledger is behind what was signed after the backup, as it must be; a person accepts the restore (docs/runbook.md, "The audit log does not match its checkpoint") |
| `pay.planned_before_backup` | BTX-2026-11, planned and approved before the backup and paid after it, is not paid twice | pass | the restored ledger ran its approved plan under the same request id 30c32021-820a-5291-9d95-e2230ee381e5; Airwallex answered duplicate_request_id and the ledger adopted transfer tr_5; Airwallex still holds 3 transfers |
| `pay.planned_after_backup` | BTX-2026-12, planned and paid after the backup, planned again from its document, is not paid twice | pass | planned again under the same request id 2a1e2ad7-2f16-5a05-9b9d-1116386121db; adopted transfer tr_6 |
| `pay.reconciled` | the restored ledger and Airwallex agree, transfer for transfer | pass | 3 paid in the ledger, 3 at Airwallex; 0 transfers created, 2 adopted after the restore |
| `restore.chain_after` | the hash chain is whole after the payments settled | pass | 33 audit rows |
| `rto` | recovery time measured: from the files gone to a verified ledger, and to every payment settled with Airwallex | pass | ready to pay after 26.99 ms (restore 0.61, open 3.57, verify 22.8); every payment settled after 204.69 ms |

## Simulated, and how

- Airwallex is the repository's stand-in (src/redteam/airwallex.ts), answering a repeated request id as the live sandbox did on 20 November (400 duplicate_request_id, docs/runs/2026-11-20-airwallex-replay.md). It lives outside the company's files, as Airwallex does: the disaster does not touch it.
- The customer's payment that comes in after the backup raises the stand-in's EUR balance directly (its own deposits are in USD).
- The CFO's passkey is a labelled software passkey the drill enrols in its own ledger, no person's Face ID; the drill is about the ledger, not the signature.
- The backup is the runbook's: the ledger file with its -wal and the signed checkpoint file beside it, copied while the runner is stopped (the database closed). The disaster deletes all three. A fresh runner process opens the restored files (the checkpointer's memory of the old process is cleared, as a restart clears it).
- The checkpoint key is a fresh Ed25519 key made in a temporary directory outside the repository and deleted at the end with every file of the drill; only its key id is in this record.

## Found by this drill

- An approved plan that **converts currency** (USD to EUR before the payout), restored from a backup taken before it ran and run again, stops at the conversion: its conversion request id is in the signed terms, Airwallex refuses the repeat, and the executor looks a conversion up by its request id only when its own saga step was recorded as begun (`src/executors/invoicePayment.ts`, step 1), which a ledger from before the run does not hold. Nothing is paid or converted twice (it fails closed), but the payout does not adopt its transfer by itself: a person reconciles it (`npm run reconcile`). The drill's company pays from free euros so that the payout path, which does adopt, is what is measured. Left for the executor's owners: looking the conversion up by its request id on the first attempt too.

## Not in this drill

- Purser Cloud's D1 database: a company's export and `importTenant` are tested on SQLite and local D1 (`test/cloud-restore.test.ts`, `npm run test:d1`), and D1 Time Travel is not rehearsed (no Cloudflare account was used).
- A live Airwallex account: the duplicate answer is the one the live sandbox gave on 20 November.
