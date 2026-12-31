<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Data processing agreement: a template for Purser Cloud

**A template agreement between a company that uses Purser Cloud (the controller) and Purser Cloud's operator (the processor), with each item GDPR Art. 28(3) lists and the subprocessors from the register.**

[![Version 1.4](../../assets/badges/version-1.4-007f78.svg)](#document-control)&nbsp;[![Review by 2027-05-26](../../assets/badges/review_by-2027--05--26-46596a.svg)](#document-control)&nbsp;[![GDPR Art. 28](../../assets/badges/GDPR-Art._28-007f78.svg)](../controls.md#gdpr-regulation-eu-2016679)&nbsp;[![Signed: with nobody](../../assets/badges/signed-with_nobody-46596a.svg)](#document-control)&nbsp;[![Template, not legal advice](../../assets/badges/template-not_legal_advice-46596a.svg)](#document-control)

[Checklist](#the-art-283-checklist) · [Parties](#1-parties) · [Instructions](#3-instructions) · [Security](#5-security) · [Subprocessors](#6-subprocessors) · [Return and deletion](#9-deletion-or-return-at-the-end) · [Annexes](#annex-i-the-processing)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Signed |
|---|---|---|---|---|---|
| The maintainer | 1.4 | 29 December 2026 | 26 May 2027, and when a table, a provider or a route of Purser Cloud changes | No | With nobody |

> [!IMPORTANT]
> **Test money / sandbox. Template, not legal advice; not reviewed by counsel.** Purser
> Cloud runs at app.purseragent.com for pilots, on test money, with no real-money rail; its public demo at `/try` has
> made-up companies. No customer uses it yet ([runbook.md](../../runbook.md#purser-cloud-added-9-november)). The processor's details below are filled in
> by the site from `PURSER_LEGAL_ENTITY` (legal name, trade name, legal form, KvK number; never an address). This
> template is the agreement such a company and Purser Cloud's operator would start from, with counsel, before any
> real data comes in ([data-inventory.md](../../privacy/data-inventory.md#roles)). Words in **[brackets]** are for the
> parties to fill in. The roles are those of [gdpr.md](../gdpr.md#who-is-controller): the company is the controller of
> its data; for its own security and abuse controls, Purser's operator may itself be a controller.
> The site renders this template at `/dpa` only while its Worker has `PURSER_LEGAL_ENTITY`
> ([worker/README.md](../../../worker/README.md#who-runs-purser-the-imprint-terms-and-dpa)), with the processor's details
> filled in; until then that address answers 404. The Dutch text is [verwerkersovereenkomst.md](verwerkersovereenkomst.md)
> (`/nl/verwerkersovereenkomst`); `{{placeholders}}` are the shared settings in [README.md](README.md#settings), and
> *notes marked Counsel: open* are for the lawyer and are left out of the page. Version 1.4 (29 December 2026) names the one
> exception to clause 6.4, an invoice that a test company uploads with its owner's tick. Version 1.3 (25 December 2026) says
> that Claude also sorts the security findings of Purser Cloud, and what of them it is given. Version 1.2 (25 December 2026) says
> that the platform admin key is on name and stops after at most 90 days, and adds the record of data breaches. Version 1.1 (21 December 2026) fills
> the notice periods, the audit terms and the parties' contacts that 1.0 left blank.

## The Art. 28(3) checklist

| Art. 28 | What the contract must provide | Clause below | What Purser Cloud has today |
|---|---|---|---|
| 28(3), first sentence | Subject matter, duration, nature and purpose of the processing, the type of personal data, the categories of data subjects, the controller's rights and obligations | [2](#2-subject-matter-and-duration), [Annex I](#annex-i-the-processing) | The record of processing, R1 to R5, R7 and R9 ([gdpr.md](../gdpr.md#record-of-processing-activities-art-30)) |
| 28(3)(a) | Process only on documented instructions, transfers included, unless the law requires otherwise (and then say so first) | [3](#3-instructions) | The company's settings are its instructions: the CFO policy, the integrations and alerts it switches on |
| 28(3), last paragraph | Tell the controller at once if an instruction would breach data protection law | [3](#3-instructions) | No route for it: by e-mail to the controller's contact |
| 28(3)(b) | People authorised to process are bound to confidentiality | [4](#4-confidentiality) | One person, the maintainer, holds a named platform admin key that stops after at most 90 days ([runbook.md](../../runbook.md#platform-admin-keys)) |
| 28(3)(c) | The measures of Art. 32 | [5](#5-security), [Annex II](#annex-ii-technical-and-organisational-measures) | As built and tested; not audited |
| 28(2), (4) and 28(3)(d) | Subprocessors only with the controller's authorisation, under the same obligations; the processor stays liable | [6](#6-subprocessors), [Annex III](#annex-iii-subprocessors) | The register's providers, on their standard terms; no agreement with any of them is recorded |
| 28(3)(e) | Help the controller answer data subjects' requests | [7](#7-data-subjects-rights) | `GET /v1/me/data`, `POST /v1/me/name`, the company's export, `POST /v1/users/{id}/erase` |
| 28(3)(f) | Help with Arts. 32 to 36: security, breach notification, impact assessments, prior consultation | [8](#8-breaches-and-impact-assessments) | [incident-response.md](../incident-response.md) (each affected company told within 48 hours); the [breach register](../breach-register.md); the DPIAs in [gdpr.md](../gdpr.md#dpia-for-the-agents-art-35) and [dpia-purser-cloud.md](../dpia-purser-cloud.md) |
| 28(3)(g) | At the end, delete or return all personal data, as the controller chooses, unless the law requires it to be kept | [9](#9-deletion-or-return-at-the-end) | Export first, then `POST /v1/offboarding`; the books deleted after a 30-day grace period, or archived seven years only on the controller's recorded instruction |
| 28(3)(h) | Make available the information needed to show these obligations are met; allow and contribute to audits | [10](#10-information-and-audits) | The signed compliance evidence and audit pack (runner); no audit has been made |
| Chapter V | Transfers outside the EU only with a mechanism | [11](#11-transfers-outside-the-eu) | Read from their own terms for four providers, **none confirmed for Purser's account** ([transfers.md](../transfers.md)) |

## 1. Parties

- **Controller:** the business that uses Purser Cloud and accepted Purser's terms of service (the customer), as named
  in its account: **[the customer's legal name, registration number and contact for data protection]**.
- **Processor:** **[Purser Cloud's operator: legal name, trade name, legal form, KvK number, contact]**.

This agreement is part of the agreement between the parties under Purser's terms of service ([terms-of-service.md](terms-of-service.md))
and, for a pilot, the pilot agreement. Where they differ on personal data, this agreement prevails.

## 2. Subject matter and duration

The processor hosts and processes the controller's bookkeeping, payment approvals and related records in Purser Cloud,
as described in [Annex I](#annex-i-the-processing), for as long as the Purser Cloud agreement runs, and afterwards for
as long as clause 9 needs.

## 3. Instructions

1. The processor processes the personal data only on the controller's documented instructions, including on transfers
   to a third country, unless EU or Member State law requires otherwise; in that case it tells the controller before
   processing, unless that law forbids it.
2. The instructions are this agreement, the Purser Cloud agreement, and what the controller sets in Purser Cloud: its
   people and roles, its CFO policy, the integrations and alert targets it switches on, its exports and erasures.
   Further instructions are given in writing to **privacy@purseragent.com**.
3. The processor tells the controller at once if, in its opinion, an instruction would breach the GDPR or other data
   protection law.

## 4. Confidentiality

The processor lets only people who need it for the service process the personal data, and only after they are bound to
confidentiality by contract or by law. Today one person, the owner and maintainer, holds a
named platform admin key that stops after at most 90 days (only its SHA-256 is kept as a Worker secret); nobody else has access to the controller's data.

## 5. Security

The processor takes the measures Art. 32 requires, at least those in [Annex II](#annex-ii-technical-and-organisational-measures),
and keeps them in step with the risk. It does not reduce them without telling the controller **{{change_notice}}** in
advance.

## 6. Subprocessors

1. The controller gives a general written authorisation for the subprocessors in [Annex III](#annex-iii-subprocessors).
2. The processor tells the controller by e-mail, and in the public [subprocessor change log](https://purseragent.com/subprocessor-changes),
   **{{subprocessor_notice}}** before adding or replacing one, so the controller can object. The controller may object
   in writing within that period on reasonable grounds of data protection; the parties then look for a solution in good
   faith, and if there is none, the controller may end the service before the change applies, without cost. In an
   emergency (a subprocessor fails or becomes unsafe) the processor may replace it sooner and tells the controller at
   once.
3. The processor puts the same data protection obligations on each subprocessor by contract, in particular sufficient
   technical and organisational measures, and remains fully liable to the controller for each subprocessor's
   performance.
4. **Today:** every provider in Annex III is used on its standard terms (test, sandbox or developer accounts); no
   agreement between Purser's operator and any of them is recorded. Each must be in place before real data comes in.
   One exception: an invoice that a person of a test company uploads in the portal, after an owner of that company ticked
   that Purser and these services may read it.

## 7. Data subjects' rights

The processor helps the controller answer requests from people exercising their rights (Arts. 12 to 22), with these
routes of Purser Cloud ([gdpr.md](../gdpr.md#data-subjects-rights)):

| Right | Route |
|---|---|
| Access, Art. 15 | `GET /v1/me/data` for a user; the company's export (`POST /v1/export/staged`) for anyone else, answered by the controller |
| Rectification, Art. 16 | `POST /v1/me/name`, or an owner by `POST /v1/users/{id}/profile`; a supplier's bank details only through the payee-change procedure |
| Erasure, Art. 17 | `POST /v1/users/{id}/erase`: the name pseudonymised, e-mail, passkeys, linked accounts and keys removed at once; the books kept (Art. 17(3)(b)) |
| Portability, Art. 20 | The company's export, JSON and CSV |

A request that reaches the processor directly is passed to the controller within **{{dsr_forward}}** and not
answered by the processor itself.

## 8. Breaches and impact assessments

1. The processor tells each affected controller of a personal data breach without undue delay, and **within 48 hours**
   of becoming aware of it, with what [incident-response.md](../incident-response.md#personal-data-breaches) records:
   what happened, the data and people affected, the likely consequences, the measures taken and proposed, and a
   contact. What is not known yet follows in phases, without further undue delay (Art. 33(4)). The notice uses the
   [customer notification template](../incident-response.md#template-telling-an-affected-company). Notifying the
   supervisory authority (Art. 33) and the people affected (Art. 34) is the controller's; the processor gives it what
   it needs for both. *Counsel: open. 48 hours leaves the controller a day of its own 72; a one-person operator must be able to keep it, around the clock.*
2. The processor records every personal data breach, notified or not, in its [breach register](../breach-register.md).
3. The processor helps with the controller's impact assessments and prior consultations (Arts. 35, 36), starting from
   the DPIA in [gdpr.md](../gdpr.md#dpia-for-the-agents-art-35) and the [DPIA for Purser Cloud](../dpia-purser-cloud.md).

## 9. Deletion or return at the end

At the end of the service the controller chooses, and the default is **return, then deletion** (30 November, compliance
review: before, the processor kept a departed company's books seven years on its own authority):

- **Return:** the company's export (`POST /v1/export/staged`, JSON and CSV, every document by its SHA-256), which the
  owner downloads.
- **Deletion (the default):** `POST /v1/offboarding`, after that export ([retention.md](../../privacy/retention.md#offboarding-a-company)).
  People's names are pseudonymised and their contact details, passkeys and keys removed at once. The books, documents
  and audit chains are kept unchanged for a **grace period of 30 days** (so a mistake can be caught and the export
  checked), then deleted whole by the daily job.
- **Archiving, only on the controller's instruction:** if the controller instructs the processor to keep its books
  for it for the seven years of Article 2:10 BW and Article 52 AWR (`archive_years: 7` in the offboarding request, or
  its box in the console), the processor keeps them, unchanged and inaccessible to anyone but the platform
  administrator, until 31 December of the seventh year after their last record, then deletes them. The instruction is
  recorded with who gave it and when (the company's security events, the platform's security log and the
  [processor's record](../gdpr.md#purser-clouds-operator-as-processor-art-302)). Keeping its books is the controller's
  duty; the processor keeps them only as instructed.

The processor confirms in writing when it is done. No period of EU or Member State law that requires the processor
itself to keep the data is known. *Counsel: open. Confirm that none applies.*

## 10. Information and audits

1. The processor makes available what the controller needs to see these obligations are met: this agreement's
   annexes, the [control map](../controls.md), and on request the records Purser keeps.
2. The processor allows audits and inspections by the controller or an independent auditor it mandates, bound to
   confidentiality, and contributes to them: with **{{audit_notice}}** written notice, during business hours, at most
   once a year unless after a personal data breach or at a supervisory authority's request. The processor may first
   answer with documentation (this agreement's annexes, the compliance records and a filled-in security questionnaire);
   an inspection follows if that is not enough. Each party bears its own costs, unless the audit shows that the
   processor materially breached this agreement.
3. **Today:** nobody has audited Purser Cloud. The runner's signed compliance evidence and audit pack
   ([README.md](../README.md#run-it)) are made on the runner, not in Purser Cloud.

## 11. Transfers outside the EU

The processor transfers personal data outside the EEA only on the controller's instructions and only under Chapter V
of the GDPR. Per subprocessor, where the data goes and which mechanism it would need is in
[transfers.md](../transfers.md). **Today none is confirmed for Purser's account; for four providers their own terms name one**; Anthropic, Resend and Twilio are in the United
States. Before personal data goes to a subprocessor outside the EEA, the processor puts a mechanism in place (for
example the EU-US Data Privacy Framework where the recipient takes part in it, or the Standard Contractual Clauses)
and records it in [transfers.md](../transfers.md). *Counsel: open. Choose the mechanism per subprocessor and attach it.*

## 12. Liability, term, law

1. This agreement runs as long as the processor processes personal data for the controller, including the period of
   clause 9.
2. Liability under this agreement follows the terms of service (clause 16), as far as Art. 82 GDPR and other mandatory
   law allow. *Counsel: open. Decide whether data protection claims sit inside or outside the cap.*
3. Dutch law applies; disputes go to **{{forum}}**.

## Annex I: the processing

| | |
|---|---|
| **Categories of data subjects** | The company's staff (owners, CFO, accountants, viewers); approvers; suppliers who are natural persons and suppliers' contacts; customers who are refunded or invoiced; people named as alert targets (the demo's visitors are Purser's own, not under this agreement) |
| **Types of personal data** | Names, e-mail addresses, roles, passkeys' public keys and signatures over terms hashes, bank details of suppliers, invoices and documents, payments and refunds, alert phone numbers and e-mail addresses, network addresses (cut to their network where kept) |
| **Special categories** | None intended. A document a supplier sends can carry anything; the controller decides what it uploads |
| **Nature and purpose** | The activities of the [record of processing](../gdpr.md#record-of-processing-activities-art-30) where the company is controller (R1 to R5, R7, R9): sign-in, payment approvals, accounts payable and bookkeeping, agent payments, disputes, approval alerts, accounts receivable. Purser's own activities (R6, R8, R10 to R13: its security log, the demo, pilot and privacy requests, the website) are not processing for the controller |
| **Duration and retention** | As each activity's *Kept* column says ([retention.md](../../privacy/retention.md)); after the end, clause 9: deletion 30 days after the export, or archiving only on the controller's instruction |

## Annex II: technical and organisational measures

As built in this repository and tested; not audited. The protection levels per table are in
[data-classification.md](../../security/data-classification.md).

| Measure | How | Where |
|---|---|---|
| Separation of companies | Every row carries the company's `tenant_id`; every query is scoped by it | `cloud/src/tenant.ts` |
| Access | Passkeys for people; scoped API keys; roles (owner, CFO, accountant, viewer); a recent passkey check for offboarding | `cloud/src/stepUp.ts`, [data-inventory.md](../../privacy/data-inventory.md) |
| Approvals | A payment above the limits only with a passkey signature over the SHA-256 of its exact terms (PC-01) | [phone-approval.md](../../phone-approval.md) |
| Integrity | Hash-chained audit log and ledger; an import checks both chains and every document's SHA-256 before writing | `cloud/src/restore.ts`, PC-10 |
| Secrets | Sealed tokens and key hashes kept, never a secret in the clear; secrets redacted from logs | `src/lib/redact.ts`, [key-management.md](../../security/key-management.md) |
| Data location | A D1 database created in the EU jurisdiction, which holds the documents too while there is no R2 bucket; Durable Objects made before 30 November 2026, and logs, not pinned | [third-parties.md](../third-parties.md) |
| Minimisation | Network addresses cut to their network; Purser asks for no card number and shows only the last four digits of its agents' cards; a supplier's document is stored and read as it was sent, with whatever is printed on it | [gdpr.md](../gdpr.md) |
| Exports | Staged exports behind signed links valid 15 minutes; every export and download in the security events | `cloud/src/exports.ts` |
| Incidents | Severity classes, the runbook, the record | [incident-response.md](../incident-response.md) |

## Annex III: subprocessors

Generated from the [third-party register](../third-parties.json) and the [record of processing](../gdpr.md#record-of-processing-activities-art-30).

<!-- subprocessors:start: generated by npm run compliance:controls from docs/compliance/third-parties.json and src/compliance/gdpr.ts; do not edit by hand -->

23 providers receive personal data in the record of processing. Called from: the register's code paths. A provider called only by the runner is engaged by the business itself when it runs the runner with its own accounts; it is Purser's subprocessor only where Purser's operator runs that part for the business.

| Subprocessor | Service | Data it receives (register: Restricted and Secret) | Activities | Called from | Location (register) | Terms today (register) |
|---|---|---|---|---|---|---|
| **Airwallex** | Business accounts, payouts and FX, virtual cards for the agents, webhooks, and Airi (agentic checkout) | Suppliers' names and bank details (beneficiaries), amounts, payouts, conversions, the agents' cardholders (placeholder personal details in the sandbox) (Restricted) | R3, R4, R5, R9 | Purser Cloud and the runner | Sandbox today (docs/privacy/data-inventory.md); the production region is not documented in this repository | none: a sandbox account on Airwallex's standard terms |
| **Visa, through Airwallex Airi** | Visa Intelligent Commerce: one agent purchase with one tokenised credential, through Airwallex's Airi | The purchase (merchant, amount, description); Purser never sees a card number (Restricted) | R4 | the runner | Through Airwallex's sandbox (no Visa host is called by Purser's code) | none: through Airwallex's sandbox |
| **Alta (formerly Metal)** | Testnet chain, *USDZ, the x402 facilitator, and the contracts that hold agent mandates, clearing and receive policy | Agents' addresses and amounts, written to a public testnet for good (Restricted) | R4 | the runner | Public testnet: written for good (docs/privacy/data-inventory.md) | none: a public testnet |
| **Anthropic (Claude API)** | Claude models: reading invoices and documents, the agents' reasoning, reviews, Ask Purser, sorting security findings | Invoice text and documents to read, the agents' prompts, a person's question to Ask Purser, the security findings Sentinel Guard has it sort (the supplier, payment, agent or passkey they are about, never invoice text) (Restricted) | R3, R5 | Purser Cloud and the runner | United States (docs/privacy/data-inventory.md) | none: a developer API key on Anthropic's standard terms |
| **Cloudflare** | Workers, Workers AI, D1, R2, Durable Objects, Queues, Email Routing and Email Sending, Workers Logs, Turnstile: the approval relay and Purser Cloud | Everything Purser Cloud stores and every request it serves (the books, documents, people, security logs) (Restricted); Sealed tokens and key hashes Purser Cloud keeps (never a secret in the clear) (Secret); Only when ANTHROPIC_GATEWAY_URL is set: the Claude API requests and answers pass through AI Gateway on their way to and from Anthropic (what the Anthropic row lists); the gateway's logging is off, so no prompt or answer is stored at Cloudflare (Restricted) | R1, R2, R3, R4, R5, R7, R9, R20, R21 | Purser Cloud and the runner | Purser Cloud's D1 database, created in the EU jurisdiction, holds the data and, while no R2 bucket is bound, the documents too (cloud/wrangler.jsonc; a bucket, once made, is to be created with --jurisdiction eu); a new company's Durable Object is in the EU jurisdiction too; Workers Logs not pinned (docs/privacy/data-inventory.md) | none negotiated: the maintainer's account on Cloudflare's standard terms |
| **GitHub** | The source repository, pull requests, Actions CI, releases with Sigstore provenance, security alerts | The owner's own read-only token, only to read that account's own 2FA status (npm run owner-account-check: src/ops/ownerAccounts.ts); never printed (Secret) | R1 | neither (outside the product) | not documented in this repository | none: the maintainer's account on GitHub's standard terms |
| **T:0** | Accounting: each payment booked as an entry | Journal entries: invoices, suppliers and payments (Restricted) | R3 | the runner | The provider's (docs/privacy/data-inventory.md) | none: a test account |
| **Moneybird** | Accounting package (OAuth connection) | Invoices, suppliers and journal entries pushed to the company's own administration (Restricted) | R3 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: a test administration |
| **Xero** | Accounting package, and invoices read from it (OAuth) | Invoices, suppliers and journal entries (Restricted) | R3 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: a developer app |
| **Intuit QuickBooks Online** | Accounting package (OAuth connection) | Invoices, suppliers and journal entries (Restricted) | R3 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: a developer app |
| **Exact Online** | Accounting package (OAuth connection) | Invoices, suppliers and journal entries (Restricted) | R3 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: a developer app |
| **Odoo** | Accounting package, on the company's own Odoo address | Invoices, suppliers and journal entries (Restricted) | R3 | the runner | The provider's (docs/privacy/data-inventory.md) | none |
| **Microsoft (Entra ID, Graph, Business Central, Teams)** | Sign-in, Outlook and OneDrive as invoice sources, a OneDrive or SharePoint folder for paid invoices, messages and a page in Teams, Business Central as a bookkeeping sink, Teams incoming webhooks | A sign-in request (Purser receives the account's subject and e-mail); invoices read from the mailbox or folder; paid invoices, their proof and the month's workbook in the folder an owner chose; journal entries; an approval alert's message; in Teams a payment's supplier, amount, due date and state (Restricted) | R1, R3, R7, R21 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: developer apps |
| **Google (Sign-In, Gmail, Drive, Sheets)** | Sign-in, Gmail and Drive as invoice sources, Sheets | A sign-in request (Purser receives the account's subject and e-mail); invoices read from the mailbox or folder (Restricted) | R1, R3, R21 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none: developer apps |
| **Apple (Sign in with Apple)** | Sign-in | A sign-in request; Purser receives the account's subject and e-mail (Restricted) | R1, R21 | Purser Cloud | The provider's (docs/privacy/data-inventory.md) | none: a developer account |
| **Mozilla (push messages to Firefox)** | The push service of the Firefox browser | The browser's own push address, and a message sealed to that browser that says how many payments wait: no amount, no supplier, no link (Restricted) | R21 | Purser Cloud | The provider's (docs/privacy/data-inventory.md) | none: the browser's own push service, used without an account |
| **Slack** | Incoming webhooks to the company's own channel | An approval alert's message (amount, payee, link) (Restricted) | R7 | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none |
| **ntfy** | A push topic the company chooses (ntfy.sh or its own ntfy server) | An approval alert's message (amount, payee, link) (Restricted) | R7 | Purser Cloud | The provider's, or the company's own server (docs/privacy/data-inventory.md) | none |
| **Telegram** | The Telegram Bot API, to the owner's own chat | A pilot request's notice (its reference and a link, nothing of the person; notices from before 22 December 2026 named the person), or the owner's test notice (Restricted) | none for the company (Purser's own: R10) | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none |
| **CallMeBot** | A WhatsApp message to the owner's own number | A pilot request's notice (its reference and a link, nothing of the person; notices from before 22 December 2026 named the person), or the owner's test notice (Restricted) | none for the company (Purser's own: R10) | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none |
| **Discord** | A channel webhook the owner chooses | A pilot request's notice (its reference and a link, nothing of the person; notices from before 22 December 2026 named the person), or the owner's test notice (Restricted) | none for the company (Purser's own: R10) | Purser Cloud and the runner | The provider's (docs/privacy/data-inventory.md) | none |
| **Resend** | E-mail delivery | An approval alert's e-mail address and message (amount, payee, link) (Restricted) | R7 | Purser Cloud | United States (docs/privacy/data-inventory.md) | none |
| **Twilio** | WhatsApp messages | An approval alert's phone number and message (Restricted) | R7 | Purser Cloud | United States (docs/privacy/data-inventory.md) | none |

<!-- subprocessors:end -->

## See also

- [../gdpr.md](../gdpr.md): roles, the record of processing, the DPIA, rights.
- [../transfers.md](../transfers.md): where the data goes, and which mechanism each recipient would need.
- [ict-contract-clauses.md](ict-contract-clauses.md): the DORA Art. 30 clauses, for a financial entity.
- [../controls.md](../controls.md): the GDPR Art. 28 row (PC-38).
