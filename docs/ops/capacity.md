<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Capacity: what Purser Cloud can carry, and what gives way first

**What was measured, on one machine; the limits that are set; what happens at each; and what nobody has measured yet.**

[Measured](#what-was-measured) · [The limits](#the-limits-and-what-happens-at-each) · [What gives way first](#what-gives-way-first) · [Not measured](#not-measured) · [Run it](#run-it-yourself)

</div>

> [!IMPORTANT]
> **Local runs, not the hosted service.** The figures below come from one machine that was busy with other work: the
> Worker's own request handler and engine in one Node process, SQLite in memory, the stand-in bank, virtual passkeys, test
> money. No network, no Cloudflare, no model. They say whether the rules hold in a crowd and how the work grows. They do not say how
> fast the hosted service is.

## What was measured

Two runs on 25 December 2026, two of everything at the same moment (the same file, payment, signature, retry and sync), and
another company asking for every payment by its number and trying to sign it:

| | A crowd | A long run |
|---|---|---|
| Record | [2026-12-25-cloud-load.md](2026-12-25-cloud-load.md) | [2026-12-25-cloud-soak.md](2026-12-25-cloud-soak.md) |
| Companies at once | 25 | 3 |
| Invoices, each handed in twice at once | 200 | 480 |
| Paid, and transfers at the bank by its own list | 200 and 200 | 474 and 474; 6 more were refused before the bank was asked, for the company's own floor of money |
| Paid twice, another company's row, a chain that does not verify, an answer of 5xx | 0 | 0 |

## The limits, and what happens at each

| Limit | Set to | At the limit |
|---|---|---|
| Requests per key, session or address | 600 a minute; sign-in 30 ([app.ts](../../cloud/src/app.ts)); 600 a minute at the edge ([wrangler.jsonc](../../cloud/wrangler.jsonc)) | 429, nothing is done |
| Own invoices in a pilot | 100 in 30 days ([pilotWindow.ts](../../cloud/src/pilotWindow.ts)) | Refused in words, with how to go on; everything stays readable |
| Files of one company | 2 GiB and 20,000 files ([storageQuota.ts](../../cloud/src/storageQuota.ts)) | Refused in words, nothing is stored |
| Money of one company | The floor of each currency its CFO keeps | The payment is refused before the bank is asked, with what can be done. The long run met this: two payments at once near the floor, one refused |
| One company's engine | One Durable Object: one request at a time, 10 GB, 30 seconds of processor per request by default ([Cloudflare's limits](https://developers.cloudflare.com/durable-objects/platform/limits/)) | Cloudflare queues, then refuses. After a signature without an answer the page looks where the payment stands before it lets anybody ask again |
| The database of all companies | One D1 database: 10 GB, one query at a time ([Cloudflare's limits](https://developers.cloudflare.com/d1/platform/limits/)) | Writes to the hosted copy fail. A payment's own row stands in the company's engine before the bank is asked, so nothing is paid without a record |
| A partner that is down | - | Nothing is paid on a guess: [test/chaos-partners.test.ts](../../test/chaos-partners.test.ts) |

## What gives way first

1. **One company with a long history.** The work per payment grows with what the company already holds, because
   several steps read all of it again (the copy of its ledger, its archive, where each payment stands). In the long run one paid invoice with its 12 requests took 336 ms of processor in the first
   round (10 invoices a company) and 2,011 ms in the last (160 invoices a company). A pilot stops at 100 own invoices, beside
   its practice ones, so it stays about inside what was measured. A company with thousands was not measured, and should be before it is promised.
   Since 26 December the checks that a bill is not paid already read each earlier payment once, not once for each other one:
   what they read grows with the bills and no faster, counted at 50 and at 2,000 bills in
   [test/payment-work-bounded.test.ts](../../test/payment-work-bounded.test.ts). The steps named above still read all of it.
2. **The one database.** A paid invoice left about 27 KB in the hosted copy, documents not counted (the crowd's record: 29 KB). All companies share
   one database, which works through queries one at a time.
3. **Many companies at once** costs less: each has an engine of its own when hosted.

## Not measured

- Purser Cloud as hosted, under load: a run against it needs the maintainer's word first, a window, and its cost agreed.
- Hours or days on end. The long run took 21 minutes.
- A company with thousands of invoices, and files near the storage limit.
- Real partners under load: the sandboxes have rules of their own.

## Run it yourself

```sh
npm run cloud:soak -- --companies 25 --invoices 8 --rounds 1
npm run cloud:soak -- --companies 3 --invoices 10 --rounds 16 --record docs/ops/<date>-cloud-soak
```

It ends with an error when anything was paid twice, a company saw another's row, a chain does not verify, or an answer was a
5xx. In small, with a double payment, another company's row and a changed log put in on purpose to see each named: [test/cloud-soak.test.ts](../../test/cloud-soak.test.ts).
