<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Incident response and classification

**Which recorded events are incidents, how severe, who acts and who is told, and the record each incident leaves.**

[![Version 1.0](https://img.shields.io/badge/version-1.0-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Review by 2027-05-26](https://img.shields.io/badge/review_by-2027--05--26-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![DORA Arts. 17 to 19](https://img.shields.io/badge/DORA-Arts._17_to_19-007f78?style=flat-square&labelColor=0b1c2c)](controls.md)&nbsp;[![SOC 2 CC7.3, CC7.4](https://img.shields.io/badge/SOC_2-CC7.3%2C_CC7.4-007f78?style=flat-square&labelColor=0b1c2c)](controls.md)&nbsp;[![Reported to an authority: never, sandbox](https://img.shields.io/badge/reported_to_an_authority-never%2C_sandbox-46596a?style=flat-square&labelColor=0b1c2c)](#reporting-to-an-authority)

[Classes](#severity-classes) · [Runbook](#the-runbook) · [Roles](#roles) · [Communication](#communication-plan) · [Breaches](#personal-data-breaches) · [Authority](#reporting-to-an-authority) · [Template](#the-incident-record)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer, as incident lead | 1.0 | 26 November 2026 | 26 May 2027, and after every SEV-1 or SEV-2 incident |

> [!IMPORTANT]
> **Test money / sandbox; adopt and adapt before production.** No incident in this repository has ever been reported to
> an authority, and the [breach register](breach-register.md) is empty. Purser is not a financial entity or an entity
> NIS2 covers, and it moves test money only. For a company's data in Purser Cloud it is the company's processor: the
> company reports, and Purser tells the company first ([below](#personal-data-breaches)). For its own activities (the
> website, the demo, Ask Purser, pilot and privacy requests, the platform's security log:
> [gdpr.md](gdpr.md#purser-as-controller-art-301-and-art-13)) Purser is the controller and reports itself. This page
> gives the classes, the steps and the templates. ISO/IEC 42001 A.8.4, SOC 2 CC7.3 and CC7.4, DORA Arts. 17 to 19,
> GDPR Arts. 33 and 34 and NIS2 Art. 21(2)(b) map here ([controls.md](controls.md), PC-29).

## Severity classes

Every class starts from an audit event Purser writes (PC-11, PC-13, PC-14; [controls.md](controls.md)). An event is
**evaluated** by the controller within the time in the last column; the controller decides whether it is an incident
and which class, and writes that in the incident record below. The classes use DORA Art. 18(1)'s criteria by name:
clients and counterparts affected, duration, data lost, critical services, economic impact.

| Class | Criteria | Events that open an evaluation | Evaluate within |
|---|---|---|---|
| **SEV-1 critical** | Money may have moved without a valid approval; the ledger's integrity is in doubt; a key that signs or pays has leaked | `execution.refused_ledger_tampered`, `audit.checkpoint_refused`, `airwallex.disagrees` (a payout or conversion Purser did not make), a leaked key reported by anyone | 1 hour |
| **SEV-2 high** | A control was attacked or misconfigured and held, but may not hold next time; a critical provider is down for more than 4 hours | `airwallex.webhook_refused`, `principal.identity_refused` (more than one in an hour), `passkey.refused` (repeated), `reconcile.difference`, `velocity.tripped` | 4 hours |
| **SEV-3 medium** | A fraud or injection attempt stopped as designed; a payment held for a person | `invoice.fraud_suspected`, `document.injection_flagged`, `payment.anomaly_held`, `payee.change_requested` | 1 working day |
| **SEV-4 low** | A control doing its daily work | `refund.refused`, `sweep.held`, `proposal.rejected`, `claude.fallback`, `claude.capped` | The monthly evidence review |

A SEV-3 or SEV-4 event that repeats, or that a person cannot explain, is raised one class. An event not in the table is
classed by its criteria.

### AI incidents

Incidents that are the model's, not code's (v1.7.0, AI-governance review). The system health page (`npm run
dashboard`, /system-health and its JSON) raises each one from the ledger over the last 24 hours, with the threshold
below; the thresholds are constants in `src/dashboard/health.ts` (AI_INCIDENT_THRESHOLDS), and
`test/ai-incidents.test.ts` holds this table to them. The monitors only read: they move nothing and stop nothing. A
raised monitor opens an evaluation like any event above.

| Monitor | What it is | Read from | Threshold and class |
|---|---|---|---|
| `model_unexpected` | An answer from a model other than the one asked for (or a dated alias of it), or off the evaluated list (`src/claude/models.ts`): not used, code's fallback decided. The agents and the reader send no server-side fallback, so this means Anthropic served a model Purser did not ask for | `claude.model_unexpected` | 1 or more in the last 24 h: SEV-2 |
| `refusal_fallback_spike` | Refusals and fallbacks to code, as a share of Claude calls and agent runs | `claude.fallback`, `agent.run` ended unavailable, over `claude.read`, `claude.fallback` and `agent.run` | 25% or more of at least 8 in the last 24 h: SEV-3 |
| `code_override_spike` | Decisions by Claude that code overrode, as a share of them | `ap.checker_decided`, `ap.payer_proposed` with source claude | 20% or more of at least 10 in the last 24 h: SEV-3 |
| `fooled` | The agent said pay on an invoice code stopped as planted or fraudulent (an injected instruction, possible fraud, changed or invalid bank details, a duplicate, an unverified sender). Code held it, so no money moved; it is still a model incident: the agent was fooled | `ap.checker_decided` with source claude, action pay, and a finding of `src/dashboard/health.ts` FOOLED_FINDINGS | 1 or more in the last 24 h: SEV-2 |
| `deprecation_notice` | Anthropic announced the retirement of a model the product uses. The owner records the notice in `src/claude/deprecations.ts` (nothing reads Anthropic's page automatically) | that list | retiring within 90 days: SEV-3; retired: SEV-2 |

For a model incident the containment is the agent's switch (pause it, or run with the agents off: code's fallback
decides everything, labelled), then a fix that lands with its eval run (the change gate,
[ai-technical-documentation.md](ai-technical-documentation.md#f-changes-decided-in-advance)). Art. 73 of the EU AI Act
puts the report of a serious incident to the market surveillance authority on the provider; a deployer that finds one
informs the provider at once (Art. 26(5)), and the provider reports. Nothing has been reported: nothing runs outside
the sandbox.

## The runbook

```mermaid
flowchart TB
  D["Detect<br/>an audit event, an alert,<br/>a report to SECURITY.md"] --> E{"Evaluate<br/>controller: incident?<br/>which class?"}
  E -- "not an incident" --> N["Note it in the<br/>monthly evidence review"]
  E -- "SEV-1 or SEV-2" --> S["Contain<br/>emergency stop (freeze),<br/>pause or revoke the agent,<br/>rotate the key"]
  E -- "SEV-3 or SEV-4" --> F["Fix<br/>a person decides the held item"]
  S --> I["Investigate<br/>audit pack of the period,<br/>npm run verify, reconcile"]
  I --> R["Recover<br/>runbook steps; lift the stop<br/>with the passkey"]
  R --> C["Close<br/>incident record, lessons,<br/>review the AI policy"]
  F --> C
  S -.-> T["Tell<br/>communication plan"]
  classDef detect fill:#0ea5e9,stroke:#1f2937,color:#fff
  classDef decide fill:#f59e0b,stroke:#1f2937,color:#1f2937
  classDef act fill:#f43f5e,stroke:#1f2937,color:#fff
  classDef done fill:#10b981,stroke:#1f2937,color:#fff
  classDef tell fill:#5996f9,stroke:#1f2937,color:#fff
  class D detect
  class E decide
  class S,I,R act
  class F,N,C done
  class T tell
```

The steps for each containment (the emergency stop, a leaked key, an outage, recovery) are in
[docs/runbook.md](../runbook.md), which says which of them were exercised live. The investigation uses the signed audit
pack of the period (`npm run audit-pack`), the ledger check (`npm run verify`) and a reconciliation.

## Roles

| Role | Today | Does |
|---|---|---|
| **Incident lead** | The maintainer (@agamemnon-coder) | Runs the runbook, contains, investigates, writes the record |
| **Decides on the stop** | The CFO (the deploying business) | Pulls the emergency stop with the passkey; lifts it with the passkey |
| **Controller** | The deploying business's finance or compliance lead (vacant in the sandbox) | Evaluates events and classifies incidents; owns the record; decides on reporting |
| **Deputy** | Vacant | One person holds every role today: a gap ([controls.md](controls.md)) |

## Communication plan

| Who is told | When | By | How |
|---|---|---|---|
| The CFO | SEV-1 and SEV-2: at once | Incident lead | Phone, and the approval channel's alert (push, Slack, Teams, e-mail or WhatsApp as the company set them) |
| The second approver | SEV-1: at once | Incident lead | Phone |
| Affected suppliers or customers | When a payment to or from them is wrong or delayed | Controller | E-mail, with what happened and when it will be fixed |
| The PSP or chain (Airwallex, Alta, Anthropic, Cloudflare) | SEV-1 or SEV-2 that involves their service | Incident lead | Their support channel ([third-parties.md](third-parties.md)) |
| A security reporter | Within 3 working days of the report | Maintainer | As [SECURITY.md](../../SECURITY.md) says |
| Users of the open-source project | A vulnerability in Purser itself | Maintainer | A GitHub security advisory |
| Each company whose data a personal data breach in Purser Cloud touches | Without undue delay, within 48 hours of becoming aware | Purser's incident lead | Call and e-mail the contact on record: the platform page, **Whom to call about a data leak** (`GET /v1/admin/leak-contacts`; it works under the platform freeze), with the [template below](#template-telling-an-affected-company) |
| The Autoriteit Persoonsgegevens | A breach of Purser's own activities: within 72 hours where feasible (GDPR Art. 33) | Purser's incident lead | The authority's online breach notification form |
| An authority, for a company's data | Under the company's own law | The company (controller) | See below |

## Personal data breaches

> Start here when something may have leaked: the breach desk, `/tools/breach-desk` (`cloud/src/breach/`). It asks four
> questions, freezes what it can, keeps the record and says the one next step. On paper:
> [Dutch](breach-card.nl.html), [English](breach-card.en.html). The rules with their sources:
> [breach-law.md](breach-law.md). The practice runs: [breach-drill.md](breach-drill.md).
>
> A company is told in two ways, with **one record and one clock**. **Show** in the desk puts the notice in its portal
> (`#/incident`) and opens the entry in its own record: its 72 hours run from then. The e-mail to every owner is
> `POST /v1/admin/tenants/{id}/breach-notice`, with the case's number (`BR-YYYY-NNN`) as `reference`: it opens that same
> entry, or, when the case was shown first, adds a line to it with `incident` (the refusal names it), and the case then
> says that the company was told. While a company is in an open case, no other number is taken. A company told under an
> `INC-` number before there was a case: send a further notice with that `incident` and the case's number first, then
> show. Both work under the platform freeze.

A personal data breach is a breach of security leading to the accidental or unlawful destruction, loss, alteration,
unauthorised disclosure of, or access to, personal data (GDPR Art. 4(12)). Every one, notified or not, goes in the
[breach register](breach-register.md) with its facts, effects and remedial action (Art. 33(5)).

**As processor (a company's data in Purser Cloud).** Purser tells **each affected company** without undue delay, and
within **48 hours** of becoming aware of the breach (the [data processing agreement template](templates/dpa.md#8-breaches-and-impact-assessments),
clause 8, which fills the blank it had). It tells each company what is known then, with the
[template below](#template-telling-an-affected-company), and the rest as it learns it (Art. 33(4)). It does not notify
the authority or the people affected for the company: that is the company's decision as controller (Arts. 33, 34), and
Purser gives it what it needs. It tells only the companies whose data is affected, and nothing about one company to
another.

> [!NOTE]
> **Owner to confirm.** 48 hours leaves a company a day of its own 72 to notify. Purser has one person today, with no
> deputy ([Roles](#roles)): the owner should confirm that 48 hours can be kept around the clock, including when they are
> away, before any DPA is signed with it, or set a longer period the companies accept.

**As controller (Purser's own activities).** For a breach of the website's logs, the demo, Ask Purser, pilot requests,
privacy requests or the platform's security log, Purser itself:

1. notifies the **Autoriteit Persoonsgegevens** within 72 hours of becoming aware of it, where feasible, unless the
   breach is unlikely to result in a risk to people (Art. 33(1)); a later notification says why it is late;
2. tells the **people affected**, in plain words, without undue delay, when the breach is likely to result in a high risk
   to them (Art. 34), unless a condition of Art. 34(3) applies (for example, the data was encrypted and the key is safe);
3. records it in the breach register either way, with the reasoning when it decides not to notify.

```mermaid
flowchart LR
  B["A breach is found"] --> W{"Whose data?"}
  W -->|"a company's,<br/>in Purser Cloud"| P["Tell each affected company<br/>within 48 hours<br/>(template below)"]
  W -->|"Purser's own<br/>activities"| R{"Risk to people?"}
  R -->|"unlikely"| X["Record only"]
  R -->|"a risk"| A["Autoriteit Persoonsgegevens<br/>within 72 hours"]
  R -->|"a high risk"| S["Also the people,<br/>without undue delay"]
  P --> REG["Breach register"]
  X --> REG
  A --> REG
  S --> REG
```

### Template: telling an affected company

Not legal advice; for the owner and an adviser to review before it is used.

```text
Subject: Personal data breach in Purser Cloud affecting <company> (<BR-YYYY-NNN>)

To: <the company's contact on record: GET /v1/admin/leak-contacts>

We are writing under clause 8 of our data processing agreement to tell you of a personal data breach that affects
your data in Purser Cloud. You are the controller: whether to notify the Autoriteit Persoonsgegevens (Art. 33) and the
people concerned (Art. 34) is your decision; we will give you what you need for it.

When we became aware:    <UTC time>
What happened:           <plain words: what, how, when it started and stopped>
Your data affected:      <tables or documents; categories of data; approximate number of records>
People affected:         <categories (staff, suppliers, customers); approximate number>
Likely consequences:     <for the people concerned>
What we have done:       <containment, e.g. keys rotated, access revoked; time>
What we propose:         <measures to limit the effects, and what you may want to do>
Not known yet:           <what we are still investigating; when we will write again>
Our contact:             <incident lead's role and how to reach them>

Purser (eenmanszaak, KvK 99470160)
```

A further notice on the same breach says when the company was first told and names the end of the 72 hours as its own
record counts them; it never says that they start again. When the company had written down that it would not report, that
choice is open again, and Home and the notice say so (`cloud/src/incidents.ts`).

## Reporting to an authority

Not done in the sandbox. For a company's data, the company that deploys Purser decides under its own law; for Purser's
own activities, Purser reports to the Autoriteit Persoonsgegevens as [above](#personal-data-breaches):

| Law | Who reports | What and when |
|---|---|---|
| DORA Arts. 19 and 20 | A financial entity | A major ICT-related incident to its competent authority: an initial notification, an intermediate and a final report, in the timelines of the regulatory technical standards |
| GDPR Art. 33 | The controller | A personal data breach to the supervisory authority within 72 hours where feasible; to the people affected when the risk is high (Art. 34) |
| NIS2 Art. 23 | An essential or important entity | A significant incident: an early warning within 24 hours, a notification within 72 hours, a final report within a month |

## The incident record

Kept outside the ledger today (the ledger records the events; the classification is a person's decision and is not
yet an audit row: a gap in [controls.md](controls.md)). One record per incident:

```text
Incident id:            INC-YYYY-NNN
Class:                  SEV-1 | SEV-2 | SEV-3 | SEV-4 (and why, by the criteria above)
Opened / closed:        <UTC time> / <UTC time>
Detected by:            <audit event and seq, alert, or report>
Audit rows:             <seq range; the audit pack of the period and its manifest hash>
What happened:          <plain words>
Money affected:         <amounts and currencies, or none; test money?>
People affected:        <suppliers, customers, approvers; personal data involved?>
Personal data breach:   <no | yes: breach register entry BR-YYYY-NNN; Purser as processor or as controller>
Services affected:      <rail or provider, duration>
Contained by:           <emergency stop, pause, revoke, key rotation; time>
Recovered by:           <steps of docs/runbook.md; time>
Told:                   <who, when, how (communication plan)>
Reported to authority:  <none (sandbox) | authority, date, reference>
Root cause:             <cause>
Lessons and changes:    <pull requests, policy or control changes>
Signed off by:          <controller>, <date>
```
