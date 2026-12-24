# The deletion drill

**Passed on 2026-12-24**, on a local copy of Purser Cloud with three made-up companies. Made by
`npm run drill:deletion -- record` ([src/ops/deletionDrill.ts](../../src/ops/deletionDrill.ts)); counts only. The same
numbers for a machine: [deletion-drill.json](deletion-drill.json).

| Company | Rows before | Files before | Rows after | Files after |
|---|---|---|---|---|
| Left | 121 | 87 | 0 | 0 |
| Left, under a legal hold | 122 | 87 | 122 | 87 |
| Stayed | 124 | 87 | 124 | 87 |

Rows are counted in the 111 tables that name a company; it had rows in 17 of them. Not counted, because it stays on purpose:

- `tenants`: its closed address, so no other company ever gets it; the name reads [purged]
- `erasures`: the record of the deletion itself
- `pilot_agreement`: the contract: to 31 December of its seventh year
- `security_log`: the platform's security log: a year

Nor are one-time sign-in questions (`challenges`) before the purge: the job drops spent ones in every company.

| Step | Result | Detail |
|---|---|---|
| each company has rows and stored files | pass | leaves: 121 rows, 87 files; held: 122 rows, 87 files; stays: 124 rows, 87 files |
| a stored file of the leaving company opens before it is purged | pass | 1 file read |
| a day before the 30 days end, nothing is deleted | pass | 0 companies purged |
| after the 30 days the job purges the company that left, and no other | pass | 1 company purged |
| no row and no file of it is left, but the four kinds of row kept on purpose | pass | 0 rows, 0 files |
| the company under a legal hold is whole | pass | 122 rows, 87 files |
| the company that stayed is whole | pass | 124 rows, 87 files |
| its encrypted files put back alone, without the database: they do not open, their key went with its rows | pass | refused: FileUnopenable |

Not shown by this drill:

- A restore of the whole database, possible up to 30 days back: it brings the documents and their keys back together, so they open again. The company must then be purged again.
- That the daily job ran on the hosted service: its own log line (retention_run) shows that, on the day it is read.
- Copies in a backup kept elsewhere: Purser deletes none there.
- The tables in which the company that left had no row: that each of those is purged too is held by test/privacy-coverage.test.ts.
- What a sub-processor keeps of its own.
