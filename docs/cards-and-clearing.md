<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Company cards, clearing and the simulated month

**Each agent's own card, limited at Airwallex and frozen at rest; selling by Metal clearing; and a month replayed in 90 seconds.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Agent cards: three virtual Visa cards from Airwallex Issuing](https://img.shields.io/badge/agent_cards-3_virtual_Visa_%C2%B7_Airwallex_Issuing-007f78?style=flat-square&labelColor=0b1c2c)](#company-cards-airwallex-issuing)&nbsp;[![Agent cards rest frozen (INACTIVE) at Airwallex](https://img.shields.io/badge/at_rest-frozen_%C2%B7_INACTIVE-007f78?style=flat-square&labelColor=0b1c2c)](#company-cards-airwallex-issuing)&nbsp;[![A card limit raise needs the CFO's Face ID](https://img.shields.io/badge/a_raise-needs_Face_ID-007f78?style=flat-square&labelColor=0b1c2c)](#company-cards-airwallex-issuing)&nbsp;[![Frozen by default and the hours: tested against the Issuing stand-in, not yet live](https://img.shields.io/badge/frozen_by_default%2C_hours-stand--in_only%2C_not_yet_live-46596a?style=flat-square&labelColor=0b1c2c)](#card-governance-per-agent-hours-merchants-currencies-and-a-trace-to-agent-task-and-policy-26-november)&nbsp;[![Alta (formerly Metal): testnet](https://img.shields.io/badge/Alta_%28formerly_Metal%29-testnet-007f78?style=flat-square&labelColor=0b1c2c)](#selling-by-metal-clearing-prepaid-new-on-testnet)&nbsp;[![A month in 90 seconds: simulated](https://img.shields.io/badge/the_month-simulated-46596a?style=flat-square&labelColor=0b1c2c)](#a-month-in-90-seconds-simulated)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[Company cards](#company-cards-airwallex-issuing) · [Card governance](#card-governance-per-agent-hours-merchants-currencies-and-a-trace-to-agent-task-and-policy-26-november) · [Metal clearing](#selling-by-metal-clearing-prepaid-new-on-testnet) · [A month in 90 seconds](#a-month-in-90-seconds-simulated) · [Cards run log](runs/2026-10-29-cards.md)

</div>

Moved from the project README. Back to the [README](../README.md).

## Company cards (Airwallex Issuing)

| Agent | Card | Per purchase | Per month | Buys |
|---|---|---|---|---|
| sourcing | virtual Visa | 30.00 EUR | 100.00 EUR | market data (Packwise) |
| support | virtual Visa | 60.00 EUR | 150.00 EUR | helpdesk software (Replyhub) |
| treasury | virtual Visa | 25.00 EUR | 50.00 EUR | bookkeeping software (Ledgerly) |

The merchants are fictional (Microsoft's sample company names).

```mermaid
%%{init: {"themeVariables": {"xyChart": {"plotColorPalette": "#0ea5e9, #5996f9"}}}}%%
xychart-beta
  title "Card limits per agent, EUR: per month (sky), per purchase (violet)"
  x-axis ["sourcing", "support", "treasury"]
  y-axis "EUR" 0 --> 160
  bar [100, 150, 50]
  bar [30, 60, 25]
```

<sub>Record: [the card table above](cards-and-clearing.md#company-cards-airwallex-issuing), read by `test/docs-charts.test.ts`: per month 100.00, 150.00 and 50.00 EUR; per purchase 30.00, 60.00 and 25.00 EUR, from the CFO policy's `card.<agent>.monthly` and `.per_tx`.</sub>

```mermaid
stateDiagram-v2
  [*] --> Frozen: issued, INACTIVE at Airwallex
  Frozen --> Window: a purchase Purser approved under the policy
  Window --> Frozen: Airwallex answers
  Window --> Frozen: the two minutes run out
  Window --> Frozen: an authorisation Purser did not expect
  Frozen --> Frozen: a charge outside a window, declined CARD_INACTIVE
```

- **Issued and synced.** `npm run cards -- setup` gives each agent a DELEGATE cardholder and a virtual Visa card.
  It sets the card's per-purchase and monthly limits to the CFO policy's `card.<agent>.per_tx` and
  `card.<agent>.monthly`. The runner checks every few seconds that each card at Airwallex still has the policy's
  limits, and it trusts what Airwallex reads back, not what it asked for.
- **Frozen by default (19 November).** Each agent card rests INACTIVE at Airwallex. Purser thaws it only for a
  purchase it approved under the policy and freezes it again as soon as Airwallex answers, when the two-minute window
  runs out, or at the first authorisation it did not expect. A charge outside a window is declined by Airwallex with
  `CARD_INACTIVE` before money moves. Tested against the Issuing stand-in, not yet against the live sandbox; the limits
  of this control are in [security.md](security.md#agent-cards-frozen-by-default-19-november-fifth-round).
- **A real-time answer, fail safe (12 December, P13-026).** Where the rail asks the card's owner before it approves a
  charge (a remote authorisation request), `src/policy/remoteAuth.ts` answers it: APPROVED only for the purchase a
  window Purser opened expects (its merchant, its exact amount in cents, in the card's currency, inside the window, not
  used by an earlier authorisation) while the policy still allows the card; DECLINED for everything else. One window
  approves one purchase: the decision and its record are one immediate transaction, and an approval already given in
  the window counts as its use before Airwallex's webhook reports the transaction. The request's HMAC is checked first,
  its signed timestamp must be within five minutes (an older one is a replay). The same transaction id asked again is
  answered from its earlier record only when that record is under five minutes old and the request is the same charge
  (the card's agent, the amount in cents, the currency, the merchant), and an approval only while the policy still
  allows the card; anything else under an id already answered is DECLINED, and every repeat is recorded. That lookup
  is made inside the same immediate transaction, so two requests with one id at once get at most one approval, and it is parsed with zod; a bad signature, a body that does not parse, an unknown card, a decision
  that throws or one reached after 1.5 seconds (even a synchronous one) is DECLINED, and each answer is audited
  (`card.remote_auth`). Tested with the
  Issuing stand-in (`test/card-remote-auth.test.ts`). **Wired on 25 December**, in the protocol Airwallex documents (payload version 2): the question comes in at the relay
  (`/hooks/airwallex/card-authorization`, `worker/src/cardAsk.ts`), which hands it to the runner's request held open there
  (`src/relay/cardAsks.ts`) and declines by itself after 2 seconds, inside Airwallex's 2.5. Airwallex signs a nonce and not
  the body, so a nonce is good for one question; a second event of one charge and anything but a purchase is declined; an
  approval that comes too late uses no window. `npm run cards -- remote-auth on` sets "no answer is a decline" at Airwallex,
  whose own default is the opposite, reads it back and switches off again when it is anything else
  (`src/airwallex/remoteAuthConfig.ts`, `test/card-asks.test.ts`). The setting is for the whole account: while it is on, a
  task card (Ask Purser) and a card Purser did not issue are declined too. **Not used live yet**: Airwallex's account manager
  switches the feature on for an account first.
- **What a charge really cost (25 December, P13-034).** An authorisation is a promise. What the merchant took is read from
  Airwallex's own transaction events (`src/airwallex/cardEvents.ts`, `src/policy/cardMoney.ts`); a webhook only asks for
  that read. A charge taken in part is booked for that part, and the rest stays counted against the card's limit until it is
  taken or released. A refund and a chargeback are entries of their own, never a charge and never a charge undone. A
  dispute with the merchant is shown and books nothing, won or lost: only the money coming back does. More taken than
  was authorised, more back than was taken, or an event Purser has no meaning for goes to a person. A charge released,
  refunded or charged back keeps the purchase window it used, so nothing is bought again by itself. Tested with the
  stand-in in the shapes Airwallex documents (`test/card-money.test.ts`), not yet against the live sandbox.
- **The card is the guardrail.** The agent does not check its own limit before buying, on purpose: even an agent that
  ignores its policy cannot spend past the card. `npm run cards -- buy packwise-pro` (45.00 EUR on a 30.00 card)
  is declined by Airwallex with `LIMIT_EXCEEDED`. The decline is in the audit log and shown red on the dashboard.
- **A raise needs Face ID.** `npm run cards -- raise sourcing 50.00 --reason "…"` is the agent asking. It is an
  ordinary policy change, approved on the phone. Once it runs, the card at Airwallex gets the new limit, and the same
  purchase goes through. On the phone the CFO can only lower a card limit; a raise always comes as a proposal.
- **Every authorisation is recorded once**, by Airwallex's card transaction id, whichever source sees it first:
  - our own (simulated) charge;
  - the runner's poll;
  - an Airwallex webhook to the relay. The webhook's HMAC signature is checked on the relay and again on the runner
    (`npm run cards -- webhook` subscribes, and the secret never reaches the screen).
- **Honest limits.** In the sandbox the merchant's charge is Airwallex's simulation endpoint, but the approve or
  decline is Airwallex's own. The card number and CVV never leave Airwallex: no call asks for them, and the ledger
  keeps the last four digits.

Run log: [docs/runs/2026-10-29-cards.md](runs/2026-10-29-cards.md).

### Card governance per agent: hours, merchants, currencies, and a trace to agent, task and policy (26 November)

Dan Kim's (Airwallex) post "Agentic banking starts with governance" asks for one card per agent with
"budget limits, permitted currencies, merchant category codes, and time windows", and every transaction connected
back to the agent, the task and the policy. What Purser does for each, and who enforces it:

| Control | CFO policy key | Enforced by |
|---|---|---|
| Limit per purchase and per month | `card.<agent>.per_tx`, `.monthly` | **Airwallex** (`transaction_limits`) |
| Merchant categories | `card.<agent>.mccs` (e.g. `5734`) | **Airwallex** (`allowed_merchant_categories`) |
| Currencies | `card.<agent>.currencies` (e.g. `EUR`) | **Airwallex** (`allowed_currencies`) |
| End date; single use for task cards | from the code | **Airwallex** (`active_to`, `allowed_transaction_count`) |
| Hours, e.g. `Mon-Fri 08:00-18:00 Europe/Amsterdam` | `card.<agent>.hours` (empty: any time) | **Purser**, see below |

- **Hours are Purser's control, not Airwallex's.** Airwallex Issuing has no recurring time window: its authorization
  controls (docs and API reference read 26 November 2026) have one activity period, `active_from` / `active_to`, and
  no time of day or day of week. So Purser enforces the hours (src/policy/cardHoursGate.ts, src/policy/cards.ts):
  - every card purchase Purser starts outside them is refused before anything reaches Airwallex
    (`outside_card_hours`, recorded as `card.purchase_refused`): `buyPlan`, `chargeUnderHold`, `chargeInWindow` and
    the agent tokens (`OUTSIDE_CARD_HOURS`);
  - no purchase window opens outside them;
  - when they end, the runner's card sync closes an open purchase window and freezes the card at Airwallex
    (`card_status: INACTIVE`, the same card update freeze by default uses). At their start nothing is thawed: the card
    stays frozen by default until Purser opens a window for a purchase.
  A merchant charging the card by itself outside the hours meets that frozen card and Airwallex declines it
  (`CARD_INACTIVE`): the decline is Airwallex's, the hours behind it are Purser's. A process that bypasses Purser
  (someone with the Airwallex web app or the API key) is not bound by the hours.
- **Loosening needs the CFO's passkey; tightening counts at once.** Wider hours (or none), a new merchant category or a
  new currency loosens the policy (src/policy/loosens.ts; the phone page has the same rule). It is a `policy_change`
  proposal the CFO signs with the passkey; the phone may only tighten. As for a raised limit, the card sync checks
  again that the exact value is signed (src/policy/cardRaise.ts `cardControlRefusal`) and that the change ran: a wider
  value written straight into the settings, signed but never run, or applied without a signature that verifies, stays
  off the card and is recorded once as `card.loosening_refused`. That a change ran is read from the
  proposal's status, a column no hash covers: whoever writes the ledger's file can mark a signed change that never ran
  as run, and the card then gets a value the CFO signed but Purser never set. Narrower hours count from the next purchase, before
  any sync; a removed merchant category or currency reaches the card at the next sync.
- **Every card transaction names its agent, its task and the policy version behind it.** `card_transactions` has the
  agent, the purpose (the caller's, else the purchase window's) and, new, `policy_version`: the CFO policy version
  the purchase window was opened under (else the version in force when the transaction was recorded). The
  `card.charge_approved` / `card.charge_declined` audit entries carry the same. At Airwallex the card's own `metadata`
  names `agent_id` and `policy_version` when it is issued, and `agent_id`, `task_id` (the purchase's purpose) and
  `policy_version` each time Purser thaws it for a purchase (one card update, with the status). Whether Airwallex
  copies card metadata onto its transactions is not documented, so Purser does not rely on it.
- **What has run where.** All of this is tested against the Issuing stand-in (test/card-governance.test.ts,
  test/card-hours.test.ts), not yet against the live sandbox: the card `metadata` field and the hours freeze are not
  yet seen live.

## Selling by Metal clearing (prepaid, new on testnet)

Metal's [Offer Pay-per-Call Clearing](https://docs.metalntwx.com/agents/clearing) went live on testnet in October
2026. Summit deposits *USDZ once and pays each 0.07 query with a signed running total. Metal's clearing service
issues a receipt and certifies the totals on chain each epoch, so there is no transaction per query.

- **Two routes.**
  - `/v1/stock/prepaid` takes clearing only.
  - `/v1/stock` stays as it was: exact, under Summit's mandate, with its signed order.
  - Summit tries clearing first. It falls back to the mandate route whenever clearing took nothing, so a sale never
    depends on the new scheme. It never pays a tick a second way when a clearing payment may have been counted.
```mermaid
flowchart LR
  S["Summit wants a stock check"] --> C{"/v1/stock/prepaid<br/>clearing"}
  C -- "the check against the mandate<br/>and the CFO policy fails" --> N["503, not offered<br/>nobody pays"]
  C -- "paid by clearing" --> OK["Delivered<br/>a signed running total"]
  C -- "clearing took nothing" --> M["/v1/stock<br/>exact, under the mandate"] --> OK
  classDef sourcing fill:#6099f4,stroke:#356fcd,color:#ffffff
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  class S sourcing
  class C,M rails
  class N stop
  class OK ok
```

- **Offered only when we can deliver.** Seen live: a clearing payment is counted when the buyer makes it, before the
  seller can refuse. So before the prepaid route makes an offer, the sourcing agent checks the supplier's price
  against its mandate and the CFO policy, for free. If that check fails, the answer is 503 "not offered" and nobody
  pays.
- **On the dashboard,** the prepaid clearing budget is shown apart from the mandates.
- **`npm run verify`** checks every clearing sale's signed payment again with Metal's service.
- **Commands:** `npm run clearing -- deposit 5.00 | buy <from> <to> | withdraw`. Earnings leave clearing once their
  epoch is final, about 20 minutes later.
- Run log: [docs/runs/2026-10-29-clearing.md](runs/2026-10-29-clearing.md).

## A month in 90 seconds (simulated)

`npm run dashboard` and the relay serve `/month`. A seeded month at small-business scale replays in 90 seconds:
about 5,000 queries on weekdays, the supplier's price rise on day 9, the card declines, a fake invoice, a planted
instruction and the bills.

- **At the top:** what the agents did alone, what waits for the CFO, and what was blocked.
- **Below that:** the company's net day by day, and a P&L per agent:
  - what the agent earned;
  - what it spent over x402;
  - its company card spend;
  - FX and fees;
  - AI cost, priced from the tokens each call used in rehearsal 3.
- **The bills Airwallex paid** are listed under the agents.

The decisions in the simulation come from the live build's code:
- refund routing;
- the price-rise options;
- the invoice fraud check on the real allowlist;
- the card limits as Airwallex applied them.

The CFO's decisions are scripted and marked "CFO (simulated)". The data sits inside the page, so the replay needs no
network once loaded. `/month?at=end` shows the finished month. Code: `src/sim/month.ts`, `src/dashboard/month.html`.

