<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The company desk: at most three things today

**One start page behind the owner's private inbox. Small agents look, count and draft; the owner does.**

[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Acts: the owner](https://img.shields.io/badge/acts-the_owner-007f78?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Order: code](https://img.shields.io/badge/order-code-46596a?style=flat-square&labelColor=0b1c2c)](#today)

[Today](#today) · [The agents](#the-agents) · [Never](#what-it-never-does) · [What to set](#what-to-set) · [The data](#where-the-data-lives) · [Tests](#tests)

</div>

Since 22 December 2026. Open `/inbox` on the phone. It opens on **Today**, in English or Dutch.

## Today

Three things at most, each with why, a button, and **Not now**. The order is code
([`src/company/today.ts`](../../src/company/today.ts)); no model chooses, hides or moves anything:

1. a clock the law sets;
2. money or security;
3. a person who waits;
4. everything else.

Within one of these, the nearest moment comes first. *What comes after* holds the rest.

**Not now** puts a thing off, never away. A legal clock comes back after two hours, money, security and people the next
morning at 6, the rest after a week, and nothing stays away past its own moment. When the matter gets worse it is another
matter, and shows at once. *Put off* lists what you put off, with a way to bring it back.

## The agents

| Agent | Its one job | How |
|---|---|---|
| **Watch** | Says what is wrong, every hour | Code: reads the health page of the portal, the demo and the site field by field, the five-minute checks, GitHub's scheduled checks, what is live against `main`, the domain and its certificate, and which settings are missing |
| **Deadlines** | Says what is due | Code: one list, made from the pages that keep each date |
| **Growth**, **Content**, **Follow-up** | Find, write, post | [The Growth desk](growth-desk.md) |

**Watch exists because of one day.** From 21 to 22 December 2026 the live portal had no sanctions list. Its health page
said so, in a field nobody read; the page itself answered `ok`, so the five-minute check called it good. Watch reads
every field. What it could not read it calls *unknown*, never in order. When Watch itself stops, that is the first thing
on Today after three hours.

**Deadlines keeps no list of its own.** [`company-deadlines.json`](../evidence/company-deadlines.json) is made by
`npm run deadlines` from the *Review by* of every document, the [access reviews](../security/access-recertification.md#reviews),
the [keys](../security/key-management.md#when-each-was-last-set), the [regulatory dates](../compliance/regulatory-perimeter.md#owner-actions-with-deadlines),
the [breach register](../compliance/breach-register.md#the-register) (72 hours to the authority, 48 to a company), the
[requests about data](../privacy/data-subject-requests.md#register-of-requests) (one month) and the sanctions record. To
change a date, change its page, run the command and commit both. A test compares them.

## What it never does

It never sends, posts, pays, approves, deletes, changes a setting or merges. There is no such code: the desk takes three
requests, *not now*, *bring back* and *look again*. A button opens a page or copies words. Pilot companies' invoices and
books are in Purser Cloud, which this desk cannot read.

## What to set

In a terminal in `worker/`, one command per name. Each asks for the value and keeps it as a Worker secret.

| Name | What it does | Command |
|---|---|---|
| `PILOT_SEAL_KEY` | Seals everything of a company or a person ([the seal key](growth-desk.md#before-you-start-the-seal-key)) | `npx wrangler secret put PILOT_SEAL_KEY` |
| `UPTIME_NTFY_URL` | Tells you when the site or the portal is down: your private ntfy topic | `npx wrangler secret put UPTIME_NTFY_URL` |
| `PILOT_NTFY_URL` | Tells you of a new pilot request: another private ntfy topic | `npx wrangler secret put PILOT_NTFY_URL` |
| `GITHUB_READ_TOKEN` | Optional. GitHub turns away a shared address that asks often; then *Scheduled checks* reads unknown. A fine-grained token with *Public repositories (read-only)* and nothing else | `npx wrangler secret put GITHUB_READ_TOKEN` |

`/inbox` itself, and the Growth agents, need what [growth-desk.md](growth-desk.md#switching-the-agents-on) names. Watch
names on Today what is missing.

## Where the data lives

In the pilot inbox's own store ([`worker/src/companyDesk.ts`](../../worker/src/companyDesk.ts)): what Watch last read
(public facts and the names of alarms, nothing of a person) and the ids of what you put off. A log line holds counts and
the name of the action. The full list is in [data-inventory.md](../privacy/data-inventory.md#the-company-desk-the-sites-worker).

Watch asks GitHub, the .com registry (`rdap.verisign.com`) and the public certificate log (`crt.sh`) about Purser's own
repository and domain. Nothing of a visitor or a company is in those requests.

## Tests

[`test/company-desk.test.ts`](../../test/company-desk.test.ts): the day without a sanctions list, unknown never good, a
setting's value never shown, the order, *not now*, the one list against its pages, and who may open it.
