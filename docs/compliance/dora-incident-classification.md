<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Major ICT-related incidents: a classification helper

**DORA's criteria and the materiality thresholds of the RTS, mapped to the events Purser writes (a payment failure, an approval bypass attempt, a key compromise), with the reporting time limits a financial entity must meet and what Purser has to hand it in time.**

[![RTS 2024/1772: thresholds](https://img.shields.io/badge/RTS_2024%2F1772-thresholds-5996f9?style=flat-square&labelColor=1f2937)](#when-an-incident-is-major)&nbsp;[![RTS 2025/301: 4 h, 72 h, 1 month](https://img.shields.io/badge/RTS_2025%2F301-4_h_%C2%B7_72_h_%C2%B7_1_month-f59e0b?style=flat-square&labelColor=1f2937)](#the-reporting-time-limits)&nbsp;[![Reported to an authority: never](https://img.shields.io/badge/reported_to_an_authority-never-475569?style=flat-square&labelColor=1f2937)](#who-classifies)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-0ea5e9?style=flat-square&labelColor=1f2937)](#who-classifies)

[Who classifies](#who-classifies) · [Criteria](#the-criteria) · [Major](#when-an-incident-is-major) · [Purser's events](#pursers-events-against-the-thresholds) · [Time limits](#the-reporting-time-limits) · [What Purser hands over](#what-purser-hands-the-entity)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer, as incident lead | 1.0 | 4 December 2026 | 4 June 2027, and when the first financial-entity customer signs |

> [!IMPORTANT]
> Mapped to, not certified against: certification or an attestation needs an independent auditor, and nobody has audited Purser against any of these frameworks. Purser moves test money only, in the Airwallex sandbox and on Alta testnet.

Sources, each read on 4 December 2026 from the Publications Office of the EU: DORA, Regulation (EU) 2022/2554, Arts. 18 and 19;
Commission Delegated Regulation (EU) 2024/1772 of 13 March 2024 (OJ L, 25.6.2024), the criteria and thresholds;
Commission Delegated Regulation (EU) 2025/301 of 23 October 2024 (OJ L, 20.2.2025), the time limits; Commission
Implementing Regulation (EU) 2025/302 of 23 October 2024 (OJ L, 20.2.2025), the report forms. Links and dates:
[dora.md](dora.md#sources). Not legal advice.

## Who classifies

Test money / sandbox. **The financial entity classifies and reports, not Purser.** DORA Art. 18 and 19 bind financial
entities; Purser would be one entity's ICT third-party service provider. Several of the thresholds are ratios of the
entity's own clients, counterparts and daily transactions, which Purser does not see. So this page does two things: it
tells a customer which of Purser's events can make an incident major on its side, and it tells the owner what Purser
must hand the customer, and how fast, for the customer to meet its time limits.

Purser's own severity classes ([incident-response.md](incident-response.md#severity-classes)) stay as they are: they
decide what Purser does. This page adds what they mean for a customer under DORA. No incident has been classified or
reported on record: the [breach register](breach-register.md) is empty and nothing runs outside the sandbox.

## The criteria

DORA Art. 18(1), as RTS 2024/1772 Arts. 1 to 7 specify them.

| Criterion | DORA | RTS 2024/1772 | How it is measured |
|---|---|---|---|
| Clients, financial counterparts and transactions | Art. 18(1)(a) | Art. 1 | Clients unable to use the service or adversely affected; counterparts with a contract; the number and amount of transactions with a monetary amount, at least one part in the Union; estimated from comparable periods when unknown |
| Reputational impact | Art. 18(1)(a) | Art. 2 | Media coverage; repetitive complaints; regulatory requirements likely missed; clients likely lost |
| Duration and service downtime | Art. 18(1)(b) | Art. 3 | Duration from occurrence (or detection, or the first log entry) to resolution; downtime from the service being fully or partly unavailable to regular service restored |
| Geographical spread | Art. 18(1)(c) | Art. 4 | Impact on clients, branches or market infrastructures in other Member States |
| Data losses | Art. 18(1)(d) | Art. 5 | Availability, authenticity, integrity or confidentiality of data compromised |
| Criticality of the services affected | Art. 18(1)(e) | Art. 6 | It affects ICT services supporting critical or important functions; or authorised financial services; or it is a successful, malicious and unauthorised access to the network and information systems |
| Economic impact | Art. 18(1)(f) | Art. 7 | Direct and indirect costs and losses, without recoveries: expropriated funds, replacement, staff, fees for breached contracts, redress, forgone revenue, communication, advisers |

## When an incident is major

RTS 2024/1772 Art. 8(1): an incident is major when it **has affected critical services** (Art. 6) **and** either the
data-loss threshold of Art. 9(5)(b) is met (a successful, malicious and unauthorised access that may result in data
losses) **or two or more** of the other thresholds are met. Recurring incidents with the same apparent root cause, at
least twice within 6 months, that together meet these conditions count as one major incident (Art. 8(2)); the entity
checks for them monthly.

| Criterion | Threshold met when (RTS 2024/1772 Art. 9) |
|---|---|
| Clients, counterparts, transactions (Art. 9(1)) | more than 10 % of all clients using the service, or more than 100 000 clients; more than 30 % of the financial counterparts of the service; more than 10 % of the daily average number of its transactions, or of their daily average value; or clients or counterparts the entity identified as relevant |
| Reputational impact (Art. 9(2)) | any of the four conditions of Art. 2 |
| Duration and downtime (Art. 9(3)) | the incident lasts longer than 24 hours, or the downtime of ICT services supporting critical or important functions is longer than 2 hours |
| Geographical spread (Art. 9(4)) | impact in two or more Member States |
| Data losses (Art. 9(5)) | an impact on data that harms the entity's business objectives or its ability to meet regulatory requirements; or (b) any successful, malicious and unauthorised access to network and information systems that may result in data losses |
| Economic impact (Art. 9(6)) | costs and losses exceed, or are likely to exceed, EUR 100 000 |

A **significant cyber threat** (DORA Art. 18(2), RTS Art. 10) is one that could affect critical or important functions
or other entities, has a high probability of materialising, and could meet the criticality criterion or the thresholds
of Art. 9(1) or 9(4). The entity may notify it voluntarily (DORA Art. 19(2)).

```mermaid
flowchart TB
  E["A Purser event<br/>in the audit log"] --> C{"Did it affect a service<br/>that supports a critical or<br/>important function? (Art. 6)"}
  C -- "no" --> NM["Not major<br/>(may still be a significant<br/>cyber threat, Art. 10)"]
  C -- "yes" --> A{"Successful, malicious,<br/>unauthorised access?<br/>(Art. 9(5)(b))"}
  A -- "yes" --> M["Major"]
  A -- "no" --> T{"Two or more other<br/>thresholds met?<br/>(Art. 9(1) to (6))"}
  T -- "yes" --> M
  T -- "no" --> NM
  M --> R["The entity reports:<br/>initial, intermediate, final"]
  classDef q fill:#f59e0b,stroke:#1f2937,color:#1f2937
  classDef major fill:#f43f5e,stroke:#1f2937,color:#fff
  classDef ok fill:#10b981,stroke:#1f2937,color:#fff
  classDef ev fill:#0ea5e9,stroke:#1f2937,color:#fff
  class C,A,T q
  class M,R major
  class NM ok
  class E ev
```

## Purser's events against the thresholds

Each event below is written by Purser's code today (`scripts/compliance-map.ts --check` fails if one is no longer
written anywhere in `src/` or `cloud/src/`). Whether Purser's service supports a critical or important function is the
entity's decision (DORA Art. 3(22)): an entity that runs its own supplier payments through Purser may well decide it
does. The rows assume it does; if it does not, no Purser incident can be major for it.

### A payment failure

| | |
|---|---|
| **Events** | `transfer.returned_after_paid` (a payout fails after PAID), `transfer.follow_failed`, `airwallex.unavailable`, `airwallex.disagrees` (the rail shows a payout Purser did not make), `reconcile.difference` |
| **Purser's class** | SEV-2 (a provider down for more than 4 hours, a reconciliation difference); SEV-1 for `airwallex.disagrees` ([incident-response.md](incident-response.md#severity-classes)) |
| **What Purser does** | Fails safe: payments wait; a payout that fails after PAID goes to a person, the books take it back, nothing is sent again under the old approval; after a restart an approved plan resumes under the same request id, so nothing is paid twice ([assurance.md](../assurance.md)) |
| **Thresholds it can reach** | Duration (more than 24 hours) and downtime (more than 2 hours) if the rail or Purser is down; transactions (more than 10 % of the daily number or value) if the entity's supplier payments are a large share of its transactions; economic impact if a payment is lost; reputational if suppliers complain repeatedly |
| **Usually not met** | Data losses: the ledger's hash chain and the rail stay in agreement (`reconcile`); a disagreement is exactly what it reports |
| **Likely reading** | Two thresholds (duration and downtime) can be met by a long outage alone: **a rail or Purser Cloud outage of more than 24 hours that stops a critical function is likely major for the entity.** A single returned payout is not |

### An approval bypass attempt

| | |
|---|---|
| **Events** | `execution.refused_unsigned` (no valid passkey signature over these terms), `approval.too_late`, `principal.identity_refused`, `passkey.refused`, `velocity.tripped`, `invoice.fraud_suspected`, `document.injection_flagged`, `payment.anomaly_held`, `payee.change_requested`; and `execution.refused_ledger_tampered` (the ledger was changed under the guard) |
| **Purser's class** | SEV-3 for a fraud or injection attempt stopped as designed; SEV-2 for repeated identity or passkey refusals; **SEV-1 for `execution.refused_ledger_tampered`** |
| **What Purser does** | Refuses: above its limit no payment runs without the CFO's passkey over the exact terms, and one cent changed is refused ([CLAUDE.md](../../CLAUDE.md), invariants 1 and 2) |
| **Thresholds it can reach** | A refused attempt moves no money and affects no client: on its own it meets no threshold. **`execution.refused_ledger_tampered` is different**: someone changed the ledger, which may be a successful, malicious and unauthorised access to the systems (RTS Art. 6(c) and Art. 9(5)(b)) |
| **Likely reading** | A stopped attempt: not an incident for the entity, but a repeated, targeted one may be a **significant cyber threat** (Art. 10), notified voluntarily. A tampered ledger: **likely major** where the service supports a critical function, until the investigation shows no unauthorised access |

### A key compromise

| | |
|---|---|
| **Events** | `audit.checkpoint_refused` (a checkpoint over a rewritten history), `security.keylog_alarm`, `security.alarm`, `key.revoked`, `passkey.revoked`; a leaked key reported by anyone |
| **Purser's class** | SEV-1: a key that signs or pays has leaked ([incident-response.md](incident-response.md#severity-classes)) |
| **What Purser does** | Contains: the emergency stop, the key revoked and rotated, the stolen key's later signatures refused; drilled offline in the game days `stolen-checkpoint-key` and `lost-passkey` ([gamedays.md](../security/gamedays.md)) |
| **Thresholds it can reach** | Data losses (Art. 9(5)): confidentiality if data was read with the key, authenticity or integrity if it signed; Art. 9(5)(b) if the key was used by an attacker; duration if the stop stays on more than 24 hours |
| **Likely reading** | A key used by an attacker against a critical service: **major** (Art. 9(5)(b) alone suffices). A key exposed but shown unused: not major, and a candidate for a significant cyber threat |

## The reporting time limits

RTS 2025/301 Art. 5, for the reports of DORA Art. 19(4); the forms are those of ITS 2025/302.

| Report | Due (RTS 2025/301 Art. 5(1)) |
|---|---|
| **Initial notification** | As early as possible, and within **4 hours** of classifying the incident as major, and no later than **24 hours** from the moment the entity became aware of it |
| **Intermediate report** | Within **72 hours** of the initial notification, even if nothing changed; an updated one without undue delay, and in any case when regular activities are recovered |
| **Final report** | No later than **one month** after the intermediate report, or after the latest updated one |

- An incident first classified as major after 24 hours: the initial notification within 4 hours of that classification (Art. 5(2)).
- A deadline the entity cannot meet: it tells its authority before the deadline, with the reasons (Art. 5(3)).
- A deadline on a weekend or bank holiday: by noon of the next working day (Art. 5(4)), except the initial and intermediate reports of credit institutions, central counterparties, trading venue operators and entities that are essential or important under NIS2 (Art. 5(5)).
- Clients whose financial interests are affected are told without undue delay (DORA Art. 19(3)).

```mermaid
flowchart LR
  A["Entity becomes aware<br/>t = 0"] --> K["Classified major"]
  K -->|"within 4 h,<br/>at most 24 h after t = 0"| I["Initial notification"]
  I -->|"within 72 h"| M["Intermediate report<br/>(updated when recovered)"]
  M -->|"within 1 month"| F["Final report<br/>root cause, real figures"]
  P["Purser tells the entity"] -.->|"must arrive early<br/>enough for this"| A
  classDef t fill:#f59e0b,stroke:#1f2937,color:#1f2937
  classDef r fill:#0ea5e9,stroke:#1f2937,color:#fff
  classDef p fill:#5996f9,stroke:#1f2937,color:#fff
  class A,K t
  class I,M,F r
  class P p
```

## What Purser hands the entity

The entity's clock can start when **Purser** learns of the incident, if that is when the entity is told. Purser's own
evaluation targets are 1 hour for SEV-1 and 4 hours for SEV-2 ([incident-response.md](incident-response.md#severity-classes)).
Today Purser has committed to a customer only one notification period: **48 hours, for a personal data breach**
([DPA template, clause 8](templates/dpa.md#8-breaches-and-impact-assessments)). That is longer than the entity's 24
hours. Before a financial entity signs, the owner must commit to a shorter notification for ICT incidents that affect
its service, and be able to keep it ([dora.md](dora.md), Art. 19 row).

What Purser can give, from records it already keeps:

| The entity's report needs | Purser's source | Signed |
|---|---|---|
| When the incident occurred, was detected, contained, resolved | The audit log's rows, with their times ([src/audit/log.ts](../../src/audit/log.ts)) | Yes: hash-chained, with signed checkpoints |
| Which payments were affected, their number and amounts (integer cents, currency) | The audit pack of the period (`npm run audit-pack`) and a reconciliation (`npm run reconcile`) | The pack, yes |
| Which controls refused or held, and why | The refusals and holds of the pack ([controls.md](controls.md), PC-11, PC-13) | Yes |
| Whether data was changed | `npm run verify` against the signed checkpoints; the restore drill shows how a restore is seen ([restore-drill.md](../evidence/restore-drill.md)) | Yes |
| Root cause and remediation | The incident record ([incident-response.md](incident-response.md)) | No: a person's account |
| Share of the entity's clients and transactions, reputational and economic impact | Not Purser's: the entity's own data | |

## See also

- [incident-response.md](incident-response.md): Purser's classes, runbook, roles and communication plan.
- [dora.md](dora.md): the article-by-article map, and what a bank's contract will ask.
- [../runbook.md](../runbook.md): the containment steps, and which were exercised live.
