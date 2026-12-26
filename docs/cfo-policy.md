<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The CFO policy

**The limits the agents work within, set by the CFO and changed only with the CFO's Face ID.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Every policy change signed with the CFO's Face ID](https://img.shields.io/badge/every_change-signed_with_Face_ID-007f78?style=flat-square&labelColor=0b1c2c)](#cfo-policy)&nbsp;[![Tightening: on the phone, applied at once](https://img.shields.io/badge/tighten-on_the_phone-007f78?style=flat-square&labelColor=0b1c2c)](#the-agents-page)&nbsp;[![Loosening: a proposal from the runner, never the phone page](https://img.shields.io/badge/loosen-a_proposal%2C_never_the_phone-46596a?style=flat-square&labelColor=0b1c2c)](#the-agents-page)&nbsp;[![Four eyes is off by default](https://img.shields.io/badge/four_eyes-off_by_default-007f78?style=flat-square&labelColor=0b1c2c)](#four-eyes-two-people-above-a-threshold)&nbsp;[![Emergency stop: all agents, one Face ID](https://img.shields.io/badge/emergency_stop-all_agents_%C2%B7_one_Face_ID-46596a?style=flat-square&labelColor=0b1c2c)](#emergency-stop-and-changed-bank-details)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[CFO policy](#cfo-policy) · [Simulator](#what-would-have-happened-the-policy-simulator) · [Agents page](#the-agents-page) · [In plain words](#the-cfo-policy-in-plain-words) · [Two people](#four-eyes-two-people-above-a-threshold) · [Emergency stop](#emergency-stop-and-changed-bank-details)

</div>

Moved from the project README. Back to the [README](../README.md).

## CFO policy

The CFO sets limits the agents work within: each agent's company card limits (per purchase and per month, synced to
the card at Airwallex), and inside their on-chain mandates a limit per payment for each agent,
the refund amounts above which a person must approve, the EUR and USD reserve floors, which Airwallex payees
are allowed, and up to which amount a task card is issued without Face ID ("Task cards up to this
are issued without Face ID", `approval.task_card_eur`, 300.00 EUR to start; see [ask-purser.md](ask-purser.md)). Each is checked before anything is signed: the sourcing agent aborts the x402 payment when the
supplier's offer is over its limit (`policy_cap_exceeded`, nothing signed, the customer not charged), refunds and
sweeps refuse before the pull, and an invoice to a blocked payee escalates. The mandates stay the hard outer wall;
the policy can only be stricter.

```mermaid
flowchart LR
  subgraph W["The hard outer wall"]
    MD["The on-chain mandates<br/>Alta testnet"]
    CARD["The card limits<br/>at Airwallex"]
  end
  subgraph P["The CFO policy · can only be stricter"]
    CAP["A limit per payment<br/>for each agent"]
    REF["Refunds above which<br/>a person approves"]
    FL["EUR and USD<br/>reserve floors"]
    PAY["Allowed payees"]
    TC["Task cards up to 300.00 EUR<br/>without Face ID, to start"]
  end
  AG["An agent's payment"] --> P
  P -- "within the policy" --> W
  P -- "over a limit" --> X["Refused or escalated<br/>before anything is signed"]
  classDef sourcing fill:#6099f4,stroke:#356fcd,color:#ffffff
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  class AG sourcing
  class CAP,REF,FL,PAY,TC purser
  class MD,CARD rails
  class X stop
```

A change is a `policy_change` proposal that names the value it replaces. On the phone (`/policy` on the relay) the
CFO writes the change, sees it on the same confirm screen and signs it with Face ID; the runner checks it against the
current policy and verifies the signature before it becomes a proposal, approved by that signature, and applies it
at once. `npm run policy` shows the policy and proposes changes from a terminal (`npm run policy -- set cap.sourcing
0.03 --reason "…"`), to approve on the phone or the laptop page. Every change is a `policy.changed` row in the audit
log; the dashboard shows the policy limit beside each mandate's cap.

### What would have happened (the policy simulator)

Before signing, the CFO sees what the change would have done to the recent payments. `npm run policy -- simulate
<key>=<value> ... [--since YYYY-MM-DD]` replays the period's supplier payments (the last 30 days by default) under the
policy now and with the change, with Purser's own decision code, and lists each payment that would change: now paid
alone, now needing the CFO, or now refused, with why. Example: `npm run policy -- simulate ap.alone_eur=1000.00
"counterparty:Bergtex Textil GmbH=blocked"` (`none` removes an optional limit). A waiting policy change shows the same
one line on the runner's dashboard and on the phone's approval page ("If this had been in force since …: N payments
would have …"); it is not part of the terms the passkey signs. The replay writes nothing and calls nothing; what it
cannot know (an agent's judgement) is in [governance.md](governance.md#before-the-cfo-signs-a-policy-change-what-would-have-happened).

## The Agents page

The dashboard's **Agents** tab (`?agents`, also in the recorded run as `?recorded&agents`) shows each agent on one
panel, all read from the same CFO policy the agents are held to (`src/agents/profiles.ts`; the page keeps no copy):

- its job, and whether it is working, stopped (its own stop, for example a velocity limit) or frozen (the emergency stop);
- the Claude model for each of its jobs (Haiku sorts documents, Sonnet reads them, Opus reviews its proposals), from
  the same list the tools call (`CLAUDE_JOBS` in `src/claude/tools.ts`; a test keeps the two equal);
- its company card (per purchase, per month, merchant categories), its Metal mandate and the policy's limit inside it,
  and its speed limit (payments a minute, amounts an hour);
- what it does on its own, and what waits for the CFO's Face ID, with the policy's current numbers;
- its settings, as the policy editor shows them.

```mermaid
flowchart LR
  CH["A change to a setting"] --> T{"Tighter or looser?"}
  T -- "tighter: a lower limit, stop an agent" --> PH["On the phone<br/>/policy?agent=id"] --> FID1["Face ID"] --> NOW["Applied at once"]
  T -- "looser: a higher limit, start again" --> RUN["A proposal from the runner<br/>npm run policy -- set"] --> FID2["Face ID"] --> NOW
  PH -. "the phone page never loosens" .-> RUN
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef wait fill:#f59e0b,stroke:#b45309,color:#111827
  class T,FID1,FID2 purser
  class PH,NOW ok
  class RUN wait
```

Changing a setting follows the policy's rules, unchanged: **tightening** (a lower limit, stopping the agent) is done
on the phone, opened for that agent (`/policy?agent=<id>`, or `&stop=on` to stop it), signed with Face ID and applied
at once. **Loosening** (a higher limit, starting an agent again) is a proposal from the runner (`npm run policy --
set <key> <value> --reason "…"`, shown under each setting on the local dashboard), approved with Face ID. The phone
page never loosens: the relay serves it, so a compromised relay must not be able to slip a loosening into a Face ID
prompt.

## The CFO policy in plain words

The CFO writes the policy as they would say it, for example "the sourcing agent's card at most €25 per purchase;
refunds above 0.05 I want to see". This works on the runner (`npm run policy -- from-text "…"`) or in the box at the
top of the phone's policy page.

1. Opus maps each sentence onto the existing settings. For each rule it gives the exact words the rule rests on. A
   sentence that fits no single setting comes back with a question instead.
2. Code keeps a rule only if:
   - its setting exists;
   - its quote is copied from the CFO's text;
   - its amount is written in that quote (Opus may not split, add up or round);
   - its value passes the setting's limits.

   From the phone, a rule that would loosen the policy is refused, just as in the policy editor.
3. The rules that are left become one policy-change proposal. The approval page shows which words gave which rule.
   **Nothing changes until the CFO approves it with Face ID.**

Tried live with Opus. It mapped two of four sentences and asked about the other two. One gave an amount in euros for
a setting in *USDZ. The other asked for a total across all three cards, which no single setting holds.

## Four eyes: two people above a threshold

The CFO policy setting **"Payments above this need two people"** (`approval.four_eyes_eur`) starts at **EUR
10,000.00 for a company in Purser Cloud** (since 5 December, recorded as its default) and **off on the runner**; the
`/try` demo company has it off too. While it is set, these proposals need the
Face ID of **two different people**, each with their own passkey:

- a payment to a supplier above the threshold, on any rail, together with the earlier payments to the same supplier that
  one person approved within the split window (27 days, or the company's own): one bill cut into parts is still one.
  The same supplier is the same payee on file, the same account or the same name. A batch's lines count one by one. Parts
  that two people signed do not count again. An invoice in another currency without a euro value counts by its own
  number (USD 20.00 as 20.00), as one alone does; any other payment without a euro value counts as above. A payment whose
  time ran out still counts while its transfer may be at the bank. A bill counts once: cancelled, expired or refused by
  the bank and then filed again, it is still one bill (`test/four-eyes-one-bill-once.test.ts`). In a batch it counts at
  its larger filing while that one can still be tried again. The rule began on
  24 December 2026: an approval from before it stands on what it needed then, and once a payment ran, or may have left,
  other payments to its supplier no longer change what it needed (`test/four-eyes-split-before.test.ts`);
- an outside agent's card with a monthly limit above it;
- a currency conversion above it, valued in euros (what it buys or may sell in EUR; a conversion between two other
  currencies always counts as above), together with the other conversions to the same currency that one person
  approved within the split window (27 days, or the company's own); one conversion cut into parts is still one;
- a new supplier, and a supplier's new bank details, at any amount.

```mermaid
stateDiagram-v2
  [*] --> Waiting: a proposal above the threshold
  Waiting --> OneOfTwo: the first person's Face ID
  OneOfTwo --> OneOfTwo: the same person again, does not count
  OneOfTwo --> Approved: a second, different person's Face ID
  Waiting --> Stopped: one person rejects
  OneOfTwo --> Stopped: one person rejects
  Approved --> [*]
  Stopped --> [*]
```

The rules:

- Before you sign, the screen names the earlier payments and the total ("With 2 earlier payments to ... it comes to EUR
  12,000.00, above the EUR 10,000.00 one person may approve"). A supplier you pay every month can reach the threshold this
  way too. The second key (`approval.second_key_eur`) and the second confirmation (`approval.second_channel_eur`) add up
  the parts in the same way, each until a part had what that rule asks.
- The first approval is kept, and the proposal waits. The phone shows "1 of 2" and who has signed so far.
- The same person approving twice does not count. Two keys are one person on either signal: the same account (in
  Purser Cloud, two passkeys of one account are one person, however they are labelled) or the same name, as the four-eyes
  check reads a name. Two accounts under the same display name are one person too, so a second account an owner invites
  under their own name is never a second pair of eyes; give two real people different display names
  (`src/policy/samePeople.ts`).
- Whoever proposed it can never approve it.
- One person's rejection stops it.
- A typed hash prefix can never meet the rule.
- `npm run verify` checks both signatures again, from two different people.

To add a second person, run `npm run passkey -- add anna` on the runner. Anna opens `/enrol` on her own phone and
types the code. Then confirm the fingerprint her phone shows with `npm run passkey -- confirm <fingerprint>`.

Each person has one active passkey. Replacing yours leaves the others alone.

Turning four eyes on, or lowering its threshold, tightens the policy. Turning it off, or raising the threshold, needs a
proposal and Face ID, and whoever proposed it cannot approve it.

**A company with one person who may sign** therefore cannot add a supplier, or change one's bank details, while four
eyes is on. An owner who works alone cannot turn it off either: they would approve their own proposal. With an owner and
one CFO, the owner can propose turning it off and the CFO signs that; from then on one signature is enough for large
payments and changed bank details too. A second person who may sign is the safer way.

### Two people for an unusual amount (on by default)

Invoice fraud and CEO fraud often use a real supplier on file and its real bank details, and only inflate the amount.
So since 30 November a supplier payment needs **two different people's** Face ID, whatever the four-eyes threshold
(also when it is off), when its amount is more than a multiple of what that supplier is usually paid:

| | |
|---|---|
| Setting | `approval.two_people_multiple`: off, 2, 3, 4, 5 or 10 times. **Default 3.** |
| Usual amount | The median of the supplier's last 6 paid payments in the same currency (by its Airwallex beneficiary, else its name). Since 24 December also over every beneficiary the same supplier name was paid under, so a changed account does not make its usual amount unknown: whichever of the two asks for two people decides. A new payee stays new, whatever its name. |
| Minimum history | 4 paid payments in that currency. With fewer, nothing is usual yet and the rule does not apply. |
| Where it is written | In the terms the passkeys sign (`two_people`: the usual amount, the currency, the multiple, how many paid payments). |
| What the phone shows | "Two people must approve: EUR 9,000.00 is more than 3 times Bergtex Textil GmbH's usual EUR 1,000.00 (the median of its last 4 paid invoices)". |

- The requirement is written into the terms when the payment is filed, so the passkeys sign it. Editing a row (the
  policy, the payment history, the terms) cannot drop it: changed terms no longer match the signatures, and the
  execution guard counts the verifying signatures that the signed terms ask for.
- A payment filed before the CFO tightened the multiple is read again with the tighter multiple: it needs two people too.
- An agent never pays such a payment alone, within the limit to pay alone or not.
- Lowering the multiple, or switching it on, tightens the policy, so the phone may do it. Raising it, or switching it
  off, loosens it: a proposal from the runner and Face ID.
- It does not catch an inflated first invoice from a supplier (no history), an amount within the multiple, or a second
  person who signs without reading. For a first payment, see `approval.anomaly_first_eur` (on by default since 30
  November: above EUR 250.00 a person signs), `approval.anomaly_new_payee_eur` (above EUR 1,000.00 to a payee first
  paid less than 30 days ago) and the second key's new-payee trigger.
- Since 30 November "usual" is the lower of the recent median and the median paid before the last 30 days, so a run
  of payments each just under the multiple cannot raise it unnoticed.

## The confirmation and the cancel window

A page that is not Purser's own (a relay or Cloudflare account that serves the phone a different script) could show
the CFO one payment and have the passkey sign another. Face ID on an iPhone shows only the site, never the amount.

**The browser's own payment confirmation (4 December).** In Chrome or Edge, on a computer or an Android phone, a
payment is approved through Secure Payment Confirmation: the browser itself shows the payee, the amount and the
currency in its own window and the passkey signs what it showed; Purser refuses the signature unless they are exactly
the signed terms' ([security.md](security.md#accepted-risks-and-what-is-out-of-scope)). The CFO policy setting
**"Payments above this must be approved in the browser's own payment confirmation"** (`approval.browser_confirmed_eur`,
an amount in EUR; off by default) makes it a rule: above it a payment is approved only that way, so not on an iPhone,
nor in Safari or Firefox. Lowering it or switching it on tightens; raising it or switching it off is a loosening signed
with the passkey.

Two things outside the page narrow this further (30 November), in every browser:

- **The confirmation, always.** After every approval of a payment, Purser sends what was signed to a second channel:
  in Purser Cloud the company's alert targets (Settings, Alerts: e-mail, WhatsApp, Slack, Teams), on the runner its
  Slack or Teams webhook (`PURSER_NOTIFY_SLACK_WEBHOOK`, `PURSER_NOTIFY_TEAMS_WEBHOOK`). It is written on the server
  from the signed terms: amount, payee, the account's last four, the invoice, the proposal and its terms hash, when it
  runs and how to cancel. It approves nothing. Since 30 November a channel is required by default
  (`approval.confirmation`): while the runner has no webhook, a payment for a person to approve is not filed, unless
  the CFO opts out with a signed policy change, which the policy then shows.
- **The cancel window: 10 minutes for a company in Purser Cloud, off on the runner.** Since 30 November Purser Cloud
  starts a company with 10 minutes, recorded as its default (the `/try` demo company sets none, labelled). The CFO policy setting **"Approved payments wait this many minutes before
  they run"** (`approval.cooldown_minutes`: off, 5, 10, 15 or 30) makes an approved payment wait. In that time the CFO
  reads the confirmation and can cancel it: in Purser Cloud on the invoice ("Cancel this payment", signed in with the
  passkey), on the runner with `npm run cancel -- <proposal> <first 8 of its hash>`. A cancelled payment is closed for
  good; the invoice is planned again and needs a new signature. The execution guard holds the window, not only the
  pages, and the window an approval started is in its audit row, so a changed policy or approval row does not shorten
  it. In Purser Cloud the setting is under Settings, Security, "Cancel window"; it is a policy change signed with the
  passkey like any other.

Turning the window on or lengthening it tightens the policy (the phone may do it); shortening it or switching it off
needs a proposal and Face ID. While a window is set, a payment's terms live 20 minutes plus the window and an FX quote
is asked for that long, so the payment can still run when the window ends; one approved so late that its terms run
out inside the window runs nothing and is planned again. A payment the agents pay alone within the CFO's limit has no
person's signature to swap and does not wait. What remains is in [security.md](security.md#accepted-risks-and-what-is-out-of-scope):
a signature over other terms still happens, and without a window, or when nobody reads the message in time, that
payment runs.

## All ways of paying together

Bank payouts, the agents' cards and what the agents pull on Alta each have limits of their own. `limits.all_rails_day` is one
amount over all three in any 24 hours (P19-003, [src/policy/allRails.ts](../src/policy/allRails.ts)). It is **off until the CFO sets it**:
`npm run policy -- set limits.all_rails_day=20000.00`, then Face ID.

- **What counts**: everything that left or may have left. A payout without an answer counts however old it is; one that is
  known to have failed does not. A charge counts from the moment Purser said yes to it. While a payment moves from one
  record to the next it can count twice for a moment, never not at all.
- **The payment that would go over it is refused**, on whichever rail, in the same write that would let it through. So two at
  once that only fit apart never both go. A signed batch at Airwallex goes whole or not at all.
- **Euros.** A dollar, in the bank or on chain, counts as a whole euro. What another currency is worth is not known here, so
  it counts as too much: while the limit is set, a payment in it is refused, and one of the last 24 hours fills the limit.
- **Setting or lowering it holds at once**, also for a payment that is signed and not sent yet. Raising it or taking it off
  makes the policy less strict: the CFO signs it.
- **What it does not count**: a payment from the company's own bank (Purser only makes that file), a conversion between the
  company's own accounts at the bank, and a purchase an agent makes with an Airi card or through a shop's own agent checkout.
  What the treasury agent moves from Alta to the company's own bank account does count, as every pull does.

## Structuring: payments under the limit, added up

An agent pays a supplier invoice alone only within the CFO's limit to pay alone (`ap.alone_eur`). Several payments, each
just under that limit, can add up to far more than it. Code already adds up what it paid alone to one payee within the
split window (27 days) and caps what it pays alone across all payees an hour and a day (`ap.alone_hour_eur`,
`ap.alone_day_eur`, `ap.alone_hour_count`). Structuring detection adds the case of parts spread over a few days, to one
payee or to payees that are one payee in disguise:

| | |
|---|---|
| Setting | `ap.structuring_hours`: 24, 48, 72, 168, 336 or 720 hours. **Default 72.** Shown with the limit to pay alone. |
| What is added up | Every payment approved within the window (by code alone or by a person), each at or below the limit, on Purser's own clock (when it was approved). Only the limit's currency is summed: a payment in another currency is not counted. |
| To whom | This payee (Purser's one rule for the same payee, `samePayee`: the Airwallex beneficiary when both payments name one, else the supplier's name, as the split check reads it); any payee paid to the same account (the account's stored hash); and, when this payee was added within the window, every other payee added within the window. Not a bank or branch: an NL IBAN carries only the bank code and a DE bank code or UK sort code often names a whole bank or a big branch, so every supplier at one bank would be one cluster. |
| What happens | When the total with this payment passes the limit (integer cents), it is not paid alone: it waits for the CFO's Face ID, with the reason, recorded as `payment.structuring_held`. |
| Where | `approveWithinLimit`, the one place code approves a payment without a person, on the runner and in Purser Cloud's engine alike, through one pure function (`src/policy/structuringCore.ts`). Each company's ledger is its own: another company's payments never count. |

It only ever sends more payments to the CFO. Lengthening the window tightens the policy (the phone may do it);
shortening it loosens it, so it is a proposal approved with Face ID. A payment standing on a task mandate the CFO signed
is counted against that mandate's total instead, as the split check does.

## Canary accounts

Purser's own planted invoices (the adversarial cases and the `/try` sandbox's poisoned samples, `src/evals/canaryCases.ts`)
carry canary accounts (`src/config/canaries.ts`): obviously fake IBANs (German bank code 00000000, a Dutch and a UK bank
code CNRY), a US account at routing number 000000000 and a testnet address, which no real supplier has. A canary is not a
setting the CFO changes; it is a tripwire. If one ever turns up in what the Reader read, in an agent's tool call or words,
in a payment proposal, in a new supplier or a bank-detail change, or behind the payee of terms about to run, or in the document a payment pays (also once the payment is filed), Purser
refuses it before any approval or transfer (a restart's resume of a bank payout still looks up and adopts what an earlier
run sent, which moves no money, and is refused only at a fresh create), stops that agent's run, blocks the document (`canary_account`), records
`canary.tripped` (which agent, where, the document's hash; never the account) and raises the alert: `canary_tripped` on
/health, and in Purser Cloud a tamper alarm in the company's security log. Test values only.

## Emergency stop and changed bank details

- **Emergency stop.**
  - The dashboard's **Emergency stop** opens the CFO policy on the phone with `freeze` set. One Face ID then does two
    things:
    - every agent payment is refused before anything is signed (supplier purchases, refunds, sweeps, invoice
      payments, prepaid clearing offers);
    - every company card is set INACTIVE at Airwallex, which declines with `CARD_INACTIVE` (checked live).
  - Pulling it tightens the policy, so the phone may do it. Lifting it loosens the policy, so it needs a proposal and
    Face ID.
  - A lift is signed for one stop, named in its terms by the change that pulled it and its time (`lifts_stop`, 24
    December 2026). It never ends a later stop: when a stop is pulled or lifted, the other lifts that still wait are
    closed, and a lift that names no stop, or another one, is refused and asked for again. The same holds for one
    agent's automatic stop and for an agent's pause (`lifts_agent_stops`). The phone shows which stop the lift ends, what
    set it and when (`src/policy/emergencyStop.ts`, `test/emergency-stop-lift.test.ts`).
  - While it is on, the dashboard shows a red band saying who pulled it, when and why.
<picture><source media="(prefers-color-scheme: dark)" srcset="assets/anim/emergency-stop-dark.svg"><img src="assets/anim/emergency-stop-light.svg" alt="Animated: the emergency stop. One Face ID sets freeze; every agent payment is refused and every agent card is set INACTIVE at Airwallex, so a charge declines CARD_INACTIVE. Tested against stand-ins; CARD_INACTIVE checked live on a single card; the full stop has not been pulled live end to end." width="100%"></picture>

- **A supplier's new bank details** (`npm run payee`). Changed bank details are how invoice fraud works, so a new IBAN
  is paid only after three separate steps:
  1. a request, which changes nothing;
  2. a person records that the supplier confirmed the account on a contact already in our own records (an agent
     cannot do this);
  3. a proposal with the full new IBAN and that verification, approved with Face ID.

  Only then is the account added at Airwallex and made the supplier's active payee. The old account is kept as
  REPLACED.

