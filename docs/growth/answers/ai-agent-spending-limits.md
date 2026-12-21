---
slug: ai-agent-spending-limits
lang: en
description: How to give an AI agent a spending limit that holds: limits in code, on the card and on chain, layers that do not trust each other, and the CFO's passkey above them. With Purser's code and run records.
---

# How do spending limits for AI agents work?

**Short answer:** a limit an agent cannot raise must live outside the agent. Purser sets each limit in more than one
place: Purser's own checks in code, the rail's controls (the card's limit at Airwallex, the agent's mandate on the Alta
testnet), and the CFO's passkey above them. The layers do not trust each other, so a payment over the limit is refused
even if one layer fails.

## The layers

- **In code, before anything is signed.** [`reserveSpend`](../../../src/policy/holds.ts) checks the agent's identity, the
  CFO's stops and caps, the mandate's cap and budget, and velocity. A refusal means nothing is signed or charged.
- **On the card.** Each agent's company card carries the CFO's limits, per purchase and per month, synced to the card at
  Airwallex ([CFO policy](../../cfo-policy.md)). In the sandbox run of 29 October 2026 the sourcing agent's card was
  limited to 30.00 EUR per purchase and 100.00 EUR per month ([run record](../../runs/2026-10-29-cards.md)).
- **On chain.** An x402 payment is signed with the agent's own mandate key only after the guard passes it, and Alta
  refuses on chain what is over the mandate ([`payUnderMandate`](../../../src/metal/pay.ts)). In the main run of
  3 November 2026, one purchase above a raised price was let through on purpose, and the chain refused it itself
  ([run record](../../runs/2026-11-03-main-run.md)).
- **The CFO's passkey above the limit.** Over the limit, the payment waits for the CFO's signature over the exact
  terms ([how that works](cfo-passkey-signature-ai-payment.md)).

## Limits per agent: agent passports

An agent passport is the CFO's own limit for one agent, per payment, per day and per month, for at most 90 days,
signed once with the passkey. Within it, a spend is reserved without a further signature; above it, the CFO and a
second person sign that exact request ([agent passports](../../security/agent-passport.md),
[the owner's decision in docs/assurance.md](../../assurance.md)).

## Splitting a payment does not help

Several payments that are each under the limit but pass it together, within the CFO's window, go to the CFO
(structuring; [docs/assurance.md](../../assurance.md)).

Test money only: the Airwallex sandbox and the Alta testnet. Try a dry run of the default rules at
[purseragent.com/for-agents](https://purseragent.com/for-agents).
