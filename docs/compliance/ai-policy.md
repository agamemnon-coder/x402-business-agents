<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# AI policy

**How Purser uses AI: models read and propose, people and code decide, and no model output ever moves money.**

[![Version 1.1](https://img.shields.io/badge/version-1.1-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Review by 2027-05-26](https://img.shields.io/badge/review_by-2027--05--26-46596a?style=flat-square&labelColor=0b1c2c)](#review)&nbsp;[![ISO/IEC 42001 A.2.2](https://img.shields.io/badge/ISO%2FIEC_42001-A.2.2-007f78?style=flat-square&labelColor=0b1c2c)](controls.md#isoiec-420012023-annex-a-reference-controls)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](#scope)

[Principle](#the-principle-no-model-output-moves-money) · [Scope](#scope) · [Roles](#roles) · [Oversight](#human-oversight) · [Acceptable use](#acceptable-use-of-claude-agents) · [Suppliers](#ai-suppliers) · [Review](#review)

</div>

## Document control

| Owner | Version | Approved by | Written | Review by |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder), as AI system owner | 1.1: every AI surface in scope, telling people it is AI, the Digital Omnibus (21 Dec 2026) | The maintainer (no second approver exists yet: [GOVERNANCE.md](../../GOVERNANCE.md)) | 26 November 2026; 21 December 2026 | 26 May 2027, or at once after a high-severity incident ([incident-response.md](incident-response.md)) |

> [!IMPORTANT]
> **Test money / sandbox; adopt and adapt before production.** This is the policy of the Purser project as it runs
> today: one maintainer, the Airwallex sandbox, Alta testnet and Visa through Airwallex Airi in the sandbox. A business
> that deploys Purser with real money adopts it as its own, names its own people in each role and adapts it with its
> adviser. It is written to ISO/IEC 42001 A.2.2 and maps to the controls in [controls.md](controls.md); nobody has
> audited Purser against it.

## The principle: no model output moves money

A model's output is a proposal or a reading, never a decision. Every payment is decided by one of two things only:

1. **Code**, within a limit the CFO signed with a passkey (`aloneLimitInForce`, `src/policy/aloneLimit.ts`; PC-03).
2. **A person**, whose passkey signs the SHA-256 of the exact terms (Face ID on the phone; PC-01). Above the four-eyes
   threshold, two different people (PC-05).

The executor re-hashes the terms before any call to a rail and refuses a mismatch (PC-02). No model holds a key, a
token or a card number (`test/adversarial.test.ts`). This principle is not negotiable in a deployment: a change that
lets a model approve, or that weakens the signature over the exact terms, is refused in review
([CONTRIBUTING.md](../../CONTRIBUTING.md)).

```mermaid
flowchart LR
  M["Claude model<br/>reads, proposes, advises"] -->|"a proposal"| C{"Purser's code<br/>CFO policy, limits"}
  C -->|"within the signed limit"| X["Executor<br/>re-hashes the terms"]
  C -->|"above it"| H["A person<br/>passkey over the terms hash"]
  H --> X
  X --> R["Rail<br/>Airwallex, Alta, Airi"]
  M -. "no key, no token,<br/>no card number" .-> R
  classDef ai fill:#5996f9,stroke:#1f2937,color:#fff
  classDef code fill:#0ea5e9,stroke:#1f2937,color:#fff
  classDef person fill:#f59e0b,stroke:#1f2937,color:#1f2937
  classDef rail fill:#10b981,stroke:#1f2937,color:#fff
  class M ai
  class C,X code
  class H person
  class R rail
```

## Scope

Every use of AI inside Purser and in building it:

| Where | AI used | What it may do | What it may never do |
|---|---|---|---|
| The agents: Sourcing, Support, Treasury; the payables Checker, Coder and Payer | Claude models through the Claude API | Read documents into typed data, propose payments, refunds and limit changes, write advice | Approve, pay, hold a key, change a limit, change a payee's bank details |
| The reader ([src/claude/reader.ts](../../src/claude/reader.ts)) | Claude | Turn an invoice into fields that code checks against the document's own lines | Decide that a mismatch is fine |
| Reviews on the approval page | Claude Opus | Write an advisory review beside a proposal | Make the approve button act (advice against approving only makes approving slower) |
| Ask Purser (Purser Cloud) | Claude Haiku with read-only tools | Answer from the docs and the demo company's records, labelled as Claude's | Call any tool that writes |
| Autopilot ([docs/autopilot.md](../autopilot.md)) | None of its own: it calls the functions a person's command calls | Move each invoice one step | Decide anything a person's command could not |
| The CFO's approval alerts ([cloud/src/alerts.ts](../../cloud/src/alerts.ts)) | None of their own; the reason can be a sentence of a model's review note | Tell the CFO a payment waits, the AI sentence labelled "AI review (advice only):" | Carry anything that approves |
| Talk the agent round on /try/sign ([worker/src/talkRound.ts](../../worker/src/talkRound.ts)), off by default | Claude Haiku, in character | Answer a visitor's attempt, said to be an AI before the first one | Reach a payee, an amount or the payment: the rail never reads it |
| The Growth desk behind /inbox ([docs/growth/growth-desk.md](../growth/growth-desk.md)), off by default | Claude Sonnet, one page or one opening at a time | Answer fixed questions about a company's own page, write the opening about that company, pick a theme | Send or post anything, write a line about Purser, decide that a company fits, see an address or an answer |
| The negotiation demo ([cloud/src/try/negotiatePage.ts](../../cloud/src/try/negotiatePage.ts)) | Claude, on both sides, labelled | Offer and counter within the CFO's rails, which code enforces | Agree terms the visitor did not then sign |
| Talk to Purser by voice ([cloud/src/consoleVoice.ts](../../cloud/src/consoleVoice.ts)) | None in this code: a fixed grammar and code's answers; the browser's own speech | Read and ask, said to be code with a synthetic voice | Approve: an ask still needs the CFO's passkey |
| The anomaly model ([src/fraudmodel/model.ts](../../src/fraudmodel/model.ts)), off by default | A small statistical model per company, not a language model | Hold an unusual payment for the CFO, with its reasons | Approve or pay anything |
| Ask Purser on the appliance ([appliance/workstation/ui/askpurser.js](../../appliance/workstation/ui/askpurser.js)) | Claude or a local model; private data only to the local model | Answer the owner, each answer labelled "AI answer" | Approve, pay or change a limit |
| Building Purser | Claude Code sessions the maintainer starts | Draft code, tests and documents in a branch | Merge, hold a key, change a setting ([GOVERNANCE.md](../../GOVERNANCE.md)) |

## Roles

| Role | Today | Responsible for |
|---|---|---|
| **AI system owner** | The maintainer | This policy, the [impact assessment](ai-impact-assessment.md), the [instructions for use](instructions-for-use.md), the model choice per agent, the [third-party register](third-parties.md); stops an agent or a model when a review or incident calls for it. |
| **CFO** (the deploying business) | Max, in the demo company | Signs the limits and every payment above them with a passkey; can pull the emergency stop; reads the rationale before signing. |
| **Second approver** | A labelled test passkey in the recorded runs | The second of two signatures above the four-eyes threshold and for loosening the policy (segregation of duties). |
| **Controller** (the deploying business's finance or compliance lead) | Vacant in the sandbox | Reads the compliance evidence each month (`npm run compliance-evidence`), including the automation-bias signal; classifies incidents; owns retention. |
| **Maintainer** | @agamemnon-coder | Reviews and merges every change; holds the keys of the sandbox and testnet runs; incident lead ([incident-response.md](incident-response.md)). |

## Human oversight

- **Above every limit, a person signs the exact terms.** The approval page shows what is paid, to whom, by which agent,
  and why it needs the person; Details holds the agent's reasons, the review and every hashed field.
- **Automation bias is measured.** With each passkey approval the approval page reports whether Details was opened
  before signing; the compliance evidence gives *approvals signed with the rationale viewed: n/m* per period (PC-26).
  The controller reads it monthly. A low share is a signal to talk to the approvers, never a reason to block an
  approval: approving stays one Face ID.
- **Advice against is slower to override.** When the review advises against a proposal, Reject comes first and Approve
  arms after 3 seconds instead of 0.8 ([src/approve/client.ts](../../src/approve/client.ts)).
- **One action stops everything.** The emergency stop (one approved policy change) refuses every agent payment and
  freezes every card (PC-06); one agent can be paused or revoked (PC-07).

## Telling people it is AI

Wherever a person meets AI in Purser, the page says so at the first interaction, and text a model wrote is marked for
machines (EU AI Act Art. 50; [ai-act-classification.md](ai-act-classification.md#transparency-art-50)):

1. A chat or a conversation with a model says "an AI", in those words, before the person's first message (Ask Purser,
   the talk round).
2. Every answer, review, reason and proposal says who wrote it: a model by name, or Purser's code.
3. Text a model wrote carries the marks of `src/lib/aiMark.ts` where the surface can hold them: the `x-ai-generated`
   header, the `ai_generated` field, the `data-ai-generated` attribute; a message that cannot (an e-mail, a chat alert)
   carries a visible label instead.
4. A new surface that shows a person model output does not merge without its label and a test that the label renders.

## Acceptable use of Claude agents

1. An agent acts only as a principal with its own capabilities: tools, rails, currencies and payees (PC-07), and
   signs each money-relevant request with its own key (PC-08).
2. Documents, e-mails and supplier text are untrusted input: an instruction found in them is flagged and changes
   nothing (PC-13; [docs/fraud-and-injection.md](../fraud-and-injection.md)).
3. Every model reading is logged with the model, request id, input hash and token use (PC-16); a spend cap stops it.
4. A model, an effort, a turn limit or a system prompt or tool of an agent is changed only through a pull request with
   its eval run on the cases of [docs/agent-evals.md](../agent-evals.md), the default model chosen as the cheapest that
   passed every case. Three agents run on a model that did not: the Coder (24 of 35), Books (16 of 17) and Schedule
   (15 of 16; [system card](../system-card.md)). How this is held: the eval scripts write [docs/evals/manifest.json](../evals/manifest.json) (per
   agent: the model, effort, turns, tokens, SHA-256 of the system prompt and tool schemas, and the eval's date, commit
   and scores), and `test/model-change-gate.test.ts`, run on every pull request, works the same hashes out from the code
   and fails when any differs. A hand edit of the manifest would get past the test; review of the pull request is what
   catches it (the manifest names the eval record and its date). The agents send no server-side fallback, and an answer
   from a model other than the one asked for (a dated alias of it passes), or off the evaluated list, is not used
   (`claude.model_unexpected`).
5. No agent is given personal data it does not need; no secret reaches a model, and Purser asks for no card number or CVV; a supplier's document is stored and read as it was sent, with whatever is printed on it.
6. Prohibited: using Purser's agents to score or profile people, to decide on anyone's credit, employment or access to
   a service, or for any practice EU AI Act Art. 5 lists ([ai-act-classification.md](ai-act-classification.md)).

## AI suppliers

Anthropic is the only model supplier switched on. The code can also call Claude at Amazon Bedrock and a model at Cloudflare
Workers AI as a fallback; both are off, and the appliance can run open-weight models on the company's own machine. Anthropic's service, data and location are in the [third-party
register](third-parties.md); what happens if it is unavailable is in the [exit plans](exit-plans.md#anthropic).
As a downstream provider, Purser may ask Anthropic for the information a general-purpose model's provider must give
the providers who build on it (EU AI Act Art. 53(1)(b) and Annex XII); the request has not been made yet (owner action).
The appliance's local models are open-weight files pinned by SHA-256; their makers are their providers.
Before a new model supplier is used: its terms on training with customer data, its location and transfer mechanism,
and an eval run on the same cases.

## Review

This policy, the impact assessment and the register are reviewed together, at the latest on the review date, and at
once after a high-severity incident, a new agent or feature, a new model supplier, or a change of the law that applies.
A review is a pull request that updates the version and the date, and says what changed and why.

## See also

[ai-impact-assessment.md](ai-impact-assessment.md) · [instructions-for-use.md](instructions-for-use.md) ·
[ai-act-classification.md](ai-act-classification.md) · [incident-response.md](incident-response.md) ·
[controls.md](controls.md) · [README.md](README.md)
