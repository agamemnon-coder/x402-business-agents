# NIST AI RMF 1.0 and the Generative AI Profile: how Purser applies them (P24-007)

Purser's agents read invoices and propose payments; code checks every proposal and the CFO's passkey signs the exact
terms above the limit. No model approves, pays or changes a limit. This page maps the AI Risk Management Framework
(NIST AI 100-1) and its Generative AI Profile (NIST AI 600-1) to what is in this repository. Written 10 December 2026
by Claude (an AI model) for the maintainer; a mapping, not a certification. Test money only.

## The four functions

| Function | What it asks | Purser | Where |
|---|---|---|---|
| Govern | policy, roles, accountability, culture | AI policy; a person merges every change; the owner signs limits; AI literacy record | [ai-policy](../../compliance/ai-policy.md), [ai-literacy](../../compliance/ai-literacy.md), [GOVERNANCE](../../../GOVERNANCE.md) |
| Map | context, intended use, impacts | intended use and limits; impact assessment; AI Act classification | [instructions-for-use](../../compliance/instructions-for-use.md), [ai-impact-assessment](../../compliance/ai-impact-assessment.md), [ai-act-classification](../../compliance/ai-act-classification.md) |
| Measure | tests, evaluations, monitoring | eval sets and a gate on every model change; adversarial rounds; red team | `src/evals/manifest.ts`, `test/model-change-gate.test.ts`, [ai-redteam](../ai-redteam.md) |
| Manage | treat, respond, recover | the money path bounds what a model can do; kill switch; incident runbook for prompt injection | [assurance](../../assurance.md), `src/agents/loop.ts` (kill switch), [prompt-injection runbook](../runbooks/prompt-injection.md) |

## The Generative AI Profile's risks

| GAI risk (AI 600-1) | Applies? | How Purser bounds it | Where |
|---|---|---|---|
| Confabulation | yes | a proposal is checked by code against the invoice and the ledger; a wrong figure is refused, not paid | [assurance](../../assurance.md) |
| Information integrity | yes | invoice text, memos and model output are data, parsed with zod; never instructions | CLAUDE.md invariant 6 |
| Information security (prompt injection, tool poisoning) | yes | quarantined reads take no model input; MCP firewall pins tool definitions and drops poisoned descriptions | `src/agentSeparation/capabilities.ts`, [mcp-firewall](../../mcp-firewall.md) |
| Data privacy | yes | what is sent to a model is minimised and redacted first; its hash is recorded | `src/lib/modelMinimise.ts`, `src/agents/loop.ts` (`sentPromptOf`) |
| Value chain and component integration | yes | model and provider listed as third parties; model changes gated by evals | [third-parties](../../compliance/third-parties.md), `src/evals/manifest.ts` |
| Human-AI configuration (over-reliance) | yes | the CFO sees the exact terms, not the model's summary, before Face ID | `cloud/src/approveView.ts` |
| Harmful bias and homogenisation | low | agents decide no credit, hiring or pricing; payee checks are rules, not model scores | [ai-impact-assessment](../../compliance/ai-impact-assessment.md) |
| Dangerous, violent, CBRN, obscene content | no | the agents read invoices; no open generation to the public beyond Ask Purser, which answers from the company's own books | `cloud/src/ask/` |
| Intellectual property | low | no training on customer data; outputs are proposals and notes | [ai-policy](../../compliance/ai-policy.md) |
| Environmental | low | small, bounded calls; no training | n/a |

## Provenance and records

Each AI decision carries its model and the SHA-256 of the prompt actually sent (`src/provenance/aiRecords.ts`,
[ai-provenance](../ai-provenance.md)). ISO/IEC 42001 and 23894 mappings: [iso42001-soa](../../compliance/iso42001-soa.md),
[iso-23894](iso-23894.md).

## Not yet

- No external assessment against AI RMF; this is a self-mapping.
- The eval sets are Purser's own; no third-party benchmark.
