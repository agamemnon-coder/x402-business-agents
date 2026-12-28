# Purser Pilot

Where the pilot stands, on the Workstation (`src/pilot.ts`, `ui/pilot.js`, app `pilot`, call `pilot.status`).

| What | Read from | Shown as |
| --- | --- | --- |
| Acceptance A1 to A7 | `docs/pilot/acceptance-record.json`, written by `npm run pilot:acceptance` (the commit, the time, each test's verdict and the tests that hold it) | A ring of seven, a card per test with what it proves and its tests. One failing row makes it FAIL; a record older than a week is marked stale; a missing or malformed record is NO RECORD, never a pass |
| Onboarding | `docs/pilot/onboarding-checklist.md` | The eleven steps with who does each; steps 1, 2, 9 and 10 are ticked by hand, the rest come from Purser Cloud's records (`GET /v1/pilot/progress`), read with the sealed connector key (`mergeProgress`): done, open with the records it lacks, or not known when Cloud did not answer; this machine does not read |
| Rollback | `docs/pilot/acceptance-and-rollback.md` | The four steps: emergency stop, export, offboarding, the company's books stay its own |

"Print / PDF: pilot report" makes the same as a briefing (Purser Print, [PRINT.md](PRINT.md)). The record is the
product's half; the company's own run on its sandbox, recorded in its audit log, is what the sign-off names.
Test: `test/purser-os-pilot.test.ts`.
