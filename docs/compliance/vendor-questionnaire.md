<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Vendor security questionnaire: Purser's answers

**Answers in the shape of a CAIQ-Lite style questionnaire, each built only from a document in this repository and linked to it, with the gaps said plainly: no SOC 2 report, no ISO 27001 certificate, no penetration test.**

[![Self-assessed](https://img.shields.io/badge/answers-self--assessed-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![SOC 2: none](https://img.shields.io/badge/SOC_2-none-46596a?style=flat-square&labelColor=0b1c2c)](#governance-and-assurance)&nbsp;[![Pentest: none](https://img.shields.io/badge/pentest-none-46596a?style=flat-square&labelColor=0b1c2c)](#governance-and-assurance)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](../go-live.md)

[Company](#the-company) · [Assurance](#governance-and-assurance) · [Data](#data-protection-and-privacy) · [Access](#identity-and-access) · [Crypto](#cryptography-and-keys) · [Operations](#operations-and-resilience) · [Development](#secure-development) · [Suppliers](#suppliers) · [AI](#ai)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer | 1.1: the company, own keys, the uptime probe and admin keys corrected | 30 November 2026; 24 December 2026 | With each release, and before it is sent to a prospect |

> [!IMPORTANT]
> **Self-assessed, from this repository's own documents; nobody independent has checked these answers.** It follows
> the domains of the Cloud Security Alliance's CAIQ-Lite in its own words; it is not the CSA's form and not a STAR
> entry. "Yes" means the linked document describes it as built and, where said, tested; "No" and "Partly" are said as
> they are. Test money only; no customer.

## The company

| Question | Answer | Evidence |
|---|---|---|
| Who provides the service? | Purser, an eenmanszaak (sole proprietorship) registered with the KvK, 99470160, in the Netherlands. One person, no legal personality of its own, no BV yet | [/privacy](../../src/redesign/privacy.ts), [instructions-for-use.md](instructions-for-use.md#1-the-provider) |
| Is the service in production? | **No.** Purser Cloud runs at app.purseragent.com for pilots, on test money, with no real-money rail; a public demo at `/try` with made-up companies. No customer uses it yet | [go-live.md](../go-live.md), [cloud.md](../cloud.md) |
| Staff with access to customer data | One person, the maintainer; no deputy | [incident-response.md](incident-response.md#roles), [templates/dpa.md](templates/dpa.md#4-confidentiality) |

## Governance and assurance

| Question | Answer | Evidence |
|---|---|---|
| SOC 2 report (Type I or II)? | **No** | [controls.md](controls.md) maps SOC 2 criteria; no auditor |
| ISO/IEC 27001 or 42001 certificate? | **No** | Mapped in [controls.md](controls.md); not certified |
| Independent penetration test? | **No.** In-house red teams, fuzzing, DAST and formal checks only | [docs/security.md](../security.md#checks), [docs/security/README.md](../security/README.md) |
| Information security policy and controls | Partly: a control map with each control's evidence and status, including gaps; an AI policy | [controls.md](controls.md), [ai-policy.md](ai-policy.md) |
| Risk assessment | Yes, as documents: an AI impact assessment, a DPIA (draft) | [ai-impact-assessment.md](ai-impact-assessment.md), [dpia-purser-cloud.md](dpia-purser-cloud.md) |
| Vulnerability disclosure | Yes: private reporting through GitHub, acknowledgement within 3 working days, disclosure within 90 days | [SECURITY.md](../../SECURITY.md) |

## Data protection and privacy

| Question | Answer | Evidence |
|---|---|---|
| Where is customer data stored? | In a D1 database created in the EU jurisdiction, the documents too (there is no R2 bucket yet); each company's engine in the EU since 30 November; Durable Objects made before, and logs, not pinned | [where-data-is-processed.md](../privacy/where-data-is-processed.md) |
| Transfers outside the EEA? | Yes: Anthropic, Resend and Twilio process in the United States. What their own terms name is recorded, read on 22 December 2026 (Anthropic: SCCs; Resend and Twilio: listed under the DPF). **Not confirmed for Purser's accounts, and no lawyer has read it** | [transfers.md](transfers.md), [templates/tia-anthropic.md](templates/tia-anthropic.md) |
| Data processing agreement? | A template exists; **signed with nobody** | [templates/dpa.md](templates/dpa.md) |
| Subprocessor list | Yes, generated from the register, with contracting entity and country where recorded | [third-parties.md](third-parties.md) |
| Record of processing, DPIA | Yes, drafts | [gdpr.md](gdpr.md), [dpia-purser-cloud.md](dpia-purser-cloud.md) |
| Data subject rights | Access, export, erasure as API routes | [gdpr.md](gdpr.md#data-subjects-rights) |
| Retention and return at the end | Export, then deletion 30 days later; seven-year archive only on the customer's instruction | [docs/privacy/retention.md](../privacy/retention.md#offboarding-a-company) |
| Multi-tenant separation | Every row carries the company's id; every query is scoped by it; tests hold another company untouched | [docs/privacy/data-inventory.md](../privacy/data-inventory.md), `test/cloud-offboarding.test.ts` |
| Breach notification to customers | Within 48 hours (template clause; owner to confirm it can be kept) | [incident-response.md](incident-response.md#personal-data-breaches) |

## Identity and access

| Question | Answer | Evidence |
|---|---|---|
| Customer sign-in | Passkeys (no passwords); optional sign-in with Google, Microsoft, GitHub or Apple, to read only | [cloud.md](../cloud.md), [roles.md](../security/roles.md) |
| MFA for payment approval | A passkey signature over the hash of the exact terms (possession, unlocked by biometrics or PIN on the device) | [psd2-sca.md](psd2-sca.md), [phone-approval.md](../phone-approval.md) |
| Role-based access | Owner, CFO, accountant, viewer; scoped API keys; step-up for sensitive changes | [roles.md](../security/roles.md) |
| Operator (admin) access | A named platform admin key that stops after at most 90 days (stored as its SHA-256), with that admin's passkey for each action; the product cloud refuses the old shared token. Owner recovery needs two platform admins, and there is one today, so no recovery can be made yet | [runbook.md](../runbook.md#platform-admin-keys) |

## Cryptography and keys

| Question | Answer | Evidence |
|---|---|---|
| Encryption in transit | TLS (Cloudflare) | [docs/security.md](../security.md#security-headers-and-rate-limits-checked-2-november) |
| Encryption at rest | At the storage layer, what Cloudflare provides (not documented or verified in this repository); in addition, with AES-256-GCM under a data key per company (wrapped by a Worker secret, or the company's own KMS key): OAuth tokens, the webhook secret, alert targets and chat hooks, and since 22 December the invoice files, received mail, the archive and exports. Not the searched bookkeeping columns. Not end-to-end: the service opens the files to do its work | [data-inventory.md](../privacy/data-inventory.md#a-companys-data-at-rest-in-purser-cloud-what-purser-encrypts) |
| Key management | Documented: generation, storage, rotation, compromise, destruction | [key-management.md](../security/key-management.md) |
| Customer-managed keys | **Built, not switched on, never tried with a real key.** AWS KMS and Google Cloud KMS are fakes in the tests; no company can set a key today | [byok.md](../security/byok.md) |

## Operations and resilience

| Question | Answer | Evidence |
|---|---|---|
| Backups | D1 Time Travel and Durable Object point-in-time recovery (Cloudflare's, automatic); the documents are in the same D1 database, with **no second copy elsewhere**; **no restore rehearsed** | [ops/backup-and-restore.md](../ops/backup-and-restore.md) |
| RTO / RPO | Targets only: 4 hours / 1 hour; not measured | [ops/backup-and-restore.md](../ops/backup-and-restore.md#targets) |
| Availability commitment | **No SLA.** Objectives only (99.5% for `/v1/health`). A probe runs every five minutes from Cloudflare and on a schedule from GitHub, and the five-minute results are public as data at [purseragent.com/status/uptime.json](https://purseragent.com/status/uptime.json) (the page [/status](https://purseragent.com/status) shows separate checks, once an hour); no full month has been written up | [ops/slo.md](../ops/slo.md) |
| Incident response | Documented classes, runbook, communication plan, breach register; never exercised on a real incident | [incident-response.md](incident-response.md), [docs/runbook.md](../runbook.md) |
| Logging and monitoring | Structured logs without secrets or names; a platform security log kept a year | [data-inventory.md](../privacy/data-inventory.md#purser-cloud-logs) |
| Business continuity if the provider is unavailable | **Not in place**: no second person holds access yet (break-glass is an owner action) | [ops/backup-and-restore.md](../ops/backup-and-restore.md#break-glass) |

## Secure development

| Question | Answer | Evidence |
|---|---|---|
| Code review, CI | Every change through CI: tests, lint, CodeQL, dependency review, OSV scanner, gitleaks | [SECURITY.md](../../SECURITY.md#security-controls-at-a-glance), `.github/workflows/` |
| Dynamic testing | OWASP ZAP (DAST), fuzzing, an in-house API red team | [docs/security/README.md](../security/README.md) |
| Supply chain | Actions pinned by SHA; releases with an SBOM and Sigstore-signed SLSA provenance | [release-verification.md](../security/release-verification.md) |
| Security self-assessments | OWASP ASVS L2 (self-assessed, not audited), OpenSSF baselines | [asvs-l2.md](../security/asvs-l2.md), [osps-baseline.md](../security/osps-baseline.md) |

## Suppliers

| Question | Answer | Evidence |
|---|---|---|
| Register of suppliers, criticality, exit plans | Yes | [third-parties.md](third-parties.md), [exit-plans.md](exit-plans.md) |
| Contracts with critical suppliers | **None negotiated**: standard terms of test, sandbox and developer accounts | [third-parties.md](third-parties.md) |

## AI

| Question | Answer | Evidence |
|---|---|---|
| Does AI make decisions about payments or people? | No: agents propose; code checks; a person approves above the limit; no decision about a person by a model | [ai-policy.md](ai-policy.md), [ai-act-classification.md](ai-act-classification.md) |
| Is AI output labelled? | Yes for people (labels); machine-readable marks on Ask Purser's answers; not yet on the approval and payables pages | [ai-act-classification.md](ai-act-classification.md#transparency-art-50) |
| Is customer data used to train models? | Purser trains no model. What Anthropic does with API inputs is under Anthropic's terms, not checked here | [third-parties.md](third-parties.md) |
| AI literacy of staff | Material per role; nobody's literacy recorded yet | [ai-literacy.md](ai-literacy.md), [ai-literacy-record.md](ai-literacy-record.md) |
