<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Regulatory perimeter

**Every rule that could reach Purser as it stands on 21 December 2026, whether it applies now and why, what Purser does today with the file or test that shows it, the gap, the owner's action with its deadline, and the questions only a lawyer can answer.**

[![Applies now: 8 rules](https://img.shields.io/badge/applies_now-8_rules-46596a?style=flat-square&labelColor=0b1c2c)](#the-perimeter)&nbsp;[![Counsel points: 14](https://img.shields.io/badge/counsel_points-14-46596a?style=flat-square&labelColor=0b1c2c)](#counsel-points)&nbsp;[![Licence: none held](https://img.shields.io/badge/licence-none_held-46596a?style=flat-square&labelColor=0b1c2c)](#who-purser-is)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](#who-purser-is)&nbsp;[![Review by 2027-03-21](https://img.shields.io/badge/review_by-2027--03--21-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[Who Purser is](#who-purser-is) · [The perimeter](#the-perimeter) · [Applies now](#what-applies-now) · [Owner actions](#owner-actions-with-deadlines) · [Counsel points](#counsel-points) · [eIDAS, invoices, retention](#eidas-e-invoicing-and-retention) · [Accessibility](#european-accessibility-act-and-the-wcag-check) · [Entity and insurance](#entity-and-insurance) · [Sources](#sources)

</div>

## Document control

| Owner | Version | Written | Review by | Sources |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder) | 1.0 | 21 December 2026 | 21 March 2027; and before the first paid pilot, the first payment with real money, the first sale of a device and the first financial-entity customer | [Sources](#sources), each with the date it was read; the detailed pages linked from each row |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** An engineering and compliance record with sources, written by the
> maintainer against the repository. No lawyer has reviewed it. "Applies now" is Purser's own reading. Each **Counsel:
> open** is a question for a qualified Dutch lawyer, collected in [Counsel points](#counsel-points). The privacy pages,
> the AI Act pages and the contract templates are kept by their own owners and are linked, not repeated, here.

## Who Purser is

- **The undertaking:** a Dutch *eenmanszaak* (sole proprietorship), KvK 99470160. It has no legal personality of its
  own: the owner is personally liable for its debts. Pre-revenue; one person.
- **The products:** Purser Cloud (SaaS on Cloudflare Workers); the site; Purser OS (a bootc Linux image on ghcr.io and
  the mkosi appliance); the Purser Key firmware (in progress); MCP, A2A and x402 endpoints (x402 on testnet); AI agents
  that propose payments which a CFO signs with a passkey over the exact terms.
- **The rails:** the Airwallex sandbox, Alta testnet, Visa cards through Airwallex. **Test money only:** no live key,
  production endpoint or real account number ([CLAUDE.md](../../CLAUDE.md#what-purser-is)).

## The perimeter

"Now" means the rule binds Purser on 21 December 2026. "Trigger" means it binds when the named event happens.

| # | Rule | Applies now? | Why | What Purser does today | Gap | Owner action | Counsel point |
|---|---|---|---|---|---|---|---|
| 1 | **PSD2 / Wft Art. 2:3a**: payment services need a DNB licence or registration | **No** (trigger: real money for another company) | No real money moves; no funds are held. Hosted Purser Cloud submitting payouts from a customer's Airwallex account by OAuth may be payment initiation; showing balances may be account information. The technical-service-provider exclusion does not cover either | Money stays in each business's own account; the CFO's passkey over the exact terms ([src/policy/approvals.ts](../../src/policy/approvals.ts), [psd2-sca.md](psd2-sca.md)); OAuth connect with no token shown ([cloud/src/connect.ts](../../cloud/src/connect.ts), `test/cloud-real-customers-connect.test.ts`); a PIS adapter shaped for a licensed aggregator, not connected ([src/openBanking/pis.ts](../../src/openBanking/pis.ts)) | No legal opinion; no question put to DNB | Written opinion and an AFM-DNB InnovationHub question **before any payment with real money**; choose self-hosted, a licensed partner, or a licence ([financial-regulation.md](financial-regulation.md#is-purser-cloud-a-payment-service)) | Counsel: open (PIS, AIS) |
| 2 | **PSD3 and the PSR** | **No** (adopted text not yet in the Official Journal) | Council position 29 Oct 2026; Parliament's plenary approval reported 15 Dec 2026; the PSR applies 21 months after entry into force | Tracked in [financial-regulation.md](financial-regulation.md#psd3-and-the-payment-services-regulation) | Final exclusions not read | Re-read the published PSR **within a month of its publication** and update rows 1 and 3 | Counsel: open (final exclusions) |
| 3 | **E-money** (EMD2 / Wft) | **No** (trigger: a balance customers can spend) | Purser issues no stored value; cards are Airwallex's ([pci-dss-scope.md](pci-dss-scope.md)) | No balances held | — | Keep it so; ask counsel before any credit, prepaid balance or token | — |
| 4 | **Wwft now, AMLR from 10 July 2027** | **No** (trigger: becoming a PSP or CASP) | Not an obliged entity: no bank, payment or e-money institution, CASP, accountant or tax adviser | Minimal business identity check of pilot customers written down ([financial-regulation.md](financial-regulation.md#anti-money-laundering-wwft-and-the-amlr)) | Not yet used: no customer | Run the check **before each pilot agreement** and keep the record 7 years | Counsel: open (hosted books and VAT features) |
| 5 | **Sanctions** (Sanctiewet 1977; EU Regulations 269/2014, 833/2014) | **Yes** | Binds everyone in the EU, licensed or not | Payee screening and a signed decision per payment in the Alta path ([src/compliance/screening.ts](../../src/compliance/screening.ts), `test/compliance-screening.test.ts`, [run log](../runs/2026-10-30-compliance-policy.md)); Airwallex screens its own payments | Test list only; no customer screening in code | Screen each pilot customer and signatory against the EU consolidated list **before signing**; no customers established in Russia or Belarus; connect an official list **before real money** | Counsel: open (ownership and control) |
| 6 | **MiCA, the TFR, the EBA No Action letter** | **No** (trigger: stablecoins off testnet) | Holding a customer's keys or moving e-money tokens for it is a CASP service and, per the EBA from 2 March 2026, a PSD2 payment service | x402 on testnet, settlement off by default, caps when on (`test/x402-endpoint.test.ts`) | No mainnet design | Keep x402 and Alta on testnet until counsel; design mainnet non-custodial ([financial-regulation.md](financial-regulation.md#mica-stablecoins-and-x402)) | Counsel: open (custody) |
| 7 | **DORA** (as ICT third-party provider) | **No** (trigger: a financial-entity customer) | DORA binds financial entities; it reaches Purser through their contracts (Art. 30) and registers (Art. 28(3)) | Article-by-article readiness ([dora.md](dora.md)); the register draft ([dora-register-of-information.md](dora-register-of-information.md)); contract clauses ([templates/ict-contract-clauses.md](templates/ict-contract-clauses.md)) | No LEI; incident notice named only for personal data (48 h); no insurance | Obtain an **LEI before the first financial-entity customer**; commit to an ICT incident notice time | Counsel: open (critical or important function answers) |
| 8 | **NIS2 / Cyberbeveiligingswet** (in force 15 Aug 2026) | **No** | A micro-enterprise; not of a size-independent type | Art. 21(2) mapping in [controls.md](controls.md#nis2-directive-eu-20222555-art-212-cybersecurity-risk-management-measures); scope note [nis2.md](nis2.md) | — | Reassess at **50 staff or € 10 million turnover and balance sheet**, or before offering any trust service | Counsel: open (trust services) |
| 9 | **Cyber Resilience Act, reporting** (Art. 14, since 11 Sep 2026) | **Yes, if** a product is made available in the course of a commercial activity; **followed voluntarily now** | Purser OS, the Purser Key and the packages are products with digital elements; Purser is a commercial undertaking | SBOMs for four of five products, OpenVEX, OSV-Scanner, a disclosure policy, signed updates ([cra.md](cra.md#vulnerability-handling-annex-i-part-ii)); the 24 h / 72 h / 14 days runbook ([cra-vulnerability-reporting.md](cra-vulnerability-reporting.md)) | No Workstation SBOM; no account on ENISA's platform | Register on ENISA's Single Reporting Platform **by 31 January 2027**; apply the Workstation SBOM [workflow change](cra.md#the-workflow-change-for-the-owner) | Counsel: open (commercial activity) |
| 10 | **Cyber Resilience Act, product rules and CE marking** | **No** (from 11 Dec 2027) | Applies to products placed on the market from then | Vulnerability handling as row 9 | No support period declared; no conformity assessment | Declare a support period (at least five years unless shorter use is expected) **before the first paid offer**; go or no-go on selling the Purser Key **by 30 June 2027** | Counsel: open (Purser Key and Purser OS class) |
| 11 | **Radio Equipment Directive, cybersecurity** (Delegated Regulation (EU) 2022/30) | **No** (trigger: selling a Purser Key with radio) | Applies to radio equipment placed on the market since 1 Aug 2025 | Prototype only ([docs/security/purser-key.md](../security/purser-key.md)) | — | Include it in the Purser Key decision | — |
| 12 | **EU AI Act** | Partly (Arts. 4, 5, 50 apply whatever the class) | Kept by its own pages | [ai-act-classification.md](ai-act-classification.md) | See there | See there | See there |
| 13 | **GDPR** | **Yes** | Purser processes personal data (its own outreach; Purser Cloud as processor) | Kept by its own pages: [gdpr.md](gdpr.md) | See there | See there | See there |
| 14 | **eIDAS** | **No duty** | The passkey approval is an electronic signature, not a qualified one; no trust service is offered | [docs/legal/eidas-qes.md](../legal/eidas-qes.md) | — | — | — |
| 15 | **E-invoicing**: Peppol, ViDA (Directive (EU) 2025/516), the Dutch plan | **No** (intra-EU B2B from 1 July 2030; the Netherlands plans domestic B2B from 1 July 2030) | Purser issues no invoices yet | Reads Peppol UBL invoices ([src/ap/peppol.ts](../../src/ap/peppol.ts), `test/peppol.test.ts`) | Purser's own invoicing not set up | Issue EN 16931 e-invoices from the first invoice; follow the Dutch bill | — |
| 16 | **Bookkeeping retention** (BW Art. 2:10, AWR Art. 52: 7 years) | **Yes** | Purser's own administration, and the books it keeps for customers | Retention schedule and legal hold ([retention.md](retention.md), `test/cloud-legal-hold.test.ts`) | — | Keep Purser's own records 7 years | — |
| 17 | **Marketing law** (Telecommunicatiewet Art. 11.7, GDPR, BW Art. 6:194, LinkedIn's terms) | **Yes** | The owner sends outreach by hand | The do and don't list ([marketing-outreach.md](marketing-outreach.md#the-list)) | No record of outreach kept yet | Keep the outreach record and do-not-contact list **from the next message** | Counsel: open (personal work addresses, LinkedIn messages, business calls) |
| 18 | **European Accessibility Act** (Directive (EU) 2019/882) | **No** | Covers listed products and services for consumers; Purser is B2B, and micro-enterprises providing services are exempt (Art. 4(5)) | axe-core on the site's main pages, 21 December 2026: 42 page views, 0 violations ([below](#european-accessibility-act-and-the-wcag-check)) | Purser Cloud's console not in the check | Reassess before offering anything to consumers | — |
| 19 | **PCI DSS** (a card-scheme contract, not law) | **No** | No card numbers stored, processed or sent | [pci-dss-scope.md](pci-dss-scope.md) | — | Reassess before any change to the card rail | — |
| 20 | **Trade register and website information** (BW Art. 3:15d; Handelsregisterbesluit 2008) | **Yes** | An online service shows who runs it, its address of establishment, a direct e-mail address, its KvK number and, once it charges VAT, its btw-id | Name, form, KvK number and e-mail address in every footer and on `/legal`, `/terms` and `/privacy-statement` since 27 December 2026 (`PURSER_LEGAL_ENTITY` in [worker/wrangler.jsonc](../../worker/wrangler.jsonc)) | No address and no btw-id shown | Have the KVK shield the visiting address, or use a business address, and give the btw-id ([ondernemersplein.overheid.nl](https://ondernemersplein.overheid.nl/wetten-en-regels/regels-voor-bedrijfscorrespondentie/): an address is asked for unless it is shielded in the register) | — |
| 21 | **The word "bank"** (Wft Art. 3:7) | **Yes** | Nobody without a licence may use "bank", or a form or translation of it, in a name or in the course of business, unless it is plain that they are not active on the financial markets | Purser no longer calls itself "agentic banking"; every footer says "software, not a bank" (27 December 2026). The hackathon's name and quotations keep theirs | Old texts in run records and release notes | Say "software that pays supplier invoices" in every message, profile and pitch | Counsel: open (whether describing the category is use "in the course of business") |
| 22 | **General terms** (BW Arts. 6:231 to 6:247) | **Yes** | Terms bind only when they are accepted and could be read and saved before | `/terms` and `/nl/voorwaarden` are published, and a pilot request, a pilot key and the trial each ask for acceptance and keep its version, hash and time (27 December 2026) | Not read by a lawyer | Have them read before the first paid pilot | C14 |

## What applies now

Eight rules bind Purser today: **sanctions** (5), **the CRA's reporting duty** as soon as a product counts as commercial
(9; followed now in any case), **the GDPR** (13), **bookkeeping retention** (16), **marketing law** for the owner's
outreach (17) and **trade-register information** (20), **the word "bank"** (21) and **general terms** (22). The AI Act's general articles also apply (12), kept on their own
pages. Everything that would need a licence waits on a trigger that Purser has not crossed: real money for another
company, a balance customers can spend, stablecoins off testnet, a financial-entity customer, 50 staff.

## Owner actions with deadlines

| When | Action | Row |
|---|---|---|
| **From the next outreach message** | Follow [the list](marketing-outreach.md#the-list); keep the outreach record and a do-not-contact list; KvK number and an opt-out in every message | 17, 20 |
| **By 31 January 2027** | Register on ENISA's Single Reporting Platform; note the coordinating CSIRT for the Netherlands | 9 |
| **At the next Workstation publish** | Apply the SBOM [workflow change](cra.md#the-workflow-change-for-the-owner) | 9 |
| **Before the first pilot agreement** | Business identity check and sanctions screening of the customer and the signatory; professional liability and cyber insurance quotes; have counsel read the pilot terms | 4, 5, [Insurance](#entity-and-insurance) |
| **Before the first paid offer** (pilot fee, support, device) | Declare and publish a support period per product; decide whether the downloads are monetised | 10 |
| **Within a month of the PSR's publication** (expected early 2027) | Re-read the exclusions; update this page and [financial-regulation.md](financial-regulation.md) | 2 |
| **By 30 June 2027** | Go or no-go on selling the Purser Key (CRA class, RED, conformity route) | 10, 11 |
| **Before the first financial-entity customer** | LEI; an ICT incident notice time in the contract; insurance in place | 7 |
| **Before any payment with real money** | Written legal opinion on PSD2 (PIS and AIS) and MiCA; a question to the AFM-DNB InnovationHub; an official sanctions list in `screenPayee`; convert to a BV | 1, 5, 6, [Entity](#entity-and-insurance) |
| **10 July 2027** | Check again whether anything Purser does by then makes it an obliged entity under the AMLR | 4 |
| **11 December 2027** | CRA product rules: conformity assessment, technical documentation and CE marking for anything placed on the market from then | 10 |
| **Before 1 July 2030** | E-invoicing in EN 16931 for Purser's own invoices and for what Purser Cloud sends | 15 |

### Tasks without a date

Nobody but the owner can do these, and other work waits for them. No date is set because no rule sets one. Today in the
company desk names each until its day is written in *Done on*.

| Task | What waits for it | Start here | Done on |
|---|---|---|---|
| Texts to the lawyer | No real invoice may go into a pilot before the agreement and the data agreement are read | [pilot-agreement.md](templates/pilot-agreement.md), [pilotovereenkomst.md](templates/pilotovereenkomst.md), [dpa.md](templates/dpa.md); ask for one sentence more: that the EU rules on switching cloud services do not apply to this test version | *none yet* |
| Free question to DNB and AFM | Which way of paying can start first with real money | [innovationhub.md](innovationhub.md), a page to read and send | *none yet* |

## Counsel points

Fourteen questions for a qualified Dutch lawyer, in the order they block something.

| # | Question | Blocks | Detail |
|---|---|---|---|
| C1 | Is hosted Purser Cloud submitting a payout from a customer's Airwallex account through Airwallex's partner API (OAuth) **payment initiation** under PSD2 Art. 4(15)? | Real money for another company | [financial-regulation.md](financial-regulation.md#is-purser-cloud-a-payment-service) |
| C2 | Is showing a customer's Airwallex balances and transactions **account information** under Art. 4(16)? | Same | same |
| C3 | Does the **self-hosted** model (the business runs the runner with its own keys) fall within the technical-service-provider exclusion, Art. 3(j)? | The cheapest route | same |
| C4 | Which **partner arrangement** would put the regulated part under Airwallex's or an aggregator's licence, and what must the contract say? | The partner route | same |
| C5 | The **PSR's final exclusions** once published, and whether contractual API access counts as payment initiation | Every route, from about 2028 | [financial-regulation.md](financial-regulation.md#psd3-and-the-payment-services-regulation) |
| C6 | Can hosted **books and VAT features** make Purser an accountant- or tax-adviser-type obliged entity under the Wwft or the AMLR? | Offering the books features | [financial-regulation.md](financial-regulation.md#anti-money-laundering-wwft-and-the-amlr) |
| C7 | When is selling a subscription to a company owned or controlled by a listed person **making economic resources available**? | Onboarding | [financial-regulation.md](financial-regulation.md#sanctions) |
| C8 | Is Purser Cloud signing stablecoin transfers with a key it holds **custody or a transfer service** under MiCA, and a PSD2 service for e-money tokens? | Stablecoins on mainnet | [financial-regulation.md](financial-regulation.md#mica-stablecoins-and-x402) |
| C9 | Are Purser OS, the Purser Key firmware and the free packages made available **in the course of a commercial activity** while Purser Cloud is sold? | The CRA's reporting and product duties | [cra.md](cra.md#commercial-activity-and-the-open-source-question) |
| C10 | The CRA **class** of the Purser Key (Annex III or IV) and of Purser OS (an operating system with a hypervisor); and whether Purser Cloud is a product's remote data processing | The conformity route | [cra.md](cra.md#the-products) |
| C11 | Would offering time stamps, seals or approval notarisation to others be a **trust service**, bringing Purser into NIS2 whatever its size? | Any notary or timestamp offer | [nis2.md](nis2.md#why-purser-is-out-of-scope-today) |
| C12 | For DORA customers: how to answer whether Purser supports a **critical or important function**, and what that commits Purser to | The first financial-entity contract | [dora.md](dora.md) |
| C13 | **Outreach:** do personal work addresses at a BV, or an eenmanszaak's published address, fall within the Art. 11.7(3)(a) exception; is a LinkedIn message an electronic message under Art. 11.7; the rules for calling business lines | Scaling outreach | [marketing-outreach.md](marketing-outreach.md) |
| C14 | **Liability:** the limitation of liability in the pilot and service terms that a court would uphold against a business customer, and whether it should wait for the BV | The first pilot agreement | [templates/pilot-agreement.md](templates/pilot-agreement.md), [templates/terms-of-service.md](templates/terms-of-service.md) |

## eIDAS, e-invoicing and retention

- **eIDAS.** A passkey approval is an *electronic signature* in eIDAS terms (and arguably an advanced one); it is not a
  qualified electronic signature, and nothing in Purser needs one today. The eIDAS option (off by default) and what a
  qualified signature would take are in [docs/legal/eidas-qes.md](../legal/eidas-qes.md). Purser offers no trust
  service (row 8's counsel point C11).
- **E-invoicing.** ViDA, Council Directive (EU) 2025/516, makes structured e-invoices (EN 16931) and digital reporting
  mandatory for intra-EU B2B supplies from **1 July 2030**, and lets Member States require domestic e-invoicing. The
  Dutch cabinet plans domestic B2B e-invoicing from **1 July 2030** and domestic reporting from 2031 (consultation bill;
  responses were due 16 December 2026; small businesses under the KOR exempt domestically), as reported by
  [Fiscal Requirements](https://www.fiscal-requirements.com/news/6004-netherlands-confirms-mandatory-b2b-e-invoicing-for-july-2030-and-domestic-vat-reporting-for-2031)
  (a secondary source: check the bill). Purser already reads Peppol UBL invoices ([src/ap/peppol.ts](../../src/ap/peppol.ts)).
- **Retention against erasure.** Purser's own books, and the payment records it keeps with them, are kept **7 years**
  (BW Art. 2:10; AWR Art. 52(4)). A request to erase personal data in them is refused for those records while the
  legal duty runs (GDPR Art. 17(3)(b)) and honoured for everything else: the schedule per table is
  [retention.md](retention.md); a legal hold stops deletion where a dispute needs it (`test/cloud-legal-hold.test.ts`).

## European Accessibility Act and the WCAG check

- **Scope.** The EAA, Directive (EU) 2019/882, applies since 28 June 2025 to listed products and to services for
  **consumers** (among them e-commerce and consumer banking services). Purser sells to businesses, and a micro-enterprise
  providing services is exempt (Art. 4(5)). It does not apply to Purser today; it would if Purser offered a service to
  consumers once it had 10 staff or more than € 2 million turnover.
- **The check anyway.** The repository's own axe-core check ([scripts/a11y-axe.ts](../../scripts/a11y-axe.ts), axe-core
  pinned by version and SHA-512 by [scripts/a11y-axe-fetch.sh](../../scripts/a11y-axe-fetch.sh)) was run on 21 December
  2026 for this page: **21 pages, 42 page views (390 px light, 1440 px dark), 0 serious or critical and 0 moderate or
  minor violations** under the WCAG 2.0 to 2.2 A and AA rules and axe's best practices. The record:
  [docs/evidence/accessibility-axe-2026-12-21.json](../evidence/accessibility-axe-2026-12-21.json); the method:
  [docs/evidence/accessibility-axe.md](../evidence/accessibility-axe.md).
- **What that does not show.** An automated engine finds only part of the WCAG failures; no manual audit with a screen
  reader was done, and the check does not cover Purser Cloud's signed-in console.

## Entity and insurance

No prices are given here: ask the providers.

- **Personal liability.** In an eenmanszaak the owner is liable with private assets for everything the business owes,
  including a claim from a customer whose payment went wrong. **Owner action: convert to a BV** (a notarial deed;
  *geruisloze inbreng* may let the eenmanszaak's assets move without immediate tax) **before any payment with real money**,
  and before signing with a financial entity. A BV also gives DORA customers a legal entity to register (with an LEI).
- **Insurance to ask for.** Professional liability (*beroepsaansprakelijkheid*) for errors in the software and service;
  cyber insurance (incident response costs, data breach, liability toward customers); general business liability
  (*bedrijfsaansprakelijkheid*). Ask each insurer whether software that proposes payments, and AI agents, are covered,
  and what they need to see (the security documents in [docs/security/](../security/README.md) help). A financial-entity
  customer will ask for evidence of cover (DORA readiness, [dora.md](dora.md)). **Before the first pilot agreement.**

## Sources

Read on 21 December 2026 unless another date is given. The detailed pages carry their own source lists:
[financial-regulation.md](financial-regulation.md#sources), [cra.md](cra.md#sources), [nis2.md](nis2.md#sources),
[marketing-outreach.md](marketing-outreach.md#sources), [dora.md](dora.md#sources).

- European Accessibility Act, Directive (EU) 2019/882, Art. 4(5): https://eur-lex.europa.eu/eli/dir/2019/882/oj/eng
- ViDA, Council Directive (EU) 2025/516: https://eur-lex.europa.eu/eli/dir/2025/516/oj/eng
- Fiscal Requirements, "Netherlands confirms mandatory B2B e-invoicing for July 2030 and domestic VAT reporting for 2031" (a secondary source): link above
- Algemene wet inzake rijksbelastingen, Art. 52: https://wetten.overheid.nl/BWBR0002320 · Burgerlijk Wetboek Boek 2, Art. 2:10: https://wetten.overheid.nl/BWBR0003045
- GDPR, Regulation (EU) 2016/679, Art. 17(3)(b): https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng
- eIDAS, Regulation (EU) No 910/2014 as amended by Regulation (EU) 2024/1183: https://eur-lex.europa.eu/eli/reg/2014/910/oj/eng
- Cyber Resilience Act, Regulation (EU) 2024/2847: https://eur-lex.europa.eu/eli/reg/2024/2847/oj/eng
- Radio Equipment Directive cybersecurity act, Delegated Regulation (EU) 2022/30: https://eur-lex.europa.eu/eli/reg_del/2022/30/oj/eng
