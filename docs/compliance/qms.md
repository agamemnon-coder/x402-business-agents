<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Quality management system: an outline

**The procedures EU AI Act Art. 17(1) lists, one by one, each pointing at the procedure Purser follows today and saying what is not yet in place.**

[![Version 1.1](https://img.shields.io/badge/version-1.1-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Review by 2027-05-26](https://img.shields.io/badge/review_by-2027--05--26-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![EU AI Act Art. 17](https://img.shields.io/badge/EU_AI_Act-Art._17%281%29-007f78?style=flat-square&labelColor=0b1c2c)](controls.md#eu-ai-act-regulation-eu-20241689)&nbsp;[![People: one maintainer](https://img.shields.io/badge/people-one_maintainer-46596a?style=flat-square&labelColor=0b1c2c)](#accountability)&nbsp;[![Audited: no](https://img.shields.io/badge/audited-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[The cycle](#the-cycle) · [Art. 17(1)](#the-procedures-art-171) · [Post-market](#h-post-market-monitoring) · [Accountability](#accountability) · [Not yet](#what-is-not-in-place)

</div>

## Document control

| Owner | Version | Approved by | Written | Review by |
|---|---|---|---|---|
| The maintainer, as AI system owner | 1.1: a written post-market monitoring plan and an AI incident process (21 Dec 2026) | The maintainer (no second approver exists yet: [GOVERNANCE.md](../../GOVERNANCE.md)) | 26 November 2026; 21 December 2026 | 26 May 2027, with the AI policy |

> [!IMPORTANT]
> **Test money / sandbox; adopt and adapt before production. Not legal advice.** Art. 17 binds the provider of a
> high-risk AI system; on Purser's own reading ([ai-act-classification.md](ai-act-classification.md)) Purser is not one,
> and this outline is written voluntarily. Art. 17(2) lets the system be proportionate to the size of the provider:
> Purser is one maintainer, CI and the change rules, and this page writes those down as one system. A business that
> deploys Purser adds its own people and procedures. Nobody has audited Purser against it.

## The cycle

```mermaid
flowchart LR
  D["Design<br/>a pull request,<br/>the AI policy's rules"] --> V["Verify<br/>CI: tests, types, Semgrep,<br/>gitleaks, hostile-model eval"]
  V --> R["Release<br/>signed, with provenance"]
  R --> M["Monitor<br/>audit rows, refusals,<br/>monthly evidence"]
  M --> I{"Incident or<br/>review due?"}
  I -- "yes" --> A["Act<br/>stop, fix, record"]
  A --> D
  I -- "no" --> M
  classDef step fill:#0ea5e9,stroke:#1f2937,color:#fff
  classDef watch fill:#10b981,stroke:#1f2937,color:#fff
  classDef act fill:#f43f5e,stroke:#1f2937,color:#fff
  class D,V,R step
  class M watch
  class A act
```

## The procedures (Art. 17(1))

| Art. 17(1) | What it asks for | Purser's procedure today | Where |
|---|---|---|---|
| (a) | A strategy for regulatory compliance, including how modifications are managed | The classification against Art. 5, Annex III and Art. 50, redone when an agent or feature is added; the control map of nine frameworks with every gap listed; a change through a pull request only | [ai-act-classification.md](ai-act-classification.md), [controls.md](controls.md), [CONTRIBUTING.md](../../CONTRIBUTING.md) |
| (b) | Design, design control and design verification | The principle that no model output moves money, not negotiable in review; each guardrail tested where it lives | [ai-policy.md](ai-policy.md#the-principle-no-model-output-moves-money), [assurance.md](../assurance.md) |
| (c) | Development, quality control and quality assurance | Every change through a pull request and CI: tests, type checks, lint, Semgrep, gitleaks, OSV-Scanner, CodeQL; Actions pinned by SHA (PC-21, PC-32) | `.github/workflows/ci.yml`, [releasing.md](../releasing.md) |
| (d) | Examination, test and validation before, during and after development, and how often | The hostile-model eval on every change in CI; the real-model evals before a model is changed ([ai-policy.md](ai-policy.md#acceptable-use-of-claude-agents)); held-out adversarial sets committed before their first run; red team, tamper matrix, fuzzing, chaos | [ai-technical-documentation.md](ai-technical-documentation.md#g-validation-and-testing), [agent-evals.md](../agent-evals.md) |
| (e) | Technical specifications and standards applied | No harmonised standard; the frameworks mapped in the control map | [ai-technical-documentation.md](ai-technical-documentation.md#7-standards-applied) |
| (f) | Data management: collection, labelling, storage, retention and the rest | Purser trains no model. Each table classified with its personal and credential columns; retention per kind of record; each model reading logged with a hash of its input (PC-16, PC-18, PC-31) | [data-classification.md](../security/data-classification.md), [retention.md](retention.md), [gdpr.md](gdpr.md) |
| (g) | The risk management system of Art. 9 | The impact assessment and its risk register, with owners and a review date | [ai-impact-assessment.md](ai-impact-assessment.md) |
| (h) | Post-market monitoring (Art. 72) | [Below](#h-post-market-monitoring) | |
| (i) | Reporting a serious incident (Art. 73) | [Below](#i-ai-incidents-and-serious-malfunctions); severity classes tied to audit events, the runbook, the record. Art. 73(1) puts the report to the market surveillance authority on the provider; a deployer that finds a serious incident informs the provider at once (Art. 26(5)), and the provider reports. Nothing has been reported: nothing runs outside the sandbox, and on Purser's reading the system is not high-risk | [incident-response.md](incident-response.md#ai-incidents) |
| (j) | Communication with authorities, notified bodies, other operators, customers and others | Security reports through a private route with a response time; everything else as an issue on the repository; no dealings with any authority yet | [SECURITY.md](../../SECURITY.md), [instructions-for-use.md](instructions-for-use.md#1-the-provider) |
| (k) | Record-keeping of all relevant documents and information | Everything in git, every release signed; the ledger's audit log hash-chained, carried out by the signed audit pack and the compliance evidence (PC-10) | [README.md](README.md#run-it), [retention.md](retention.md) |
| (l) | Resource management, including security of supply | The third-party register, with an exit plan per critical or important provider; the reader falls back to the plain parser without the model | [third-parties.md](third-parties.md), [exit-plans.md](exit-plans.md) |
| (m) | An accountability framework for management and staff | [Below](#accountability) | |

### (h) Post-market monitoring

A plan proportionate to a one-maintainer project on test money (Art. 72(1) asks it of high-risk systems; Purser keeps it
as good practice). It is written so that **nobody has to watch a screen**: safety does not rest on monitoring, because
code refuses what is outside a signed limit and a person's passkey signs everything above it; monitoring finds what to
improve. What must reach a person at once reaches them by itself; the rest is read on a fixed day.

**What reaches a person by itself, without looking**

| Signal | How it arrives | Who acts |
|---|---|---|
| A payment waits for the CFO | The approval alert (e-mail, WhatsApp, Slack, Teams), with an AI-written reason labelled "AI review (advice only):" ([cloud/src/alerts.ts](../../cloud/src/alerts.ts)) | The CFO, on the approval page |
| A difference between the ledger and the rails | Raised at once by the hourly reconciliation (PC-15) | The incident lead |
| A security report | The private route in [SECURITY.md](../../SECURITY.md) | The incident lead |
| A model is retiring | The owner records Anthropic's notice in `src/claude/deprecations.ts`; the health page raises it (SEV-3 within 90 days) | The AI system owner, at the next review |

**What is read on a fixed day**

| Signal | Collected by | Read by, when |
|---|---|---|
| Each model reading: model, request id, input hash, token use; each fallback, rejection and spend cap | PC-16 | Meant for the controller, in the monthly evidence (`npm run compliance-evidence`); the role is vacant and no monthly reading is on record |
| The AI incident monitors: `model_unexpected`, `refusal_fallback_spike`, `code_override_spike`, `fooled`, `deprecation_notice` | The system health page, from the ledger ([incident-response.md](incident-response.md#ai-incidents)) | The controller monthly; the owner at each review |
| Refusals, holds, blocks and escalations, each with its reason | PC-11 | The CFO on the dashboard; the controller monthly |
| Approvals signed with the rationale viewed, *n/m* | PC-26 | The controller monthly ([ai-policy.md](ai-policy.md#human-oversight)) |
| The nightly agent run against its regression bands | `docs/runs/agents-nightly/baseline.json` | The owner, when a band is crossed and at each review |
| Pilot customers' reports of a wrong reading, a wrong proposal or a misleading answer | The pilot agreement's contact; an issue on the repository | The AI system owner, within five working days |

**At each review** (and after any SEV-1 or SEV-2 incident) the AI system owner reads these with the risk register
([ai-impact-assessment.md](ai-impact-assessment.md#the-risk-register)) and decides whether an agent, a model, a prompt or
a guardrail changes; a change lands only with its eval run (the change gate). The review is a pull request that records
what was read and what was decided.

**What is not in place yet:** no review has run (the first is due on 26 May 2027); no pilot customer's data has been
collected; the AI incident monitors are on the health page and do not yet push to the owner's phone (an owner decision:
see [What is not in place](#what-is-not-in-place)); the Commission's template for an Art. 72 plan is not used.

### (i) AI incidents and serious malfunctions

The classes, events and runbook are in [incident-response.md](incident-response.md); this is the AI-specific path.

| Step | What | Who | When |
|---|---|---|---|
| 1. Notice | A monitor raises, a CFO or pilot customer reports, anyone fills in the form [A concern about the AI](https://github.com/agamemnon-coder/x402-business-agents/issues/new?template=ai_concern.yml), a review finds: an agent fooled, a wrong reading paid or nearly paid, a misleading Ask Purser answer, an answer from a model Purser did not ask for | Anyone | At once |
| 2. Contain | Switch the agent off (or run with the agents off: code's fallback decides everything, labelled); pull the emergency stop if money could move wrongly; nothing here needs a model | The CFO or the incident lead | SEV-1 within 1 hour, SEV-2 within 4 hours, as [incident-response.md](incident-response.md) sets |
| 3. Classify | By [incident-response.md](incident-response.md) severity. A **serious incident** in the Act's sense (Art. 3(49): death or serious harm to health, serious and irreversible disruption of critical infrastructure, an infringement of fundamental-rights law, or serious harm to property or the environment) is raised as SEV-1 | The incident lead | Same day |
| 4. Tell | The pilot customer whose company it touched, in writing, with what happened and what was stopped. A deployer that finds a serious incident informs the provider at once (Art. 26(5)). Art. 73's report to a market surveillance authority binds providers of high-risk systems; Purser is not one on its reading, so a report is made only on counsel's advice (**Counsel: open**, [ai-act-classification.md](ai-act-classification.md#counsel-open)). Personal data involved: the GDPR breach path ([breach-register.md](breach-register.md)) | The incident lead | Within 72 hours |
| 5. Fix | A change through a pull request with the eval case that would have caught it added to the eval set and run | The maintainer | Before the agent is switched on again |
| 6. Learn | The incident record, the risk register updated, the AI policy reviewed if a rule failed | The AI system owner | At close |

## Accountability

| Role | Today | Accountable for |
|---|---|---|
| AI system owner | The maintainer | This outline, the AI policy, the impact assessment, the technical documentation, the model per agent; stopping an agent or a model |
| Maintainer | @agamemnon-coder | Reviewing and merging every change; signed releases; incident lead |
| Second reviewer, deputy | Vacant | One person holds every role: most changes have no second human reviewer |
| Deployer: CFO, second approver, controller | The deploying business | The limits and approvals; reading the evidence; the incidents it must report |

Roles in full: [ai-policy.md](ai-policy.md#roles) and [docs/security/roles.md](../security/roles.md). What each role must
know: [ai-literacy.md](ai-literacy.md).

## What is not in place

- **A second person.** One maintainer holds every role; there is no deputy and no independent review of a change.
- **A review that has run.** The procedures above are in use, but the review that closes the cycle is due on 26 May 2027.
- **Signed test reports.** Test records are dated and committed; none is signed by a responsible person.
- **An audit.** Nobody has audited this system against Art. 17 or any standard.
- **A push for AI incidents.** The AI incident monitors are read on the health page; none pushes to a phone yet, so a
  SEV-2 model incident waits for the monthly read unless someone looks. Code still refuses what is outside a signed limit.

## See also

[ai-technical-documentation.md](ai-technical-documentation.md) · [ai-policy.md](ai-policy.md) ·
[ai-impact-assessment.md](ai-impact-assessment.md) · [incident-response.md](incident-response.md) · [controls.md](controls.md)
