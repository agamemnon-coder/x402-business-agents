---
slug: x402-vs-card-payments-for-agents
lang: en
published: 2026-12-21
updated: 2026-12-21
description: x402 or a card for an AI agent's purchases? What each is good for, how each is limited, and how one set of limits covers both. Test money only.
---

# x402 vs card payments for AI agents: which should an agent use?

**Short answer:** use x402 when the seller is an API that answers HTTP 402 and wants small payments per call,
settled on chain; use a card when the seller already takes cards and the purchase needs the protections and controls of
card rails. Either way, the limit should sit outside the agent. Purser uses both, under the same company limits, on test
money only.

## What each one is

| What differs | x402 | Company card |
|---|---|---|
| How it is paid | The server answers HTTP 402 with payment requirements; the agent pays and retries with the payment in a header | The agent uses a virtual card issued to it, at a merchant that takes cards |
| Good for | Per-call API payments, machine to machine | Merchants that take cards, subscriptions, tools |
| Where a limit can sit | The agent's mandate on chain, plus checks before signing | The card's own limits at the issuer, plus checks before charging |
| In Purser | The sourcing agent pays suppliers' x402 offers on the Alta testnet ([`payUnderMandate`](../../../src/metal/pay.ts)) | Each agent has a virtual Visa card in the Airwallex sandbox with the CFO's limits ([run record](../../runs/2026-10-29-cards.md)) |

## One set of limits for both

In Purser the same checks run before either rail is used: [`reserveSpend`](../../../src/policy/holds.ts) refuses before
anything is signed or charged. Then the rail enforces its own limit: Alta refuses on chain what is over the mandate,
and the card's limits are synced at Airwallex ([CFO policy](../../cfo-policy.md)). Airwallex's announcement of the
hackathon winners described it this way: "Purser used a single codebase to enforce the same company spend limits
across Visa cards, bank payouts, and onchain mandates on Alta"
([the record of that announcement](../../evidence/airwallex-hackathon-2026.json)).

## Recorded runs

- x402 on the Alta testnet: in the main run of 3 November 2026 both test shops answered 402 with an x402 offer, and
  every payment of the run is listed with its testnet transaction
  ([run record](../../runs/2026-11-03-main-run.md), [transactions](../../runs/2026-11-03-main-run-metal-transactions.md)).
- Cards in the Airwallex sandbox: [run record of 29 October 2026](../../runs/2026-10-29-cards.md).

purseragent.com also has one x402 endpoint of its own on the Alta testnet, a signed proof for 0.01 test USDZ per call
([agent commerce](../agent-commerce.md)). Test money only: no mainnet network, no real cards.
