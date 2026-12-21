---
slug: what-is-agentic-accounts-payable
lang: en
description: Agentic accounts payable means AI agents do the work of paying supplier invoices (reading, checking, coding, proposing the payment) while people keep the approval. What that looks like in Purser, with the code and records.
---

# What is agentic accounts payable?

**Short answer:** agentic accounts payable (AP) is paying supplier invoices with AI agents that do the work, reading
the invoice, checking it, coding it to the books and proposing the payment, while a person keeps the decision to pay
above a limit. The agents act; they do not hold the authority to move money on their own.

## How it differs from AP automation

Classic AP automation extracts fields and routes an invoice through fixed rules. In agentic AP, an AI agent decides the
next step for each invoice with its own tools: pay, ask the CFO, hold or reject. The difference that matters for a
finance team is where the authority sits. In Purser it sits in code and with the CFO, not in the model:

- an agent's decision only reaches the code that enforces the boundary
  ([`src/ap/checkerAgent.ts`](../../../src/ap/checkerAgent.ts));
- within the CFO's limit, code may approve an invoice's payment on its own; above it, only the CFO's passkey can
  ([docs/assurance.md](../../assurance.md), first row);
- the payment runs only on the terms the CFO signed ([`beginExecution`](../../../src/policy/approvals.ts)).

## The agents in Purser

| Agent | What it does | Code |
|---|---|---|
| Reader | Reads the invoice; a reading is used only when it passes a check | [`src/ap/read.ts`](../../../src/ap/read.ts) |
| Checker | Decides pay, ask the CFO, hold or reject | [`src/ap/checkerAgent.ts`](../../../src/ap/checkerAgent.ts) |
| Coder | Picks the ledger account, VAT code and cost centre per line | [`src/ap/coderAgent.ts`](../../../src/ap/coderAgent.ts) |
| Payer | Proposes the rail, the day and the currency it is paid from | [`src/ap/payerAgent.ts`](../../../src/ap/payerAgent.ts) |

When Claude is unavailable or does not decide, code's own checks decide, and the audit log says so.

## Related

- [How can AI agents pay supplier invoices safely?](ai-agents-pay-supplier-invoices-safely.md)
- [How does a CFO approve an AI payment with a passkey?](cfo-passkey-signature-ai-payment.md)

Test money only: Purser runs on the Airwallex sandbox and the Alta testnet, with no customers yet
([business model](../../business/model.md)).
