<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Transfer impact assessment: Anthropic

**What happens to a company's data when Claude reads it in the United States. A draft with the facts filled in; a lawyer still has to read it and conclude.**

[![Version 0.1](https://img.shields.io/badge/version-0.1_draft-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![GDPR Arts. 44 and 46](https://img.shields.io/badge/GDPR-Arts._44%2C_46-007f78?style=flat-square&labelColor=0b1c2c)](../transfers.md)&nbsp;[![Read by a lawyer: no](https://img.shields.io/badge/read_by_a_lawyer-no-d97706?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Not signed off](https://img.shields.io/badge/signed_off-no-d97706?style=flat-square&labelColor=0b1c2c)](#step-6-re-evaluate)

[The facts](#step-1-know-the-transfer) · [The tool](#step-2-identify-the-transfer-tool) · [The law](#step-3-assess-the-law-and-practice-of-the-third-country) · [Measures](#step-4-supplementary-measures) · [Not known](#what-could-not-be-verified)

</div>

## Document control

| Owner | Version | Written | Review by | Read by a lawyer |
|---|---|---|---|---|
| The maintainer; in a deployment, the controller's data protection lead | 0.1, draft | 22 December 2026 | 22 June 2027, and when Anthropic's terms, the United States' law or the data sent changes | No |

> [!IMPORTANT]
> **Draft, not legal advice; no lawyer has read it.** It follows the [template](tia.md). Every fact about Anthropic comes
> from its own pages, opened on 22 December 2026 and linked below. What those pages do not show is listed under
> [What could not be verified](#what-could-not-be-verified). It draws no conclusion: that is for the owner with a lawyer.
> Test money only.

## The assessment

### Step 1: know the transfer

| Field | Filled in |
|---|---|
| Recipient (register id and name) | `anthropic`, Anthropic (Claude API) |
| Contracting entity and its country | Anthropic Ireland, Limited (Ireland), for a customer established in the EEA ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms), 17 June 2025). Elsewhere: Anthropic, PBC (United States) |
| Where the data is processed and stored; onward transfers | Stored in the United States. A request is read in any region Anthropic uses unless the caller asks for the United States; no European choice is offered, and Purser asks for none ([data residency](https://platform.claude.com/docs/en/manage-claude/data-residency)). Its list names 22 subprocessors; the ten that were read include Google Cloud, Amazon Web Services and Microsoft Azure |
| Purser's activities that send data | R3, R5, R8, R11 and R18 of the [record of processing](../gdpr.md#record-of-processing-activities-art-30) |
| Categories of data subjects and of personal data | People at a supplier who are named on an invoice, and suppliers who are natural persons: name, address, bank account, amounts. A visitor who asks Ask Purser something: the question and any file attached |
| Format and volume | One request per document or per agent step, never a bulk copy of the books. A pilot company has a cap on invoices ([guide](../../pilot/guide.md)); no real volume is recorded, because no real company has used it |
| How long the recipient keeps it | Its [help page](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) says 30 days for what goes in and comes out, except content its safety systems flag (up to 2 years) or what the law requires. It trains no model on it without permission. Which of its retention rules holds for Purser's own account is not confirmed |
| Is the transfer necessary, and is the data minimised first? | Yes. The words of an invoice go with the bank account in them, because reading it is the task, and without its e-mail addresses (the domain stays), phone numbers written with a country code (+31 …; one without it stays), card numbers, citizen and passport numbers and dates of birth that stand beside their name, and secrets. A scan has no words to cut, so its pages go as pictures, without a photo's metadata (where, when, whose phone). Every other question also loses its accounts, down to the last four ([`src/lib/modelMinimise.ts`](../../../src/lib/modelMinimise.ts)). A company can read its invoices without Claude |

### Step 2: identify the transfer tool

| Field | Filled in |
|---|---|
| Data Privacy Framework listing | Not listed: searched on the [official list](https://www.dataprivacyframework.gov/list) on 22 December 2026 |
| SCC module used | Module Two (controller to processor) or Module Three (processor to processor), by the roles. They are part of the addendum and count as signed when the terms are accepted. Which module fits Purser is for the lawyer |
| The provider's data processing addendum | [Data Processing Addendum](https://www.anthropic.com/legal/data-processing-addendum), 24 February 2025, part of the Commercial Terms. Clauses 17 and 18: Ireland |
| Is there a transfer to a third country in this contract? | The other party is in Ireland; the data then goes on to the United States. Whether Purser or Anthropic Ireland is the exporter is for the lawyer |

### Step 3: assess the law and practice of the third country

| Question | Filled in, with sources |
|---|---|
| Can public authorities there require access? | Yes, in principle. Section 702 of FISA lets the United States require data from an electronic communication service provider; whether Anthropic is one is not stated on the pages read and is for the lawyer. The section expired in June 2026; the Senate cleared an extension to 17 June 2027 on 20 December 2026, which then went to the President ([Roll Call](https://rollcall.com/2026/12/20/short-term-renewal-of-foreign-data-collection-powers-cleared)). Whether it was signed is not known here. Executive Order 12333 and ordinary warrants and subpoenas exist beside it |
| Are Executive Order 14086 and the Data Protection Review Court relevant? | Yes: their limits and the complaint route cover data sent from the EU under the clauses as well, not only under the framework. The General Court upheld the framework on 3 September 2025 (T-553/23), as the law stood in July 2023; an appeal is pending (C-703/25 P). A change of that order would touch this assessment |
| The recipient's own transparency reports | July to December 2025: 2 requests for content (8 accounts; data given in both), 20 for other account data (55 accounts; data given in 7), no emergency requests. National security, all of 2024: between 0 and 99 orders, between 0 and 99 accounts, the band the law lets it publish ([report](https://assets.claude.com/5d453bc3285b8e0c101b7193b5765419920cee24.pdf)) |
| Is there reason to believe the law is applied to this kind of data in practice? | The reports do not say which kind of customer was asked about. An invoice shows who supplies whom and for how much; it is not a private message. Whether that is enough is for the lawyer |

### Step 4: supplementary measures

| Measure | In place? | Where it is shown |
|---|---|---|
| Encryption in transit (TLS) | Yes | Purser calls the API over HTTPS; the addendum names TLS 1.2 or higher, and AES-256 where data is stored |
| Encryption that keeps the recipient out | No, and it cannot be: Claude has to read the text | - |
| Minimisation before sending | Yes; an invoice's text keeps its bank account, a scan's pages go as pictures | [`src/lib/modelMinimise.ts`](../../../src/lib/modelMinimise.ts), `test/model-minimise.test.ts` |
| Pseudonymisation (names replaced before sending) | No | A supplier's name is what is being checked |
| Contractual: challenge requests and notify | Partly. The addendum itself says nothing of its own about it; clauses 14 and 15 of the SCCs do. Its report says that it challenges requests that are too broad and tells the customer unless the law forbids it | The addendum; the [report](https://assets.claude.com/5d453bc3285b8e0c101b7193b5765419920cee24.pdf) |
| Organisational: a switch that stops the transfer | Yes: the owner or CFO turns Claude off for the company, and Purser's own parser reads every invoice | `POST /v1/pilot/program/claude` ([data inventory](../../privacy/data-inventory.md#subprocessors-the-code-calls)) |
| Organisational: nothing of a company's own goes in before its agreement is recorded | Yes, except the public trial and the pilot in 5 minutes, which are not asked | [agreement-gate.md](../../pilot/agreement-gate.md) |
| Organisational: zero data retention at the provider | Not recorded | To ask Anthropic: [third-parties.md](../third-parties.md#to-confirm-by-the-owner) |

### Step 5: procedural steps

| Field | Filled in |
|---|---|
| SCCs signed without changes? Any additional clause? | Anthropic's addendum takes them in as they are and fills in their options. No additional clause is recorded |
| Register updated | 22 December 2026: `mechanism`, `dpf_checked`, `checked`, `links` and `not_verified` in [third-parties.json](../third-parties.json) |

### Step 6: re-evaluate

| Field | Filled in |
|---|---|
| Next review | 22 June 2027. Earlier when the appeal is decided, when section 702 changes, or when Anthropic changes its terms or offers a European region |
| Conclusion: may the transfer go ahead, with which measures, or must it stop? | **None yet.** For the owner with a lawyer |
| Signed off by (role) and date | **Not signed off** |

## What could not be verified

1. Which terms Purser's own account accepted, on which day and in whose name. Only the account shows it.
2. Which retention rule holds for that account, and whether zero data retention applies. Anthropic's own pages give more than one rule.
3. Twelve of the 22 subprocessors: only the first page of the list was read. The countries of the ones that were read include the United States, Canada and South Africa.
4. Whether Anthropic counts as an electronic communication service provider under section 702.
5. Whether the extension of section 702 was signed.

## See also

- [tia.md](tia.md): the template.
- [../transfers.md](../transfers.md): every recipient and its mechanism.
- [../dpia-purser-cloud.md](../dpia-purser-cloud.md): risk 4, personal data in the United States.
