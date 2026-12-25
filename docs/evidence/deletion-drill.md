# The deletion drill

**Passed on 2026-12-25**, on a local copy of Purser Cloud with three made-up companies. Made by
`npm run drill:deletion -- record` ([src/ops/deletionDrill.ts](../../src/ops/deletionDrill.ts)); counts only. The same
numbers for a machine: [deletion-drill.json](deletion-drill.json).

| Company | Rows before | Files before | Rows after | Files after |
|---|---|---|---|---|
| Left | 127 | 92 | 0 | 0 |
| Left, under a legal hold | 128 | 92 | 128 | 92 |
| Stayed | 130 | 92 | 130 | 92 |

Rows are counted in the 116 tables that name a company; it had rows in 19 of them. Not counted, because it stays on purpose:

- `tenants`: its closed address, so no other company ever gets it; the name reads [purged]
- `erasures`: the record of the deletion itself
- `pilot_agreement`: the contract: to 31 December of its seventh year
- `pilot_agreement_texts`: the hashes of that contract's texts: they go with it
- `security_log`: the platform's security log: a year

Nor are one-time sign-in questions (`challenges`) before the purge: the job drops spent ones in every company.

| Step | Result | Detail |
|---|---|---|
| each company has rows and stored files | pass | leaves: 127 rows, 92 files; held: 128 rows, 92 files; stays: 130 rows, 92 files |
| a stored file of the leaving company opens before it is purged | pass | 1 file read |
| a day before the 30 days end, nothing is deleted | pass | 0 companies purged |
| after the 30 days the job purges the company that left, and no other | pass | 1 company purged |
| no row and no file of it is left, but the five kinds of row kept on purpose | pass | 0 rows, 0 files |
| the company under a legal hold is whole | pass | 128 rows, 92 files |
| the company that stayed is whole | pass | 130 rows, 92 files |
| its encrypted files put back alone, without the database: they do not open, their key went with its rows | pass | refused: FileUnopenable |

Not shown by this drill:

- A restore of the whole database, possible up to 30 days back: it brings the documents and their keys back together, so they open again. The company must then be purged again.
- That the daily job ran on the hosted service: its own log line (retention_run) shows that, on the day it is read.
- Copies in a backup kept elsewhere: Purser deletes none there.
- The tables in which the company that left had no row: that each of those is purged too is held by test/privacy-coverage.test.ts.
- What a sub-processor keeps of its own.
