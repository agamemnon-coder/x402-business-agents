# Purser Cloud soak and load, a local run (2026-12-25)

Made by `npm run cloud:soak` ([scripts/cloud-soak.ts](../../scripts/cloud-soak.ts), [test/support/cloudSoak.ts](../../test/support/cloudSoak.ts)); the record: [2026-12-25-cloud-load.json](2026-12-25-cloud-load.json).

> [!IMPORTANT]
> **A local run, not a measurement of the hosted service.** The Worker's own request handler and engine ran in one Node
> process over SQLite in memory, with the stand-in bank and virtual passkeys: no network, no Cloudflare, no D1, no model,
> test money. The times below hold for this machine (4 cores, 16 GB, Node v22.23.5), which was busy with other work.

## What was asked

25 companies at once, 8 invoices each per round, 1 round in 125 seconds: 200 invoices, 2,525 requests.
Two of everything at the same moment: the same file, the same payment, the same signature, the same payment tried again,
the same sync. For every payment another company asked for it by its number, and tried to sign it (600 requests).

## What the records say after it

| Question | Answer |
|---|---|
| Invoices handed in, kept once each | 200 |
| Signed and answered as paid | 200 |
| Signed and refused before the bank was asked | 0 |
| Transfers the bank was asked for, by the bank's own list | 200 |
| Faults: paid twice, another company's row, a chain that does not verify, an answer of 5xx | **0** |
| Rounds after which all of it was checked | 1 of 1 |

The second of two was answered so: the same payment: 409 (200); the same signature: already (200); a payment tried again: 400 (400).
Answers by status: 200: 1,851, 400: 400, 404: 74, 409: 200.

## Whether it slows down or grows

| Round | Paid | Seconds | Processor time per paid invoice | Heap | Memory of the process |
|---|---|---|---|---|---|
| 1 | 200 | 116.2 | 286 ms | 169 MB | 1136 MB |

One paid invoice, with its 13 requests, took 286 ms of processor in the first round and 286 ms in the last. Every company's engine, its documents and the database live in
this one process, so memory grows with what is kept; hosted, each company has an engine and storage of its own.

## Time per route, in milliseconds, under this load

| Route | Requests | p50 | p95 | Longest |
|---|---|---|---|---|
| `POST /v1/engine/proposals/{id}/approve` | 600 | 8062 | 16930 | 24848 |
| `POST /v1/engine/documents` | 400 | 6067 | 10146 | 11617 |
| `POST /v1/engine/invoices/{id}/pay` | 400 | 3481 | 4621 | 6502 |
| `POST /v1/engine/proposals/{id}/retry` | 400 | 488 | 1218 | 1562 |
| `GET /v1/engine/invoices` | 200 | 727 | 2271 | 2484 |
| `GET /v1/engine/proposals/{id}` | 200 | 1681 | 2635 | 2676 |
| `GET /v1/engine/invoices/{id}/booking` | 200 | 1685 | 2644 | 2679 |
| `POST /v1/engine/sync` | 50 | 4033 | 4362 | 4366 |
| `POST /v1/company` | 25 | 8 | 20 | 23 |
| `POST /v1/engine/passkey/start` | 25 | 71 | 122 | 1869 |
| `POST /v1/engine/passkey/finish` | 25 | 20 | 76 | 190 |

## What one paid invoice leaves behind

Rows in the hosted copy: invoices 200 (1.0 per paid invoice), transactions 200 (1.0 per paid invoice), documents 200 (1.0 per paid invoice), ledger_entries 650 (3.3 per paid invoice), audit_rows 3,500 (17.5 per paid invoice), object_history 99 (0.5 per paid invoice).
The database came to 5,708 KB, 29 KB per paid invoice, documents not counted.
