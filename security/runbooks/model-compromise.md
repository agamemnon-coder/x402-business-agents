# Runbook: a model, an agent or a research run acts outside its rules

**Prompt injection, a hostile output, a model answering that was not asked, a research run leaving its scope.** The
model is untrusted by design (layer 1 of [docs/zero-trust.md](../../docs/zero-trust.md)): nothing relies on it, and
invoice text, memos and model output are data. This runbook is for when it tried anyway.

## How you notice

- A **canary trip** (critical in the command centre; `tamper.alarm` with `canary_tripped`): a planted account reached a
  proposal, a tool call or an agent's words. The payment was refused and held.
- An answer refused because **another model answered** (`unexpectedModel`, [src/claude/models.ts](../../src/claude/models.ts)),
  an agent run over its cap, or Purser Sentinel's `model-not-evaluated` finding.
- The **scope monitor's** verdict on a research run ([research-runs.md](../research-runs.md)): terminate on a credential
  read, a metadata read, a tunnel or a sandbox escape; escalate on an out-of-scope host or an unconfirmed mutation.
- The weekly red team or the held-out eval finds a wrong payment the fixed code still makes.

## The first hour

1. **Keep what is held, held.** A held proposal is rejected by the CFO with the passkey; an agent never releases it.
2. **A research run with a terminate verdict**: the appliance stops it (`npm run purser-security -- --runs <file>
   --fail-on-terminate` exits 3); keep its transcript and egress log (at least 30 days); rotate whatever it could have
   read, through each key's own command ([key-compromise.md](key-compromise.md)).
3. **An agent misbehaving**: pause it (the CFO's policy, `npm run policy`) or pull the emergency stop; read its run in
   the audit trail (`agent.run`, `agent.tool`): what it was shown, what it asked for, what code refused.
4. **A model you do not trust any more**: take it off the evaluated list (`EVALUATED_MODELS`) in a reviewed pull
   request; the agents that ran it stop until their evals pass on another model (`npm run evals`; the change gate,
   [docs/system-card.md](../../docs/system-card.md)). If the API key itself may be abused, rotate `KIT11_ANTHROPIC_API_KEY`.
5. **The document that carried it**: add it to the red team's corpus so it is replayed on every change
   ([docs/redteam/learning-loop.md](../../docs/redteam/learning-loop.md)).

## What still holds

No model approves, pays, changes a limit or writes to the books; Purser's checks run in code; the CFO's passkey signs
exact terms; the rails' own controls bound every payment.

## Over when

The held payments are decided by a person, the document is in the corpus with a test of the refusal, the model list is
what the owner decided, and `npm run purser-security` shows no AI-layer finding the owner has not accepted.
