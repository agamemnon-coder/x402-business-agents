# Fit test: do the building branches fit together?

A rehearsal of the join, on `claude/fit-test` only. It is not the join itself, and nothing here goes to `main`.

## The real join, in this order

1. `scripts/fit-test/join.sh --matrix`: which branches merge cleanly, alone and in pairs. Changes nothing.
2. `scripts/fit-test/join.sh`: joins every branch that exists, checks and test tools first, then the money path, then the
   looks. It stops at a clash and never picks a side.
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
