# Fit test: do the building branches fit together?

A rehearsal of the join, on `claude/fit-test` only. It is not the join itself, and nothing here goes to `main`.

## The real join, in this order

0. `scripts/fit-test/learn.sh`: teaches git how every clash of the rehearsal was solved, so the join solves the same clash
   by itself. Proven in an empty clone: the 16 joins of round 2 in 6 seconds, with no stop and the same tree.
1. `scripts/fit-test/join.sh --matrix`: which branches merge cleanly, alone and in pairs. Changes nothing.
2. `scripts/fit-test/join.sh`: joins every branch that exists, checks and test tools first, then the money path, then the
   looks. Lists of names are united and counts are counted again; at any other clash that is new it stops, and never picks
   a side. `PINNED=1` joins the commits already fetched.
3. `scripts/fit-test/generate.sh`: writes the generated files again. No branch can have these right by itself.
4. `npm ci`, then `npm run typecheck`, `npm run lint`, `npm run knip`, `npm run cloud:typecheck` (after `npm ci` in
   `worker/`), `npx vitest run`, `npm run test:shim`, `npm run test:d1`.
5. `npx tsx scripts/fit-test/day-one.ts <out folder>`: one firm's first day in a browser, with pictures and with what every
   page says. Read it: it judges nothing by itself. Its invoices are random, so walk it more than once.

## Round 1, 24 December 2026

Joined: repo-health, crypto-check, break-it, sentinel-lab, connect-books, pilot-play, homepage-lab. No text clash, alone or
in pairs. No test failed only because of the join: each one that failed also fails on a branch by itself. Seven were stale
generated files, mended here by step 3. Three are left for their own branch, and are still red here:

| Test | Branch | What it needs |
|---|---|---|
| `test/data-classification.test.ts` | connect-books | The new table `erp_runs` in `docs/security/data-classification.md` |
| `test/code-scan.test.ts` | connect-books | A person reviews three fixed dates in `src/auditfile/exampleTwo.ts`, then `npm run code-scan -- --write` |
| `test/page-functions.test.ts` | homepage-lab | No named function inside `page.evaluate` in `scripts/design-lab/measure.ts` |

Pictures: [five pages of one firm that do not agree](round-1/five-pages-one-firm.png) and
[the new pages beside the app](round-1/new-pages-beside-the-app.png).

## Round 2, 24 December 2026

Joined: the 16 branches with work at the first look (commits in the merge messages). None clashes with the base alone, and
no two changed the same money logic. Whole suite, 23,554 tests: 29 red. Three of those are records that step 3 now writes; the rest:

| Test | Branch | What it needs |
|---|---|---|
| `test/data-guard.test.ts` (three) | **only joined**: sealed-out with a2a-next, first-firm, pilot-play | A person judges 22 new columns in `test/data/stored-columns.json`, and the log fields offer, replacement, config, off, rule |
| `test/data-guard.test.ts` (type error, line 51) | sealed-out | `files` in the test's own map |
| `test/cloud-confirm-hold.test.ts`, `test/console-company.test.ts` | sealed-out | Old tests that still ask for the payment's id in a subject, and a company's name in the browser |
| `test/asset-register`, `test/quantum-margin`, `test/cbom`, `test/compliance-gdpr`, `packages/pq-scan` | sealed-out | The new events, crypto and `accountant_keys` in their registers |
| `test/try-events`, `test/ui-engine-events`, `test/docs-charts`, `test/assurance-trace` | take-back | Words for `proposal.withdrawn`; the badge and the trace of the new row in `docs/assurance.md` |
| `test/cloud-admin-passkeys.test.ts` | first-firm | One sign-in now sends two pushes: meant or not? |
| `test/cloud-tenancy-matrix.test.ts` | pilot-play | An id of company B for the two bill-calls routes (tried in a copy: all 8 pass) |
| `test/key-management-policy.test.ts` | a2a-next | `KEY` in `scripts/a2a-guide-check.ts` |
| `test/cloud-once-per-isolate`, `test/compliance-third-parties`, `test/testnet-note` | free-check | A reason for `src/check/worker.ts`; three hosts; one sentence on the check page |
| `test/data-classification`, `test/code-scan` | connect-books (code-scan also sealed-out) | As in round 1; and two network calls in `sealedExportUi.ts` |
| `test/page-functions.test.ts` | homepage-lab | As in round 1 |

Browser walks red only when joined: the sign button ends at 928 px of a 900 px laptop screen (for-everyone adds 52,
thread-look 77), and on a phone Tab reaches the hidden column heads of Suppliers (thread-look's table, for-everyone's check).
Mended here: walks that pressed the first button of the payment card, which is now "Read it to me"; they press the one that
signs. In `pilot-firms` the check "the owner cannot sign it" counted a class the sign button does not have; it counts the
right one now and is red: the owner sees "Set up approval on this device", and the server refuses it.

Pictures: [taken back, a no that opens again, a no that is final](round-2/taken-back-and-two-kinds-of-no.png) and
[the sign card on a phone](round-2/the-sign-card.png).
