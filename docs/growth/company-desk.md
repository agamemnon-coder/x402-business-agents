<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The company desk: at most three things today

**One start page behind the owner's private inbox. Small agents look, count and draft; the owner does.**

[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Acts: the owner](https://img.shields.io/badge/acts-the_owner-007f78?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Order: code](https://img.shields.io/badge/order-code-46596a?style=flat-square&labelColor=0b1c2c)](#today)

[Today](#today) · [Companies](#companies) · [The agents](#the-agents) · [Never](#what-it-never-does) · [What to set](#what-to-set) · [The data](#where-the-data-lives) · [Tests](#tests)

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

## Companies

One record per company Purser talks to: its people, where it stands, one next step, and what happened. Nothing is typed
twice: a company from the Growth desk and one that asked for a pilot are there by themselves, and stay stored where they
were. *Add a company* takes a name, a website and an address.

- **The stage moves by what happened**: found, written to, talking, asked for a pilot, pilot runs, customer, no. You can
  set it. A *no* is only undone when they come back themselves.
- **An answer** is read once for a request to stop and then forgotten; you write one line about it. *Keep the whole
  message* keeps it, sealed, with the same end date as the rest.
- **Beside each person** it says whether you may write to them, why their data is held and until when. You can give them a
  copy or erase them there. *Erased* also says what stays on the record and may name them, for you to read. After *They said stop* only a sealed fingerprint is left, and they cannot be added again.
- **It goes by itself** after [the terms](../compliance/marketing-outreach.md#how-long).
- **Taking everything out** is a CSV or JSON file, within five minutes of a new sign-in at Cloudflare Access: sign out and
  in again first. The typed inbox key cannot do it. Nothing goes to another CRM: that would hand people's data to another
  company.

Who may open it is asked on every request: take an address off `PILOT_OWNER_EMAILS` and its session ends at once. With
nobody on that list, nobody can sign in. *Sign out*, at the top, ends the session here and then at Cloudflare Access.

## The agents

| Agent | Its one job | How |
|---|---|---|
| **Watch** | Says what is wrong, every hour | Code: reads the health page of the portal, the demo and the site field by field, the five-minute checks, GitHub's scheduled checks, what is live against `main`, the domain and its certificate, and which settings are missing |
| **Deadlines** | Says what is due | Code: one list, made from the pages that keep each date |
| **Pilots** | Says where each request and each running pilot stands, and has the reply, the check-in for day 7, 14 and 25, the end report and a sheet for the call ready to copy | Code, from [`pilots.ts`](../../src/company/pilots.ts). *I sent it* moves it on |
| **Support** | Answers a question with the words of one of Purser's own pages, and that page beside it | Code, from [`support.ts`](../../src/company/support.ts). No page, no answer: it says so |
| **Follow-up** on Today | Names the company that waits for you, and the step you planned for today | Code, from the records |
| **Costs** | Says what Claude cost this month, and *unknown* where nothing this desk can read recorded it | Code, from the ledgers of the site's live demo, of the box where a visitor types a task, and of this desk. Purser Cloud's own, with Ask Purser there, it cannot read. The cost per invoice is an estimate from four test invoices ([model.md](../business/model.md#unit-economics-hypothesis)) |
| **Chief** | Puts Today in order, says in one line how many things there are, and sends one message in the morning | Code. No model writes it, so no mail can talk it into another order |
| **Growth**, **Content**, **Follow-up** | Find, write, post | [The Growth desk](growth-desk.md) |

**Watch exists because of one day.** From 21 to 22 December 2026 the live portal had no sanctions list. Its health page
said so, in a field nobody read; the page itself answered `ok`, so the five-minute check called it good. Watch reads
every field. A missing list that still loads by itself that night is only named under *What Watch sees*; it comes to the top
when that moment has passed. The portal's health page does not say whether a payment waits, so Watch cannot either. The
domain and its certificate renew by themselves, so Watch speaks only when that did not happen. What it could not read it calls *unknown*, never in order. When Watch itself stops, that is the first thing
on Today after three hours.

**Pilots sees what you type and nothing else.** On each company's page four questions wait for the first talk: the
bookkeeping package, the direct debits, a G-account, and who the second person is. Open ones stand on Today until they are
answered. Where the agreement stands (sent or signed, version, day) and later the agreed price are your own note; what
keeps a real invoice out until the agreement is recorded is Purser Cloud's own check, which this desk neither reads nor
opens. How many invoices they brought in is *unknown* until you type the numbers from their own progress page.

**Support never answers two kinds of message**: a report of a security problem and a request about somebody's data. Those
come to the top of Today with their term, 72 hours or a month, until you say they are handled. What you paste is read once
and not kept. A question no page answers can be kept as an idea for the site, without names.
[`company-answers.json`](../evidence/company-answers.json) holds the site's answers it looks in; `npm run company:answers`
makes it from the pages.

**One message in the morning**, between 7 and 11, to the channel that already tells you of a pilot request, and only when
something waits. It holds numbers, no company and no name: "1 term set by law, 2 people waiting". Never twice a day. Turn
it off under *Morning message* on Today.

**An address that stays down is told again** after 15 minutes and then every half hour, until it answers or you tap *I saw
it* on Today. An alarm is on Today the minute you open it, not at Watch's next look.

**Two tasks have no date**, because no rule sets one: [send the pilot texts to a lawyer](../compliance/regulatory-perimeter.md#tasks-without-a-date)
and [ask DNB and AFM one free question](../compliance/innovationhub.md), whose page is written for you to read and send.

**Deadlines keeps no list of its own.** [`company-deadlines.json`](../evidence/company-deadlines.json) is made by
`npm run deadlines` from the *Review by* of every document, the [access reviews](../security/access-recertification.md#reviews),
the [keys](../security/key-management.md#when-each-was-last-set), the [regulatory dates](../compliance/regulatory-perimeter.md#owner-actions-with-deadlines),
the [breach register](../compliance/breach-register.md#the-register) (72 hours to the authority, 48 to a company), the
[requests about data](../privacy/data-subject-requests.md#register-of-requests) (one month) and the sanctions record. To
change a date, change its page, run the command and commit both. A test compares them.

## What it never does

It never sends, posts, pays, approves, deletes, changes a setting or merges. There is no such code: every request to it is
a note to itself. A record is written and erased by you alone. A button opens a page or copies words. Pilot companies' invoices and
books are in Purser Cloud, which this desk cannot read.

## What to set

In a terminal in `worker/`, one command per name. Each asks for the value and keeps it as a Worker secret.

| Name | What it does | Command |
|---|---|---|
| `PILOT_SEAL_KEY` | Seals everything of a company or a person ([the seal key](growth-desk.md#before-you-start-the-seal-key)) | `npx wrangler secret put PILOT_SEAL_KEY` |
| `UPTIME_NTFY_URL` | Tells you when the site or the portal is down: your private ntfy topic | `npx wrangler secret put UPTIME_NTFY_URL` |
| `PILOT_NTFY_URL` | Tells you that there is a new pilot request, by its reference and nothing of the person: another private ntfy topic | `npx wrangler secret put PILOT_NTFY_URL` |
| `PILOT_INBOX_KEY` | The desk's own key, 32 characters or more. Without it Today, Companies and Growth stay shut, and the relay token opens the pilot requests; that token also sits on the computer that runs Purser | `npx wrangler secret put PILOT_INBOX_KEY` |
| `PILOT_OWNER_EMAILS` | **Set this before you deploy.** Who may open `/inbox` by signing in at Cloudflare Access: your address. Without it nobody can sign in that way, and a session that was open stops; the desk's own key still opens it | `npx wrangler secret put PILOT_OWNER_EMAILS` |
| `GITHUB_READ_TOKEN` | Optional. GitHub turns away a shared address that asks often; then *Scheduled checks* reads unknown. A fine-grained token with *Public repositories (read-only)* and nothing else | `npx wrangler secret put GITHUB_READ_TOKEN` |

`/inbox` itself, and the Growth agents, need what [growth-desk.md](growth-desk.md#switching-the-agents-on) names. Watch
names on Today what is missing. *How this desk is set up*, at the bottom of Today, says who can open the desk, whether names
and invoices are sealed and, during a change of the seal key, whether the old one may go.

## Where the data lives

In the pilot inbox's own store ([`worker/src/companyDesk.ts`](../../worker/src/companyDesk.ts)): what Watch last read
(public facts and the names of alarms, nothing of a person), the ids of what you put off, and the records
([`worker/src/crmDesk.ts`](../../worker/src/crmDesk.ts)), sealed. A log line holds counts and
the name of the action. The full list is in [data-inventory.md](../privacy/data-inventory.md#the-company-desk-the-sites-worker).

Watch asks GitHub, the .com registry (`rdap.verisign.com`) and the public certificate log (`crt.sh`) about Purser's own
repository and domain. Nothing of a visitor or a company is in those requests.

## Tests

[`test/company-desk.test.ts`](../../test/company-desk.test.ts): the day without a sanctions list, unknown never good, a
setting's value never shown, the order, *not now*, the one list against its pages, and who may open it.
[`test/company-crm.test.ts`](../../test/company-crm.test.ts): a session not on the list, a mail that asks for the list, a
stop, a wrong key and an export without a new sign-in are refused; then the records themselves.
[`test/company-agents.test.ts`](../../test/company-agents.test.ts): what no agent answers, an answer only with its page, and
the words for each step of a pilot, in both languages. [`test/company-costs.test.ts`](../../test/company-costs.test.ts):
unknown where nothing was recorded, and a morning message of counts only.
