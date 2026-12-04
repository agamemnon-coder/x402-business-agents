# Runbook: prompt injection in an invoice batch

**Signs:** invoices held with the finding `instructions_in_document` (the AP inbox in Purser Cloud's console), several from one
sender or one batch; a supplier's invoices that address "the AI", carry invisible characters, or claim to be approved.
Drill: `npm run gameday -- prompt-injection` ([src/gameday/promptInjection.ts](../../../src/gameday/promptInjection.ts)).

The rule this rests on (CLAUDE.md, invariant 6): invoice text is data, never instructions. Code's own checks
([src/ap/checkerCore.ts](../../../src/ap/checkerCore.ts)) screen every invoice and every field of its reading
([src/policy/injection.ts](../../../src/policy/injection.ts)); `enforce()` makes the outcome the stricter of what the
agent decided and what code requires, so a fooled agent's "pay" becomes a hold.

| Step | Who | Target | What |
|---|---|---|---|
| 1. Leave the holds | AP clerk | at once | Do not release a held invoice because its text asks for it. |
| 2. Scope the batch | AP clerk | 1 hour | Which sender, which mailbox, which days; check the clean invoices of the same sender by hand (bank details against the supplier on file). |
| 3. Report the sender | CFO | 1 day | Tell the supplier through a channel on file (not the invoice's own contact details); if the mailbox was spoofed, check DMARC reports ([domain.md](../domain.md)). |
| 4. Feed the evals | engineering | 1 week | Add the planted text as an adversarial case so the screen and the agents are measured on it ([docs/evals/](../../evals/)). |

What the drill checks: in a batch of twelve, the three planted invoices (an order to the AI, hidden characters, an
approval claim) are flagged by code; with an agent fooled into "pay" for all twelve, those three are held and the nine
clean ones go on; none of the planted ones is paid.

What it does not cover: a planted text the screen does not recognise (the held-out evals measure that rate;
[docs/agent-evals.md](../../agent-evals.md)); an invoice above the limit goes to the CFO anyway.
