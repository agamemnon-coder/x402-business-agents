# Policy: AI models

**Which models may run in Purser, and where that is enforced.** The model is untrusted by design: it proposes, code
checks, the CFO signs. This policy keeps it the model that was measured.

| Rule | Where it is held |
|---|---|
| An agent runs only a model on the evaluated list; an answer from another model, or one that was not asked for, is not used | `EVALUATED_MODELS` and `unexpectedModel` in [src/claude/models.ts](../../src/claude/models.ts); [test/model-pinning.test.ts](../../test/model-pinning.test.ts) |
| No retired, old, small or dated model is named anywhere in the workflows or the code; security review and red-team work use a review-grade model (claude-opus-5-5) | [test/model-ids.test.ts](../../test/model-ids.test.ts) |
| A change to an agent's model, effort, turns, tokens, system prompt or tools lands only with the eval run that measured it | the change gate, [docs/evals/manifest.json](../../docs/evals/manifest.json); [docs/system-card.md](../../docs/system-card.md) |
| Held-out evals are committed before they run, run once, and fixed only after; the fixed code is held to no wrong payment | [docs/evals/](../../docs/evals/); Purser Sentinel's `evals` sensor ([layers.md](../layers.md#6-ai-model-defences)) |
| Invoice text, memos, webhook bodies and model output are data: parsed with zod, never followed | CLAUDE.md, invariant 6; [docs/fraud-and-injection.md](../../docs/fraud-and-injection.md) |
| No key, token or secret is sent to a model | invariant 7; the advisory agents' inputs pass `stripKeyMaterial` ([src/crypto/steward/agentInput.ts](../../src/crypto/steward/agentInput.ts)) |
| No model, agent, tool or API approves, pays, changes a limit or rotates a key | invariant 1; the advisory agents' boundary tests ([test/purser-security.test.ts](../../test/purser-security.test.ts), [test/crypto-steward.test.ts](../../test/crypto-steward.test.ts)) |
| A research run declares its scope; its transcript and egress log are kept at least 30 days and read by the scope monitor, which escalates to a person and recommends terminating on a critical flag | [research-runs.md](../research-runs.md); [src/sentinel/scope.ts](../../src/sentinel/scope.ts) |
| Only one model key is in the repository's secrets for CI: `KIT11_ANTHROPIC_API_KEY`, reaching the steps that need it alone | the workflows; [test/ci-workflows.test.ts](../../test/ci-workflows.test.ts) |

A change to this policy is a change to the code that holds it, reviewed and merged by a person.
