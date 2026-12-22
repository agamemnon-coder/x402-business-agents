<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Transfer impact assessment: a template

**One form per recipient outside the EEA without an adequacy decision, following the six steps of the EDPB's Recommendations 01/2020, for Purser's transfers to the United States and any added later.**

[![Version 1.0](https://img.shields.io/badge/version-1.0-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![GDPR Arts. 44 and 46](https://img.shields.io/badge/GDPR-Arts._44%2C_46-007f78?style=flat-square&labelColor=0b1c2c)](../transfers.md)&nbsp;[![Filled in: one draft](https://img.shields.io/badge/filled_in-one_draft-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[When](#when-one-is-needed) · [The form](#the-form) · [Step 1](#step-1-know-the-transfer) · [Step 3](#step-3-assess-the-law-and-practice-of-the-third-country) · [Step 4](#step-4-supplementary-measures) · [Record](#record)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Filled in for |
|---|---|---|---|---|---|
| The maintainer; in a deployment, the controller's data protection lead | 1.0 | 30 November 2026 | 30 May 2027, and when a recipient's entity, country or mechanism changes in the [register](../third-parties.json) | No | [Anthropic](tia-anthropic.md), a draft (22 December 2026) |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel.** Test money only. One transfer impact
> assessment exists, [for Anthropic](tia-anthropic.md), and it is a draft that no lawyer has read
> ([transfers.md](../transfers.md)). This form is what the owner, with an adviser, fills in for each recipient the
> [third-party register](../third-parties.md#transfers-gdpr-chapter-v) marks as a **transfer**: today Anthropic. Fill in
> the facts from the provider's own documents, on the day.

## When one is needed

```mermaid
flowchart TD
  A["Recipient in the register"] --> B{"Data or entity<br/>outside the EEA?"}
  B -->|no| X["No transfer"]
  B -->|yes| C{"Adequacy decision?<br/>US: listed under the DPF?"}
  C -->|yes| Y["Adequacy (Art. 45):<br/>record the decision and the DPF check date"]
  C -->|no| D["Standard Contractual Clauses (Art. 46)<br/>plus this assessment"]
```

The register's fields (`transfer` in [third-parties.json](../third-parties.json)) decide this:
`entity_country`, `data_country` and `dpf_checked`. A United States recipient listed under the EU-US Data Privacy
Framework for the data concerned needs no assessment beyond recording the check (the day, the listing's scope). One
that is not listed, or not checked, does.

## The form

Copy this section once per recipient, as `tia-<provider id>.md` next to this file.

### Step 1: know the transfer

| Field | Fill in |
|---|---|
| Recipient (register id and name) | **[e.g. `anthropic`, Anthropic (Claude API)]** |
| Contracting entity and its country | **[from the provider's terms, as signed]** |
| Where the data is processed and stored; onward transfers (sub-processors and their countries) | **[from the provider's sub-processor list, with its date]** |
| Purser's activities that send data (record of processing) | **[e.g. R3, R5, R11 in [gdpr.md](../gdpr.md#record-of-processing-activities-art-30)]** |
| Categories of data subjects and of personal data | **[from the activity's row]** |
| Format and volume | **[text in an API request, per request; how many a month]** |
| How long the recipient keeps it | **[from its terms or data processing addendum]** |
| Is the transfer necessary, and is the data minimised first? | **[what is cut before sending, e.g. the visitor is told not to upload personal data]** |

### Step 2: identify the transfer tool

| Field | Fill in |
|---|---|
| Data Privacy Framework listing checked (day, URL of the listing, scope covers this data?) | **[YYYY-MM-DD; listed / not listed]** |
| If not listed: SCC module used | **[Module 2 controller to processor / Module 3 processor to processor]**, signed **[date]** |
| The provider's data processing addendum (version, date) | **[ ]** |

If the recipient is listed under the DPF for this data, stop here: record the check in the register's `dpf_checked`
and `mechanism` ("adequacy: DPF, checked YYYY-MM-DD").

### Step 3: assess the law and practice of the third country

| Question | Fill in, with sources |
|---|---|
| Can public authorities there require access to this data (for the United States: FISA section 702, Executive Order 12333)? Does the recipient fall in scope (an electronic communication service provider)? | **[ ]** |
| Are the limits and safeguards of Executive Order 14086 and the Data Protection Review Court relevant to this recipient and this data? | **[ ]** |
| The recipient's own transparency reports: requests received, how it answers them | **[ ]** |
| Is there reason to believe the law is applied to this kind of data in practice? | **[ ]** |

### Step 4: supplementary measures

| Measure | In place? | Where it is shown |
|---|---|---|
| Encryption in transit (TLS) | **[ ]** | **[ ]** |
| Minimisation before sending (what never leaves: card numbers, secrets, the full document where a hash suffices) | **[ ]** | **[ ]** |
| Pseudonymisation (names replaced before sending) | **[ ]** | **[ ]** |
| Contractual: the provider's commitments to challenge requests and to notify | **[ ]** | **[ ]** |
| Organisational: a switch that stops the transfer (for Ask Purser, Claude off) | **[ ]** | **[ ]** |

### Step 5: procedural steps

| Field | Fill in |
|---|---|
| SCCs signed without changes? Any additional clause? | **[ ]** |
| Register updated: `mechanism`, `dpf_checked` in [third-parties.json](../third-parties.json), then `npm run compliance:controls` | **[date]** |

### Step 6: re-evaluate

| Field | Fill in |
|---|---|
| Next review (at least yearly, and on any change of the provider's terms, the country's law or the data sent) | **[date]** |
| Conclusion: may the transfer go ahead, with which measures, or must it stop? | **[ ]** |
| Signed off by (role) and date | **[ ]** |

## Record

| Recipient | Assessment | Conclusion | Date |
|---|---|---|---|
| Anthropic | [tia-anthropic.md](tia-anthropic.md), draft | None yet: a lawyer has to read it | 22 December 2026 |

## See also

- [../transfers.md](../transfers.md): where the data goes and which mechanism each recipient would need.
- [../third-parties.md](../third-parties.md#transfers-gdpr-chapter-v): each provider's contracting entity, country and DPF check.
- [dpa.md](dpa.md): clause 11, transfers outside the EEA.
