<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Legitimate-interest assessments

**For every processing activity on GDPR Art. 6(1)(f): the purpose test, the necessity test and the balancing test, and what follows.**

[![Version 1.1](../assets/badges/version-1.1-007f78.svg)](#document-control)&nbsp;[![Review by 2027-05-30](../assets/badges/review_by-2027--05--30-46596a.svg)](#document-control)&nbsp;[![GDPR Art. 6(1)(f)](../assets/badges/GDPR-Art._6~281~29~28f~29-007f78.svg)](gdpr.md#record-of-processing-activities-art-30)&nbsp;[![Not legal advice](../assets/badges/legal_advice-no-46596a.svg)](#document-control)

[How](#how-each-is-assessed) · [R1](#r1) · [R2](#r2) · [R5](#r5) · [R6](#r6) · [R8](#r8) · [R11](#r11) · [R12](#r12) · [R18](#r18) · [Not on (f)](#not-on-f)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by an adviser |
|---|---|---|---|---|
| The owner of Purser (eenmanszaak, KvK 99470160); for R1, R2 and R5, the deploying company (the controller) adopts or replaces it | 1.1 (21 December 2026: R12 after the logs change, R16 and R18 added) | 30 November 2026 | 30 May 2027, and when an activity's purpose, data or recipients change | No |

> [!IMPORTANT]
> **A draft, not legal advice; not reviewed by an adviser.** Test money only. No customer's books are held yet. The trial keeps the invoices a visitor uploads for 7 days. The
> activities and their interests are those of the record of processing
> ([gdpr.md](gdpr.md#record-of-processing-activities-art-30), from
> [`src/compliance/gdpr.ts`](../../src/compliance/gdpr.ts)); `test/compliance-gdpr.test.ts` fails when an activity on
> Art. 6(1)(f) has no assessment here. Where Purser is controller (R6, R8, R11, R12, R14, R16, R18) these are Purser's own; where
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
| **Necessity test** | The platform's security log keeps the route, the outcome, the user agent and the network address cut to its network; rate windows keep a count per address for a day. Without an address, an attack from one network cannot be slowed or traced. Full addresses, bodies, tokens and names are not logged. Since 25 December 2026 Sentinel Guard also counts how each person, API key and agent of a company normally acts (days per hour, country, kind of act, and the class of the highest amount, over 56 days): a stolen session acts under the person's own name, so only what is unlike that person shows it. Counts of days are enough; single acts, times, addresses and what a person reads are left out. |
| **Balancing test** | Users and visitors expect a service that holds payment approvals to log attacks on it. The data is minimised and kept a year (rate windows a day); a database trigger refuses an earlier delete so an attacker cannot erase the trail. It is not used for marketing. The counts of how a person normally acts are profiling in the sense of Art. 4(4), for this one purpose: they lead to a message to the owners or to one more passkey check, never to a decision about the person, a judgement of their work, a sign-out or a refused signature. Nobody is judged on fewer than 8 active days, or on days that span less than 3 weeks; the counts never go to an AI model, are in the person's own data copy, and go with their erasure. A company that employs people should tell them, and may need its works council's consent. |
| **Outcome** | Passes. Safeguards: addresses cut to their network, the year's limit, the log readable only by Purser's platform administrator. |

<a id="r8"></a>

## R8: the hands-on demo

Controller: Purser.

| Step | Assessment |
|---|---|
| **Purpose test** | Letting anyone try Purser without an account, while keeping one visitor from exhausting the demo or abusing it. A real interest in showing the product and keeping it available. |
| **Necessity test** | A salted hash of the visitor's address for the day (not the address), a hash of the visitor's token, and feedback the visitor chooses to give (up to 200 characters). An account would ask for more; the hash is the least that ties a demo company to one visitor for a day. |
| **Balancing test** | Visitors choose to open the demo and are told its companies hold made-up data. In the trial (the pilot in 5 minutes) a visitor uploads their own invoices, which can name a supplier's people: the page says how long they are kept (7 days, or until *Delete now*) and that Claude reads them unless the visitor chose the reader without AI. An adviser has not weighed those people's side yet. The hash cannot be turned back into the address once the day's salt is gone (a day). Feedback is optional and kept 180 days. |
| **Outcome** | Passes. Safeguards: the day's salt, 24 hours for the demo companies, 7 days for a trial, 180 days for feedback ([docs/privacy/retention.md](../privacy/retention.md)). |

<a id="r14"></a>

## R14: Pilot feedback and figures

Controller: Purser. Stored in Purser Cloud (Cloudflare, EU database); no model reads it.

| Step | Assessment |
|---|---|
| **Purpose test** | Learning, during a company's pilot, what works and what does not, from what its users choose to tell us, and answering their notes, and them when they ask to go on or to talk. A real and lawful interest of a service on trial. Since 28 December 2026 also a count of how far each pilot company got, to see whether the pilot works at all; the same interest. |
| **Necessity test** | Only the text the user writes, an internal id for who sent it and the time. No name or network address is kept with it, but the internal id points to the person, so the row is personal data; the 20-a-day cap is counted from the same rows. An answer (since 28 December 2026) is kept beside its note; the e-mail about it goes to the address the person signs in with and says only that there is an answer; who opened it is not recorded. Only a request to go on or to talk holds an e-mail address or phone number, because without it nobody can answer: the one the person types there, sealed. The count (cloud/src/pilotKpis.ts) is made from rows the company's own records already hold: steps, times, days, traps stopped, Claude's cost and a yes, maybe or no. Nothing is tracked in a browser, nothing new is stored but the answer, and no supplier, amount or person is read. |
| **Balancing test** | The user decides to write and what to write; a pilot user expects the provider to read it. It may hold personal data only if the user types it in; it is read only by the platform operator and is not shared. A quote is asked for apart, and the answer is no unless they say yes. Who starts with a pilot key reads beside the box where they accept the terms that steps are counted; a sole trader's company can point to a person, so anyone leaves the count with one press under Your pilot. Totals are shown outside Purser only from five companies on. |
| **Outcome** | **Passes.** Kept until the company is purged, or, since 24 December 2026, until the person who sent it is erased; how to reach them goes when the company leaves or the person is erased; a request nobody answered before Purser closed the company goes with its data, 30 days later. |

<a id="r11"></a>

## R11: Ask Purser on the public demo

Controller: Purser. Anthropic (Claude) answers in the United States.

| Step | Assessment |
|---|---|
| **Purpose test** | Answering the question a visitor chose to ask about Purser, with a model that can read the docs and the demo records. A real interest in explaining the product. |
| **Necessity test** | The question's text and any file the visitor attaches go to the model for that one answer. Without them there is no answer. Purser keeps neither; only hourly counts. The page says not to upload real personal data or invoices. |
| **Balancing test** | The visitor writes the question and is told, under the input, that it goes to Anthropic in the United States. The question is not expected to hold personal data. **Weighing against it:** the transfer to the United States rests on the Standard Contractual Clauses in Anthropic's own terms (recorded 22 December 2026), with an assessment that is still a draft, and a visitor may still type a name or attach a real document. |
| **Outcome** | **Passes only with the transfer gap closed.** Anthropic is not on the Data Privacy Framework list (22 December 2026). Until the owner has confirmed the clauses for Purser's account and a lawyer has read the [draft assessment](templates/tia-anthropic.md) ([transfers.md](transfers.md)), the owner should treat this as an open risk, or switch Claude off for Ask Purser (the docs answer alone). |

<a id="r12"></a>

## R12: serving the public website

Controller: Purser.

| Step | Assessment |
|---|---|
| **Purpose test** | Delivering the pages a visitor asks for, finding faults and abuse in the logs of those requests, and knowing how often two pages are opened. A real interest in a working, safe site that its owner can judge by its readers. |
| **Necessity test** | One log line per request: the method, the path without its query, the status and the time taken (`worker/src/requestLine.ts`; Purser Cloud's line names the route's pattern and the network cut short). A page cannot be served without the request; a fault cannot be found without its log. Since 21 December 2026 Cloudflare's invocation logs are off in every Worker's configuration (`worker/wrangler.jsonc`, as Purser Cloud's since 30 November; `test/workers-observability.test.ts`): they held the full URL with its query, the request's headers and Cloudflare's location fields for the visitor (city, postal code, latitude and longitude), none of which running the site needs. No cookie is used. Counting readers: the site counts by itself how often Home and `/pilot` are opened, the page's name and the day only ([data-inventory.md](../privacy/data-inventory.md#page-views-the-sites-own-count)); less than that would be no count. |
| **Balancing test** | Visitors expect a website to log requests for operations. The lines hold nothing of the visitor (no address, no browser, no location) and Workers Logs keep them at most 7 days (Cloudflare's documented maximum, read 21 December 2026). The count of two pages holds nothing of a visitor and adds no recipient; a visitor can say no on `/cookies`, and a browser that sends Global Privacy Control or Do Not Track is not counted. No page loads a script of another company (27 December 2026). |
| **Outcome** | Passes. Conditions met since 30 November: the logs hold no visitor's address or location and are short-lived. Left: the owner confirms the plan's own Workers Logs period in the dashboard ([owner-checklist.md](../privacy/owner-checklist.md)). |

<a id="r16"></a>

## R16: security reports

Controller: Purser. The security contact (`security@purseragent.com` in `/.well-known/security.txt`), routed by
Cloudflare Email Routing to the owner's mailbox, and GitHub's private vulnerability reports ([SECURITY.md](../../SECURITY.md)).

| Step | Assessment |
|---|---|
| **Purpose test** | Hearing about a weakness from the person who found it, fixing it, and answering or crediting them. Recital 49 names network and information security as a legitimate interest, and a vulnerability contact is what RFC 9116 and the EU's vulnerability-handling rules expect of a product. |
| **Necessity test** | The reporter's address or GitHub account, the name they choose to give and the report. Without an address there is no answer; nothing else is asked for. |
| **Balancing test** | The reporter chooses to write and expects to be answered and, if they wish, credited. A report may describe someone else's data only if the reporter puts it in; it is read by the owner alone and not shared, except a fix's advisory, which names the reporter only with their consent. |
| **Outcome** | Passes. Kept while the report is open and a year after it is closed (proposed; the owner to confirm), then only the published advisory. |

<a id="r18"></a>

## R18: writing to companies

Controller: Purser. The owner's Growth desk behind /inbox ([docs/growth/growth-desk.md](../growth/growth-desk.md)), under
the [outreach rules](marketing-outreach.md). Recital 47 says direct marketing may be a legitimate interest; the
Telecommunicatiewet's own rules on e-mail apply beside this ([marketing-outreach.md](marketing-outreach.md#e-mail)).

| Step | Assessment |
|---|---|
| **Purpose test** | Telling a company that likely has many supplier invoices that a free test exists. A real and lawful commercial interest, for one product, by one person. |
| **Necessity test** | One company at a time: its own page, one address it published for contact, the message and its date. No list is bought or collected, no address guessed, no profile read by software; a person's own address only where they invited contact. Less would not let the owner write relevantly or show where the address came from. |
| **Balancing test** | The message goes to a company's published contact address about its own trade, so the reader can expect it. It says who writes, where the address was found and how to stop; two follow-ups at most. The words of the page may go to Claude in the United States only while the owner has switched the agents on, with addresses and numbers taken out; an answer never does. An objection is absolute (Art. 21(3)): one tap erases everything and a hash remembers the stop. |
| **Outcome** | Passes for the desk as built, by hand and one at a time. Bulk or automated sending, a list from elsewhere or writing to consumers is not covered: assess again and ask counsel first. |

## Not on (f)

- **R3, R4, R7, R9, R21** (the company's books, payments, alerts, receivables and push messages): contract (b) and bookkeeping (c).
- **R10** (pilot requests): steps at the person's request before a contract (b) ([src/business/pilotRequest.ts](../../src/business/pilotRequest.ts)).
- **R13** (privacy questions and requests): answering a request under Arts. 12 to 22, a legal obligation (c).
- **R15** (legal holds): a legal obligation to keep the records (c).

## See also

- [gdpr.md](gdpr.md): the record of processing, Purser as controller, the processor's record.
- [dpia-purser-cloud.md](dpia-purser-cloud.md): the impact assessment for Purser Cloud as a whole.
- [transfers.md](transfers.md): where data goes outside the EEA.
