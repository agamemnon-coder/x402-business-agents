<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The Growth desk: 15 minutes a day

**Small agents behind the owner's private inbox that help find, write to and follow up with companies that might want a pilot. They draft. The owner reads, copies and sends.**

[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Sent: by hand](https://img.shields.io/badge/sent-by_hand-007f78?style=flat-square&labelColor=0b1c2c)](#what-it-never-does)&nbsp;[![Agents: off until switched on](https://img.shields.io/badge/agents-off_until_switched_on-46596a?style=flat-square&labelColor=0b1c2c)](#switching-the-agents-on)

[15 minutes](#15-minutes-a-day) · [The agents](#what-each-agent-does) · [The profile](#the-ideal-customer-profile) · [Never](#what-it-never-does) · [The data](#where-the-data-lives) · [The seal key](#before-you-start-the-seal-key) · [Switching on](#switching-the-agents-on) · [Tests](#tests)

</div>

Since 21 December 2026. Open `/inbox` on the phone (Cloudflare Access asks who you are) and tap **Growth**. The start page
beside it, and every setting with its command, is [the company desk](company-desk.md). The rules it
holds are the ones in [marketing-outreach.md](../compliance/marketing-outreach.md), written as code in
[`src/growth/rules.ts`](../../src/growth/rules.ts).

## 15 minutes a day

1. **Read the top card (1 minute).** It names one next step. Tap it. The order is fixed: someone who wrote back, a new
   pilot request, a draft to send, a follow-up, a message to write, an address to find, a company to decide on, the
   week's post, a new company.
2. **Answer people first (5 minutes).** When someone writes back, tap *They wrote back*. Paste their answer if you like:
   code looks for a request to stop and keeps none of it (the company's record keeps it only when you tick that). Write back yourself, then tap *I answered*.
3. **Send what is ready (3 minutes).** Open the draft, read it, change what you want, *Keep my changes*, *Copy*, send it
   from your own mail or LinkedIn, then *I sent this*. A draft that breaks a rule says which one and has no Copy.
4. **Check one or two companies (5 minutes).** Name and website, *Check*. Read what the agent found, with the words it
   found it in. Look up the legal form at kvk.nl, fill in the address, the page where they
   ask for offers and the words with which they ask, *Keep*, *Write the message*. No such words: do not e-mail them.
5. **Stop (1 minute).** When somebody asks to stop, tap *They said stop* the same day. It is one tap and cannot be undone.

On **Monday**, also tap *Make them* under *This week's posts*: one LinkedIn post, one article outline, one idea for an
answer page. Each line about Purser shows the record it rests on. Read the record before you post the line.

## What each agent does

| Agent | Its one job | What decides |
|---|---|---|
| **Fit** | Reads one page of one company, on your tap, and answers the profile's questions with the words it read | Code: an answer counts only when its words are on the page; one *must* with "no" is no fit, every *must* with "yes" is a fit, anything else is unknown and yours to decide |
| **Writer** | Writes the opening about them and one question, in Dutch or English, and picks one or two lines about Purser from [the list](../../src/growth/claims.ts) | Code puts the message together and checks it; when the agent's words break a rule, code writes a plain opening |
| **Follow-up** | Says who waits on you, and writes a short follow-up after a week | Code only: two at most, never after an answer or a stop |
| **Content** | Picks the week's theme and writes the questions | Code: every line about Purser comes from the list, beside its record |
| **Monday brief** | Counts and one next step | Code only |

**What the checker cannot do.** It holds every sentence about Purser to the list, every figure to a record or to their own
page, and refuses a list of words (live, licensed, certified, guaranteed, our customers and so on). It does not understand
a sentence. Read every message before you send it.

## The ideal-customer profile

The file is [`ideal-customer-profile.json`](ideal-customer-profile.json). Edit the words in GitHub and merge; the next
deploy uses them. A broken edit fails the tests, not the desk. Today it asks:

| Question | Weight |
|---|---|
| A European company | must |
| Roughly 10 to 250 people | must |
| Many supplier invoices | must |
| A CFO or finance lead | should |
| More than one currency | plus |
| Uses Airwallex | plus |

Many websites do not say how many people work there. Then the answer is *unknown*, not a guess: look it up and tap *They
fit* or *No fit*.

## What it never does

- **It never sends or posts.** No e-mail, no LinkedIn message, no post. There is no such code.
- **It never collects addresses.** You type the one address you found. It reads one page at a time, on your tap, after the
  site's robots.txt, and never a social network. It never guesses an address.
- **It never writes a first e-mail without consent**, also to a B.V. Copy the words with which their own page asks for
  offers, or say when and how they invited contact. An info@ address alone is refused. The code looks for a sentence that
  asks for offers; it does not understand one, so read it yourself.
- **It never writes to a person who did not ask.** An eenmanszaak, vof or maatschap, and an address like `jan@`, are
  refused until you say when and how they invited contact.
- **It never writes after a stop**, and never more than two follow-ups.
- **It never says what no record shows.** Purser runs in a sandbox with test money and has no customers yet: every message
  and post says the first, and the posts say both.

## Where the data lives

Only behind `/inbox`, in the pilot inbox's own store ([`worker/src/growthDesk.ts`](../../worker/src/growthDesk.ts)). Never
in this repository, never in a log line. Everything about a company or a person is sealed there (AES-256-GCM, a key per
row, under `PILOT_SEAL_KEY` and nothing else): without that key the desk stores no company, contact, draft or message, and
says so. A company you never wrote to is deleted after 90 days, one you wrote to 12 months after the last message. *Erase* and *They said stop* delete everything about them at once. After a stop, a sealed hash of the
address and of the company's domain stays, with the day, so that Purser remembers not to write. The full list is in
[data-inventory.md](../privacy/data-inventory.md#the-growth-desk-the-sites-worker).

What goes to Claude, only while the agents are on: the words of the one page you asked for (with e-mail addresses, phone
numbers and account numbers taken out) and the company's name. Never what people write back.

**Pilots started and finished** are counted from what you tap in a conversation. The companies' pilot periods themselves
are in Purser Cloud, which this desk cannot read.

## Before you start: the seal key

`PILOT_SEAL_KEY` must be set first, at least 32 characters. In a terminal in `worker/`: `openssl rand -base64 32` makes one,
`npx wrangler secret put PILOT_SEAL_KEY` stores it. Until then the page shows "Set PILOT_SEAL_KEY first. Leads are stored
only sealed." and no page is read.

To change it later, set the old value as `PILOT_SEAL_KEY_PREVIOUS` and the new one as `PILOT_SEAL_KEY`. The hourly job seals
everything again, ten rows of each table a run. Delete the old one only when Today, under *How this desk is
set up*, says "The old key may go", and keep it offline for 30 days more: restoring an older copy needs it
([key-management.md](../security/key-management.md)). Deleted earlier, the
do-not-contact list cannot be read, and the desk then writes to nobody until the old key is set back.

## Switching the agents on

The desk works without them: you answer the questions, and code writes the messages. To switch them on, in a terminal in
`worker/`:

1. `ANTHROPIC_API_KEY`: a Worker secret, already set if /try/sign's live agents run. `npx wrangler secret put ANTHROPIC_API_KEY`
2. `GROWTH_AGENTS`: the word `on`. `npx wrangler secret put GROWTH_AGENTS`

They stop at USD 0.50 a day (`GROWTH_DAILY_USD`); the desk then says so and code takes over. `off` switches them off.
`/inbox` itself needs `PILOT_INBOX_KEY`. To sign in instead of typing it: `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and
`PILOT_OWNER_EMAILS`, your own address. Without that last one nobody can sign in, so set it before you deploy.

## Tests

The refusals first: [`test/growth-rules.test.ts`](../../test/growth-rules.test.ts) (each rule broken once),
[`test/growth-desk.test.ts`](../../test/growth-desk.test.ts) (not the owner, the do-not-contact list, erase, the log, the
budget), [`test/growth-page.test.ts`](../../test/growth-page.test.ts) (addresses, robots.txt, hostile pages) and
[`test/growth-claims.test.ts`](../../test/growth-claims.test.ts) (every line's record still says so).
