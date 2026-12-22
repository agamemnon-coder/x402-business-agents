<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Payments, anti-money laundering and crypto-assets

**Whether Purser's model is a payment service, what changes when real money moves, which DNB and AFM licences a step would trigger, and what Purser already does about customers, payees and sanctions.**

[![Money: test only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](#where-purser-stands-today)&nbsp;[![Licence: none held](https://img.shields.io/badge/licence-none_held-46596a?style=flat-square&labelColor=0b1c2c)](#where-purser-stands-today)&nbsp;[![PIS or AIS: counsel open](https://img.shields.io/badge/PIS_or_AIS-counsel_open-46596a?style=flat-square&labelColor=0b1c2c)](#is-purser-cloud-a-payment-service)&nbsp;[![Review by 2027-03-21](https://img.shields.io/badge/review_by-2027--03--21-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[Today](#where-purser-stands-today) · [PSD2](#is-purser-cloud-a-payment-service) · [PSD3 and the PSR](#psd3-and-the-payment-services-regulation) · [E-money](#e-money) · [Real money](#what-changes-when-real-money-moves) · [AML](#anti-money-laundering-wwft-and-the-amlr) · [Sanctions](#sanctions) · [MiCA](#mica-stablecoins-and-x402) · [Sources](#sources)

</div>

## Document control

| Owner | Version | Written | Review by | Sources |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder) | 1.0 | 21 December 2026 | 21 March 2027, at the PSR's publication in the Official Journal, and before any payment with real money | [Sources](#sources), each with the date it was read |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** This is an engineering reading of the rules against Purser's code, with
> sources, written by the maintainer. No lawyer has reviewed it. Every point marked **Counsel: open** needs a qualified
> Dutch financial-regulatory lawyer before Purser moves real money for anyone. The summary table is in
> [regulatory-perimeter.md](regulatory-perimeter.md).

## Where Purser stands today

- **The undertaking.** Purser is a Dutch *eenmanszaak* (sole proprietorship), KvK 99470160: an undertaking without a
  legal personality of its own, pre-revenue. It holds no licence or registration from De Nederlandsche Bank (DNB) or
  the Autoriteit Financiële Markten (AFM).
- **No money of anyone else.** Purser never holds funds. Payments leave a business's own accounts at its own payment
  service provider (Airwallex sandbox; Alta testnet), with that business's credentials. Purser Cloud connects a
  company's Airwallex account by OAuth ([cloud/src/connect.ts](../../cloud/src/connect.ts),
  `test/cloud-real-customers-connect.test.ts`) and never sees a token in its answers.
- **The approval is the business's own control.** Above its limit a payment needs the CFO's passkey signature over the
  exact terms ([src/policy/approvals.ts](../../src/policy/approvals.ts); [psd2-sca.md](psd2-sca.md)). The PSP's own
  strong customer authentication still applies on top.
- **Test money only.** Airwallex sandbox, Alta testnet, x402 on testnet with settlement off by default
  (`test/x402-endpoint.test.ts`). No live key, production endpoint or real account number is in the repository
  ([CLAUDE.md](../../CLAUDE.md#what-purser-is)).

## Is Purser Cloud a payment service?

PSD2 (Directive (EU) 2015/2366), in the Netherlands the Wet op het financieel toezicht (Wft), forbids providing a
payment service without a DNB licence or registration (Wft Art. 2:3a; [DNB, Verbod om zonder vergunning actief te
zijn](https://www.dnb.nl/voor-de-sector/open-boek-toezicht/sectoren/betaalinstellingen/vergunningaanvraag-betaaldiensten-overzichtspagina/verbod-om-zonder-vergunning-actief-te-zijn-als-betaaldienstverlener/)).
Three services matter for Purser:

| PSD2 service | Definition (PSD2 Art. 4) | Purser Cloud, as built | Reading |
|---|---|---|---|
| **Payment initiation (PIS)** | Art. 4(15): initiating a payment order at the request of the payment service user, for a payment account held at another PSP | Once a CFO signs, Purser Cloud's executor calls Airwallex's API with the company's OAuth token and submits the payout from the company's own account | **Close to PIS.** The order comes from the business (its CFO's signature), and Purser Cloud submits it to the business's account at another PSP. That the call goes through Airwallex's partner API and not a PSD2 access interface may not change the qualification. **Counsel: open** |
| **Account information (AIS)** | Art. 4(16): an online service giving consolidated information on payment accounts held with other PSPs | The console and the MCP tools show balances and transactions read from the company's Airwallex account (`cash_position`, `list_transactions`) | **Possibly AIS** when Purser Cloud runs it for other companies. AIS needs a DNB registration, not a full licence ([DNB, Rekeninginformatiedienst?](https://www.dnb.nl/voor-de-sector/open-boek-toezicht/sectoren/betaalinstellingen/vergunningaanvraag-betaaldiensten-overzichtspagina/rekeninginformatiedienst/)). **Counsel: open** |
| **Technical service provider (exclusion)** | Art. 3(j): services that support payment services, the provider never holding the funds; PIS and AIS are expressly not covered | Purser never holds funds | The exclusion fits the **self-hosted** case (a business runs Purser's MIT-licensed runner on its own machines, with its own keys: Purser is then a software supplier). It does **not** cover PIS or AIS, so it does not settle the hosted case. |

Other exclusions do not fit: the commercial agent exclusion needs an agent who negotiates or concludes the sale for
only one side ([DNB, Diensten waarvoor geen vergunning nodig
is](https://www.dnb.nl/voor-de-sector/open-boek-toezicht/sectoren/betaalinstellingen/vergunningaanvraag-betaaldiensten-overzichtspagina/diensten-waarvoor-geen-vergunning-nodig-is/)),
and Purser does not negotiate the businesses' purchases.

**The routes, cheapest first, once real money is wanted:**

1. **Self-hosted only.** The business runs the runner and holds its own keys and tokens; Purser sells software and
   support. The technical-service-provider reading is then strongest. **Counsel: open** (confirm).
2. **Through a licensed partner.** Payments initiated through a licensed PISP or aggregator under its licence, the way
   the planned open banking adapter is shaped ([src/openBanking/pis.ts](../../src/openBanking/pis.ts): planned, no
   aggregator connected), or a platform arrangement where Airwallex carries the regulated part. Needs a contract that
   says who is the PSP. **Counsel: open**
3. **Register or licence Purser.** An AIS registration and, for PIS, a payment institution licence from DNB (process
   and costs: [DNB, Vergunningaanvraag
   betaaldiensten](https://www.dnb.nl/voor-de-sector/open-boek-toezicht/sectoren/betaalinstellingen/vergunningaanvraag-betaaldiensten-overzichtspagina/)).
   A PIS licence needs a legal entity, initial capital, professional indemnity insurance and governance an eenmanszaak
   does not have. Not a near-term route.

## PSD3 and the Payment Services Regulation

| Step | Date | Source |
|---|---|---|
| Commission proposals (PSD3 and PSR) | 28 June 2023 | [COM(2023) 366 and 367](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:52023PC0367) |
| Provisional political agreement | 27 November 2025 | [European Parliament, Legislative Train](https://www.europarl.europa.eu/legislative-train/theme-an-economy-that-works-for-people/file-revision-of-eu-rules-on-payment-services) (updated 13 December 2026) |
| Agreed texts approved in Parliament's ECON committee | 5 May 2026 | same |
| Council position at first reading | 29 October 2026 | [Council, ST 8535/26 REV 1](https://data.consilium.europa.eu/doc/document/ST-8535-2026-REV-1/en/pdf) |
| Parliament's plenary approval | 15 December 2026, as reported by [Stibbe](https://www.stibbe.com/publications-and-insights/what-changes-now-that-the-european-parliament-has-adopted-psd3-and-the) (15 December 2026); the Legislative Train still read "needs to be formally adopted" on 13 December | to verify in the Official Journal |
| Publication in the Official Journal | Not yet on 21 December 2026 | — |
| Application | The PSR 21 months after entry into force (20 days after publication); PSD3 after transposition | Stibbe, above; verify in the published text |

**What it means for Purser:** nothing applies yet, and PSD2 stays the law until the PSR applies (realistically 2028).
The PSR is a regulation (directly applicable), merges e-money into the payment services framework, and puts new duties
on PSPs (verification of payee, fraud prevention and liability, spending limits). Read the published text for the
exclusions (technical service providers, PIS and AIS) before relying on the reading above. **Counsel: open** (the final
wording of the PSR's exclusions and whether contractual API access is treated as payment initiation).

## E-money

Purser issues no stored value and holds no balances for customers. The agents' cards are issued by Airwallex to the
business's own Airwallex account ([pci-dss-scope.md](pci-dss-scope.md)); prepaid value sits with Airwallex. **Trigger:**
any Purser-held balance, credit or token that customers can spend would be e-money (an electronic money institution
licence under the Wft) or, under the PSR, an e-money service.

## What changes when real money moves

Each line is a trigger: before any one of them happens, take it to counsel and, where the answer is "a licence", to
the AFM and DNB InnovationHub (a pre-application question, free).

| Trigger | What it would be | Licence or registration |
|---|---|---|
| Purser Cloud, hosted, submits a real payout for another company | Possibly PIS | DNB payment institution licence, or done under a licensed partner. **Counsel: open** |
| Purser Cloud shows real balances of another company's account | Possibly AIS | DNB registration as AIS provider. **Counsel: open** |
| Funds pass through an account in Purser's name, even for a second | Money remittance or acquiring | DNB payment institution licence; safeguarding |
| A balance Purser holds that customers can spend | E-money | DNB electronic money institution licence |
| Purser holds a customer's crypto-asset keys or moves stablecoins for it | MiCA custody or transfer services; for e-money tokens also a PSD2 payment service (EBA, from 2 March 2026) | AFM CASP authorisation, and DNB licence for e-money token transfers. See [MiCA](#mica-stablecoins-and-x402) |
| Purser becomes a PSP or CASP | An obliged institution under the Wwft (and the AMLR from 10 July 2027) | Customer due diligence, transaction monitoring, reporting to FIU-Nederland |

The money-path controls already in code do not change with real money (the CFO's signature over the exact terms, the
re-check before execution, one payout per bill: [docs/assurance.md](../assurance.md)); what changes is who is allowed to
run them for whom.

## Anti-money laundering: Wwft and the AMLR

- **Wwft (now) and the AMLR, Regulation (EU) 2024/1624 (from 10 July 2027).** The obliged entities are banks, payment
  and e-money institutions, CASPs, auditors, external accountants, tax advisers and the other professions the acts list.
  Purser is none of them while it holds no licence; a software supplier to a business is not an obliged entity.
  **Counsel: open:** whether running the books and VAT features as a hosted service for customers (the Coder agent
  codes ledger entries; the VAT summary) could ever bring Purser under the accountants' or tax advisers' category. The
  reading here is no, because the customer keeps its books and files its own returns.
- **What Purser checks about its pilot customers (not a legal duty today; good practice and what a partner bank will
  ask).** Before a pilot agreement is signed, the owner records, for each customer:
  1. its KvK extract (legal form, registered address, who may sign: *bevoegdheid*) and, for a non-Dutch business, the
     equivalent register entry;
  2. its VAT number, checked in the EU's VIES service;
  3. the signatory's name and role matched to the extract;
  4. a sanctions check of the business and the signatory (next section), with the date and the list version;
  5. its country of establishment: no customer established in Russia or Belarus (the services bans below).
  Keep the record with the pilot agreement, seven years ([retention.md](retention.md)). This is a minimal business
  identity check, not customer due diligence in the Wwft's sense.

## Sanctions

Sanctions law applies to everyone, not only to licensed firms: the Sanctiewet 1977 makes the EU regulations
enforceable in the Netherlands, and those regulations forbid making funds or economic resources available to listed
persons (for example Regulation (EU) No 269/2014, Art. 2). Regulation (EU) No 833/2014 Art. 5n also forbids providing
certain IT consultancy and software services for enterprise management to persons established in Russia.

| What | Exists today | Gap |
|---|---|---|
| **Payee screening in the Alta path** | Before a payment may leave the ComplianceSendPolicy contract, Purser screens the payee (an approved payee and not on the sanctions list) and signs a decision bound to that payment, valid at most an hour ([src/compliance/screening.ts](../../src/compliance/screening.ts), `test/compliance-screening.test.ts`; run on Alta testnet: [docs/runs/2026-10-30-compliance-policy.md](../runs/2026-10-30-compliance-policy.md)) | The list is a **test list** with a stand-in sanctioned address; no screening provider or official list is connected |
| **Payee screening in the Airwallex path** | Airwallex screens its own payments as the PSP; Purser adds the CFO's payee allowlist and the signed exact terms | Purser does not itself screen fiat payees against a list |
| **Customer screening** | The checklist above (manual) | Not in code; nothing recorded yet because there is no customer |

Owner action before the first payment with real money: connect an official list (the EU Financial Sanctions Database,
consolidated list) or a provider to `screenPayee`, record the list version per decision as the code already does, and
screen fiat payees too. **Counsel: open:** whether selling a SaaS subscription to a company owned or controlled by a
listed person is "making economic resources available" (screen ownership, not only the name).

## MiCA, stablecoins and x402

MiCA, Regulation (EU) 2023/1114, applies in full since 30 December 2024 (its stablecoin titles since 30 June 2024). USDC
is an **e-money token** under MiCA. The Transfer of Funds Regulation, (EU) 2023/1113, applies the travel rule to CASPs.

| Situation | Reading |
|---|---|
| Testnet only (today) | No crypto-asset with value moves; MiCA's services are not provided. x402 settlement is off by default, with caps per request and per day when on (`test/x402-endpoint.test.ts`). |
| Purser **receives** stablecoins for its own API or MCP calls (x402 as a merchant) | Being paid in a crypto-asset for one's own service is not a crypto-asset service. Bookkeeping and VAT still apply. |
| A business pays with stablecoins from a wallet **it controls** (its own key, on its own device or HSM), Purser proposing and the CFO signing | Likely not a CASP service by Purser: Purser neither holds the key nor transfers on the client's behalf. **Counsel: open** |
| Purser Cloud **holds** a customer's private key or signs transfers with it | Custody and administration, and transfer services, on behalf of clients: MiCA Art. 3(1)(16)(a) and (j), an AFM CASP authorisation. For e-money tokens, the EBA advises national authorities to treat these as PSD2 payment services and to require a PSD2 authorisation from **2 March 2026** ([EBA No Action letter, 10 June 2025](https://www.eba.europa.eu/publications-and-media/press-releases/eba-publishes-no-action-letter-interplay-between-payment-services-directive-psd23-and-markets-crypto)). |

Owner action: keep x402 and Alta on testnet until counsel has answered the custody question; design the mainnet path
so that the business holds its own key (non-custodial) and Purser only proposes and verifies.

## Sources

Read on 21 December 2026 unless another date is given.

- PSD2, Directive (EU) 2015/2366, Arts. 3(j), 4(15), 4(16), 33: https://eur-lex.europa.eu/eli/dir/2015/2366/oj/eng
- Wet op het financieel toezicht, Arts. 1:5a and 2:3a: https://wetten.overheid.nl/BWBR0020368
- DNB, Vergunningaanvraag betaaldiensten and its pages on exclusions, AIS and PIS (page dated 18 February 2019, modified 24 November 2026): links above
- European Parliament, Legislative Train, Payment services regulation (updated 13 December 2026): link above
- Council position at first reading, ST 8535/26 REV 1 (29 October 2026): link above
- Stibbe, "What changes now that the European parliament has adopted PSD3 and the PSR?" (15 December 2026), a law firm's note, not an official source: link above
- Wwft: https://wetten.overheid.nl/BWBR0024282 · AMLR, Regulation (EU) 2024/1624 (applies 10 July 2027): https://eur-lex.europa.eu/eli/reg/2024/1624/oj/eng
- Sanctiewet 1977 (on wetten.overheid.nl) · EU Sanctions Map: https://www.sanctionsmap.eu · Regulation (EU) No 833/2014: https://eur-lex.europa.eu/eli/reg/2014/833/oj/eng
- MiCA, Regulation (EU) 2023/1114: https://eur-lex.europa.eu/eli/reg/2023/1114/oj/eng · Transfer of Funds Regulation (EU) 2023/1113: https://eur-lex.europa.eu/eli/reg/2023/1113/oj/eng
- EBA No Action letter on PSD2 and MiCA (10 June 2025): link above
