<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Legitimate-interest assessments

**For every processing activity on GDPR Art. 6(1)(f): the purpose test, the necessity test and the balancing test, and what follows.**

[![Version 1.0](https://img.shields.io/badge/version-1.0-5996f9?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Review by 2027-05-30](https://img.shields.io/badge/review_by-2027--05--30-f59e0b?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![GDPR Art. 6(1)(f)](https://img.shields.io/badge/GDPR-Art._6%281%29%28f%29-0ea5e9?style=flat-square&labelColor=1f2937)](gdpr.md#record-of-processing-activities-art-30)&nbsp;[![Not legal advice](https://img.shields.io/badge/legal_advice-no-475569?style=flat-square&labelColor=1f2937)](#document-control)

[How](#how-each-is-assessed) · [R1](#r1) · [R2](#r2) · [R5](#r5) · [R6](#r6) · [R8](#r8) · [R11](#r11) · [R12](#r12) · [Not on (f)](#not-on-f)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by an adviser |
|---|---|---|---|---|
| The maintainer; for R1, R2 and R5, the deploying company (the controller) adopts or replaces it | 1.0 | 30 November 2026 | 30 May 2027, and when an activity's purpose, data or recipients change | No |

> [!IMPORTANT]
> **A draft, not legal advice; not reviewed by an adviser.** Test money only: no real company's data is held. The
> activities and their interests are those of the record of processing
> ([gdpr.md](gdpr.md#record-of-processing-activities-art-30), from
> [`src/compliance/gdpr.ts`](../../src/compliance/gdpr.ts)); `test/compliance-gdpr.test.ts` fails when an activity on
> Art. 6(1)(f) has no assessment here. Where Purser is controller (R6, R8, R11, R12) these are Purser's own; where
> the company using Purser is controller (R1, R2, R5) they are a starting point for that company, which must make its
> own.

## How each is assessed

The three steps the EDPB's guidelines on Art. 6(1)(f) and the Autoriteit Persoonsgegevens describe, in order. An
activity that fails a step stops there and needs another basis or a change.

```mermaid
flowchart LR
  P["1. Purpose test<br/>a real, lawful,<br/>present interest?"] --> N["2. Necessity test<br/>needed, and no<br/>less intrusive way?"]
  N --> B["3. Balancing test<br/>do the person's rights<br/>override it?"]
  B --> O["Outcome<br/>and safeguards"]
```

Each person can object to an activity on (f) at any time (Art. 21(1)): Purser then stops unless it shows compelling
legitimate grounds that override, or needs the data for a legal claim. How to object: the privacy contact on
[/privacy](../../src/redesign/privacy.ts).

<a id="r1"></a>

## R1: security of sign-in to Purser Cloud

Controller: the company using Purser Cloud (Purser processes). Part of R1 only: the sign-in itself rests on the
contract (b); this is the security part.

| Step | Assessment |
|---|---|
| **Purpose test** | Keeping the company's account safe: spotting a stolen session or a sign-in from an unusual network. A real and present interest of the company and of the people whose data the account holds. |
| **Necessity test** | A session row keeps the sign-in time, the user agent cut short and the network address cut to its network, not the full address. Without them a stolen session cannot be told from the person's own. Nothing more is kept for this purpose. |
| **Balancing test** | The people are the company's own staff, who expect their employer's finance tool to secure their sign-in. The data is low in sensitivity and minimised; it is not used for anything else, not shared beyond Cloudflare, and deleted a day after the session ends, at once on erasure and at offboarding. |
| **Outcome** | Passes, as proposed, for the company to adopt. Safeguards: the cut network address, the short retention ([docs/privacy/retention.md](../privacy/retention.md)). |

<a id="r2"></a>

## R2: proving who approved a payment

Controller: the company using Purser Cloud (Purser processes). The bookkeeping part rests on (c).

| Step | Assessment |
|---|---|
| **Purpose test** | Proving, to the company's auditor and in a dispute, which person approved which exact payment terms. A real interest: approvals of payments are what an auditor and a court ask for. |
| **Necessity test** | A passkey signature over the SHA-256 of the exact terms, the passkey's label and public key, and the approver's name on the approval. Without the name the signature proves nothing to a reader; nothing about the person beyond that is kept. |
| **Balancing test** | Approvers are the company's CFO and second approver, acting in their role; they expect their approvals to be recorded. The record is kept with the books for as long as the books are. |
| **Outcome** | Passes, as proposed, for the company to adopt. Safeguards: no biometric leaves the person's device (a passkey signs on it); approvals are visible to the company's own people only. |

<a id="r5"></a>

## R5: investigating a disputed payment

Controller: the company using Purser (Purser processes in Purser Cloud). The handling of a dispute rests on the
contract (b); this is the investigation and the record of what the agents did.

| Step | Assessment |
|---|---|
| **Purpose test** | Resolving a disputed payment and being able to show what the company's agents did and why. A real interest of the company. |
| **Necessity test** | The claim, its evidence and the agents' messages about it; the messages may quote invoice data. A dispute cannot be judged without them. The agents' messages are kept a year ([retention.md](retention.md)), disputes with the books. |
| **Balancing test** | The people are customers in a dispute and suppliers quoted in a message. They expect a company to look into a dispute they raised or are part of. The messages are not used to profile anyone and are seen by the company's people only. |
| **Outcome** | Passes, as proposed, for the company to adopt. Safeguards: the year's limit on the agents' messages; Purser's code makes no decision about a person ([controls.md](controls.md)). |

<a id="r6"></a>

## R6: security monitoring

Controller: Purser.

| Step | Assessment |
|---|---|
| **Purpose test** | Keeping Purser and the companies' books safe from attacks and abuse, and being able to investigate an incident afterwards. Recital 49 names network and information security as a legitimate interest. |
| **Necessity test** | The platform's security log keeps the route, the outcome, the user agent and the network address cut to its network; rate windows keep a count per address for a day. Without an address, an attack from one network cannot be slowed or traced. Full addresses, bodies, tokens and names are not logged. |
| **Balancing test** | Users and visitors expect a service that holds payment approvals to log attacks on it. The data is minimised and kept a year (rate windows a day); a database trigger refuses an earlier delete so an attacker cannot erase the trail. It is not used for marketing or profiling. |
| **Outcome** | Passes. Safeguards: addresses cut to their network, the year's limit, the log readable only by Purser's platform administrator. |

<a id="r8"></a>

## R8: the hands-on demo

Controller: Purser.

| Step | Assessment |
|---|---|
| **Purpose test** | Letting anyone try Purser without an account, while keeping one visitor from exhausting the demo or abusing it. A real interest in showing the product and keeping it available. |
| **Necessity test** | A salted hash of the visitor's address for the day (not the address), a hash of the visitor's token, and feedback the visitor chooses to give (up to 200 characters). An account would ask for more; the hash is the least that ties a demo company to one visitor for a day. |
| **Balancing test** | Visitors choose to open the demo and are told it holds made-up data. The hash cannot be turned back into the address once the day's salt is gone (a day). Feedback is optional and kept 180 days. |
| **Outcome** | Passes. Safeguards: the day's salt, 24 hours for the demo companies, 180 days for feedback ([docs/privacy/retention.md](../privacy/retention.md)). |

<a id="r14"></a>

## R14: Pilot feedback

Controller: Purser. Stored in Purser Cloud (Cloudflare, EU database); no model reads it.

| Step | Assessment |
|---|---|
| **Purpose test** | Learning, during a company's pilot, what works and what does not, from what its users choose to tell us. A real and lawful interest of a service on trial. |
| **Necessity test** | Only the text the user writes, an internal id for who sent it and the time. No name, e-mail address or network address is kept with it; the 20-a-day cap is counted from the same rows. |
| **Balancing test** | The user decides to write and what to write; a pilot user expects the provider to read it. It may hold personal data only if the user types it in; it is read only by the platform operator and is not shared. |
| **Outcome** | **Passes.** Kept until the company is purged; erasable with the company. |

<a id="r11"></a>

## R11: Ask Purser on the public demo

Controller: Purser. Anthropic (Claude) answers in the United States.

| Step | Assessment |
|---|---|
| **Purpose test** | Answering the question a visitor chose to ask about Purser, with a model that can read the docs and the demo records. A real interest in explaining the product. |
| **Necessity test** | The question's text and any file the visitor attaches go to the model for that one answer. Without them there is no answer. Purser keeps neither; only hourly counts. The page says not to upload real personal data or invoices. |
| **Balancing test** | The visitor writes the question and is told, under the input, that it goes to Anthropic in the United States. The question is not expected to hold personal data. **Weighing against it:** the transfer to the United States has no safeguard recorded yet (no Data Privacy Framework check, no Standard Contractual Clauses), and a visitor may still type a name or attach a real document. |
| **Outcome** | **Passes only with the transfer gap closed.** Until a Chapter V safeguard for Anthropic is recorded ([transfers.md](transfers.md), [templates/tia.md](templates/tia.md)), the owner should treat this as an open risk: either check and record Anthropic's DPF listing or sign its SCCs, or switch Claude off for Ask Purser (the docs answer alone). |

<a id="r12"></a>

## R12: serving the public website

Controller: Purser.

| Step | Assessment |
|---|---|
| **Purpose test** | Delivering the pages a visitor asks for, finding faults and abuse in the logs of those requests, and, when switched on, knowing how many people read the public pages. A real interest in a working, safe site that its owner can judge by its readers. |
| **Necessity test** | The request's URL and method and the request metadata Cloudflare's Workers Logs record. A page cannot be served without the request; a fault cannot be found without its log. No cookie is used. Counting readers: Cloudflare's own request counts include crawlers, so a count of people needs the page to report its view. Cloudflare Web Analytics does that with the least data on offer: no cookie, no browser storage, the address and referrer without query or fragment, the user agent and load timings; it runs only when the owner sets `WEB_ANALYTICS_TOKEN`, only on the public pages, never on the CFO's dashboard, the phone pages, `/inbox`, `/verify` or `/pilot-scope` ([worker/src/webAnalytics.ts](../../worker/src/webAnalytics.ts)). |
| **Balancing test** | Visitors expect a website to log requests for operations. The logs are kept for the period of Cloudflare's plan, which the owner has **not checked yet**; a shorter, known period would weigh better. A cookieless page count by the host that already serves every request adds no new recipient and no profile across sites; Cloudflare says it does not fingerprint visitors. Whether it needs consent under the Dutch Telecommunicatiewet (Art. 11.7a, the ePrivacy rule on reading from a device) has **not been checked by counsel**; /privacy says it is used, and it is off unless set. |
| **Outcome** | Passes, on the condition that the owner checks and records the Workers Logs period ([data-inventory.md](../privacy/data-inventory.md#purser-cloud-logs)) and considers switching the site Worker's invocation logs off as Purser Cloud's are. |

## Not on (f)

- **R3, R4, R7, R9** (the company's books, payments, alerts and receivables): contract (b) and bookkeeping (c).
- **R10** (pilot requests): steps at the person's request before a contract (b) ([src/business/pilotRequest.ts](../../src/business/pilotRequest.ts)).
- **R13** (privacy questions and requests): answering a request under Arts. 12 to 22, a legal obligation (c).

## See also

- [gdpr.md](gdpr.md): the record of processing, Purser as controller, the processor's record.
- [dpia-purser-cloud.md](dpia-purser-cloud.md): the impact assessment for Purser Cloud as a whole.
- [transfers.md](transfers.md): where data goes outside the EEA.
