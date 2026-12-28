---
slug: ai-agents-pay-supplier-invoices-safely
lang: en
published: 2026-12-21
updated: 2026-12-24
description: Let agents propose, let code check, and let the CFO sign the exact terms above a limit. How that works, with code and test records.
---

# How can AI agents pay supplier invoices safely?

**Short answer:** let the agents read and propose, never approve. Code checks every proposal against the CFO's
rules; above the CFO's limit, the CFO signs a hash of the exact payment terms with a passkey (Face ID); the bank call
runs only if the terms still match that signature. If one cent changes after the signature, nothing is paid. This is
how Purser works, on test money only.

What the law asks, and which proof to keep, is in [may AI pay your invoices](may-ai-pay-your-invoices.md).

## The four steps

1. **Agents read and propose.** In Purser, Claude agents read a supplier invoice ([`src/ap/read.ts`](../../../src/ap/read.ts)),
   decide whether to pay, ask the CFO, hold or reject it ([`src/ap/checkerAgent.ts`](../../../src/ap/checkerAgent.ts)), code
   its lines to ledger accounts ([`src/ap/coderAgent.ts`](../../../src/ap/coderAgent.ts)) and propose how and when it is paid
   ([`src/ap/payerAgent.ts`](../../../src/ap/payerAgent.ts)). In each, only the agent's action reaches code that enforces
   the boundary.
2. **Code checks.** Before anything is signed or charged, [`reserveSpend`](../../../src/policy/holds.ts) checks the agent's
   identity, the CFO's stops and caps, the mandate's cap and budget, and velocity. A refusal means nothing is signed.
3. **The CFO signs the exact terms.** Above the limit, the terms are hashed ([`termsHash`](../../../src/lib/terms.ts), SHA-256
   of canonical JSON) and the CFO's passkey signs SHA-256("purser/approve/v1" || that hash)
   ([`src/lib/challengeDomain.ts`](../../../src/lib/challengeDomain.ts)). No model, agent, tool or API can approve.
4. **The executor re-checks.** Every executor starts with [`beginExecution`](../../../src/policy/approvals.ts), which
   re-hashes the stored terms and runs nothing unless they match the approved hash, inside the approval's window.

## What else must hold

- **Never pay twice.** The payout row is written before the bank is called, and the request id is derived from the
  company's key and the bill ([`payoutRequestId`](../../../src/payouts/requestId.ts)), so a retry or a restored backup sends
  the same id.
- **Invoice text is data, not instructions.** Supplier text, memos and model output are parsed with zod before use
  ([fraud and prompt injection](../../fraud-and-injection.md)).
- **Duplicates and changed bank details are stopped.** An invoice already paid is refused, and a new bank account is
  blocked until a person records the supplier's confirmation and the CFO approves the change
  ([the assurance case](../../assurance.md)).

Each of these promises is listed with the function that enforces it and its tests in
[docs/assurance.md](../../assurance.md).

## Is this live?

No real money moves. Purser runs on the Airwallex sandbox and the Alta testnet, and has no customers yet
([business model](../../business/model.md)). Try it with test money at [purseragent.com/try](https://purseragent.com/try).
