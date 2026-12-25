# How fast the portal is, and how that was measured

Purser Cloud's portal in Chromium, before and after it was cut into parts ([portal-parts.md](portal-parts.md)). Test data
only, on one development machine, 24 December 2026; the record: [evidence/portal-speed.json](evidence/portal-speed.json).
These are laboratory figures: they compare two versions, they do not say what one person's phone will show.

| | Slow phone, before | after | Office laptop, before | after |
|---|---|---|---|---|
| First visit: first and largest paint | 4,220 ms | 2,132 ms | 868 ms | 448 ms |
| First visit: Home stands and can be used | 5,288 ms | 3,225 ms | 1,126 ms | 789 ms |
| Next visit: first and largest paint | 3,924 ms | 656 ms | 800 ms | 232 ms |
| Next visit: Home stands and can be used | 4,836 ms | 1,874 ms | 1,037 ms | 536 ms |
| First visit: long tasks, together | 1,221 ms | 547 ms | 187 ms | 84 ms |
| Page, script and css on the wire: first visit | 655,060 B | 272,460 B | the same | the same |
| Page, script and css on the wire: next visit | 655,059 B | 20,868 B | the same | the same |
| Requests: first visit, next visit | 16, 13 | 26, 13 | the same | the same |
| 1,000 invoices: first rows | 235 ms | 495 ms | 84 ms | 142 ms |
| 1,000 invoices: all of them asked for | 6,181 ms | 2,578 ms | 2,111 ms | 756 ms |
| 1,000 invoices: a letter typed in the search | 892 ms | 118 ms | 214 ms | 44 ms |
| 1,000 invoices: the search cleared | 3,005 ms | 136 ms | 527 ms | 41 ms |
| 1,000 invoices: the last row in the page after that | 3,010 ms | 5,067 ms | 528 ms | 603 ms |
| The owner's Settings, first click | 1,884 ms | 1,024 ms | 558 ms | 298 ms |
| Memory (heap) after 30 minutes | 4.4 MB | 4.0 MB | 4.1 MB | 3.7 MB |

**What got slower.** The first click on a screen fetches its files: on the phone mostly 150 to 400 ms more (Invoices 238 to
464 ms, Books 64 to 466 ms), on the laptop mostly 50 to 90 ms; the second click is as before. A link pointed at, focused or
touched asks for them ahead, which these clicks do not show. The last row of a very long list comes in later on a phone, in
the background, while the page can be used.

**A Worker just started** cuts the page once, about 0.35 s of processor time on this machine, and answers its first request
that much later; the figures above are of one that has answered before. Not measured on Cloudflare itself.

## How

`npx tsx scripts/portal-speed.ts [out.json] [phone|laptop|all] [first|visits|list|memory|all]`, on each version, nothing
else running, both versions side by side. The Worker's own code answers from this machine with gzip.

- **Phone:** processor 6 times slower, 1.6 Mbit/s, 150 ms a round trip, 390 px. **Laptop:** 2 times, 10 Mbit/s, 40 ms, 1366 px.
- **Can be used:** the heading stands, no skeleton is left, the menu shows where you are.
- **Next visit:** a new tab in the same browser, so with its stored files. The installed app's service worker is off: it
  fetches in a process the set speed does not reach.
- **Clicks:** from the click to the screen standing, each menu item twice, the guest's company and an owner's.
- **Memory:** clocks moved on 30 minutes, a screen a minute, then a garbage collection. One run; so is the list.

## Weight (gzip, level 9)

| Part | English | Dutch |
|---|---|---|
| Before: the one page | 654,978 | the same |
| Shell script | 175,362 | 200,003 |
| Stylesheet (before: 72,056) | 33,453 | the same |
| Heaviest screens: Home, an invoice, Agents | 42,777, 35,716, 25,738 | 43,034, 36,097, 26,041 |

[test/portal-budget.test.ts](../test/portal-budget.test.ts) holds these to a budget. Css that nobody uses any more was small:
about 1 KB of it.

## After the joins, 24 December 2026

More branches had put the first script over its budget. It is within it again (207,507 bytes in Dutch, 181,565 in English;
the budget is 212,000), with a stylesheet of 35,497 and 36 late files. The joined portal before and after that, measured
side by side as above; it does more than the portal of the first table, so the two tables do not compare.

| | Slow phone, before | after | Office laptop, before | after |
|---|---|---|---|---|
| First visit: first paint | 2,532 ms | 2,428 ms | 544 ms | 532 ms |
| First visit: Home can be used | 3,971 ms | 3,804 ms | 1,101 ms | 1,060 ms |
| Next visit: first paint | 812 ms | 656 ms | 260 ms | 332 ms |
| Next visit: Home can be used | 2,382 ms | 2,165 ms | 829 ms | 822 ms |
| Page, script and css: first visit | 305,044 B | 284,351 B | the same | the same |

## Server and database, with 5,000 invoices and 5,000 transactions in one company

- No screen asked the server twice for the same, and none polls while its tab is hidden, except that the engine's retry did;
  it no longer does. Settings asked for its cards one after the other; now together.
- `/v1/transactions/summary` read rows more than once: 12,105 rows and 80 ms, now 5,005 rows and 38 ms.
- Migration 0098 adds an index on `(tenant_id, received_at)`, so the invoices of a period are read by range and in order
  without a sort. It is in `cloud/migrations` alone: `0001_init.sql` and `cloud/src/schema.ts`, which make a new database
  in one go, take it when the branches that add migrations are joined.
- Slowest routes left: `/v1/agents` 127 ms, `/v1/cards` 113 ms, `/v1/dashboard` 101 ms. Each reads all of the company's own
  rows by its tenant index; a stored total would be the next step.
