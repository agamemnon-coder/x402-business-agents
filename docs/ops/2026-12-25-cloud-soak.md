# Purser Cloud soak and load, a local run (2026-12-25)

Made by `npm run cloud:soak` ([scripts/cloud-soak.ts](../../scripts/cloud-soak.ts), [test/support/cloudSoak.ts](../../test/support/cloudSoak.ts)); the record: [2026-12-25-cloud-soak.json](2026-12-25-cloud-soak.json).

> [!IMPORTANT]
> **A local run, not a measurement of the hosted service.** The Worker's own request handler and engine ran in one Node
> process over SQLite in memory, with the stand-in bank and virtual passkeys: no network, no Cloudflare, no D1, no model,
> test money. The times below hold for this machine (4 cores, 16 GB, Node v22.23.5), which was busy with other work.

## What was asked

3 companies at once, 10 invoices each per round, 16 rounds in 1247 seconds: 480 invoices, 5,865 requests.
Two of everything at the same moment: the same file, the same payment, the same signature, the same payment tried again,
the same sync. For every payment another company asked for it by its number, and tried to sign it (1,440 requests).

## What the records say after it

| Question | Answer |
|---|---|
| Invoices handed in, kept once each | 480 |
| Signed and answered as paid | 474 |
| Refused before the bank was asked, because the company keeps a floor of money | 6: "EUR would now drop under its floor, commitments and payouts under way; a new proposal is needed" |
| Transfers the bank was asked for, by the bank's own list | 474 |
| Faults: paid twice, another company's row, a chain that does not verify, an answer of 5xx | **0** |
| Rounds after which all of it was checked | 16 of 16 |

The second of two was answered so: the same payment: 409 (480); the same signature: already (480); a payment tried again: 400 (960).
Answers by status: 200: 4,135, 400: 960, 404: 290, 409: 480.

## Whether it slows down or grows

| Round | Paid | Seconds | Processor time per paid invoice | Heap | Memory of the process |
|---|---|---|---|---|---|
| 1 | 30 | 19.6 | 336 ms | 163 MB | 463 MB |
| 2 | 30 | 23.0 | 354 ms | 165 MB | 496 MB |
| 3 | 30 | 24.0 | 377 ms | 166 MB | 519 MB |
| 4 | 30 | 30.1 | 519 ms | 167 MB | 652 MB |
| 7 | 24 | 60.0 | 968 ms | 163 MB | 710 MB |
| 10 | 30 | 97.4 | 1347 ms | 165 MB | 978 MB |
| 13 | 30 | 118.9 | 1687 ms | 166 MB | 1130 MB |
| 14 | 30 | 139.8 | 1847 ms | 166 MB | 1130 MB |
| 15 | 30 | 132.2 | 1934 ms | 166 MB | 1118 MB |
| 16 | 30 | 145.0 | 2011 ms | 166 MB | 747 MB |

One paid invoice, with its 12 requests, took 336 ms of processor in the first round and 2011 ms in the last. Every company's engine, its documents and the database live in
this one process, so memory grows with what is kept; hosted, each company has an engine and storage of its own.

## Time per route, in milliseconds, under this load

| Route | Requests | p50 | p95 | Longest |
|---|---|---|---|---|
| `POST /v1/engine/proposals/{id}/approve` | 1,440 | 3428 | 11997 | 31458 |
| `POST /v1/engine/documents` | 960 | 2039 | 6374 | 14172 |
| `POST /v1/engine/invoices/{id}/pay` | 960 | 1248 | 4145 | 14548 |
| `POST /v1/engine/proposals/{id}/retry` | 960 | 74 | 333 | 1593 |
| `GET /v1/engine/invoices` | 480 | 687 | 2493 | 4436 |
| `GET /v1/engine/proposals/{id}` | 480 | 765 | 3407 | 5483 |
| `GET /v1/engine/invoices/{id}/booking` | 480 | 768 | 3414 | 5493 |
| `POST /v1/engine/sync` | 96 | 3376 | 8775 | 11711 |
| `POST /v1/company` | 3 | 11 | 22 | 22 |
| `POST /v1/engine/passkey/start` | 3 | 110 | 1847 | 1847 |
| `POST /v1/engine/passkey/finish` | 3 | 59 | 89 | 89 |

## What one paid invoice leaves behind

Rows in the hosted copy: invoices 480 (1.0 per paid invoice), transactions 1,032 (2.2 per paid invoice), documents 480 (1.0 per paid invoice), ledger_entries 1,992 (4.2 per paid invoice), audit_rows 8,040 (17.0 per paid invoice), object_history 238 (0.5 per paid invoice).
The database came to 12,664 KB, 27 KB per paid invoice, documents not counted.
