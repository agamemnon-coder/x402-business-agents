<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Pilot agreement: a template

**A short agreement for a company that pilots Purser on test money: 30 days and up to 100 invoices, free, no warranty, a liability cap, confidentiality, the data processing agreement attached, AI output as advice, the company's CFO authorising every payment, and the payment provider's own terms for execution.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Signed: with nobody](https://img.shields.io/badge/signed-with_nobody-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](#3-test-money-only)&nbsp;[![Nederlands](https://img.shields.io/badge/Nederlands-pilotovereenkomst-007f78?style=flat-square&labelColor=0b1c2c)](pilotovereenkomst.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Signed |
|---|---|---|---|---|---|
| The maintainer | 0.5 (draft) | 27 December 2026 | Before it is offered to anyone | No | With nobody |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel.** It is the maintainer's draft for a lawyer to review and
> adapt before it is offered to any company. The provider's details are filled in by the site from
> `PURSER_LEGAL_ENTITY`; words in other **[brackets]** are for the parties to fill in; `{{placeholders}}` are the shared
> settings in [README.md](README.md#settings); *notes marked Counsel: open* are for the lawyer and are removed before
> signing. The site renders it at `/pilot-agreement` (and the Dutch text, [pilotovereenkomst.md](pilotovereenkomst.md),
> at `/nl/pilotovereenkomst`) only while its Worker has `PURSER_LEGAL_ENTITY`.

## 1. Parties

- **Provider:** **[Purser's legal name, trade name, legal form and KvK number]** ("Purser").
- **Company:** **[the pilot company's legal name, registration number]**, represented by **[name, role]**.

Purser's [terms of service](terms-of-service.md) apply to the pilot. Where this agreement differs from them, this
agreement prevails. *Counsel: open. Purser is an eenmanszaak: the owner signs personally and is liable with private assets; consider insurance or a BV before signing.*

## 2. The pilot

1. Purser gives the company access to Purser Cloud (and, where agreed, the runner software) to evaluate AI agents that
   read supplier invoices, check them and propose payments, which the company's approvers approve or reject.
2. The pilot runs **30 days** from the day it starts in Purser Cloud, for up to **100 of the company's own invoices**.
   Once the 100 invoices are used, no new invoice of the company's own is taken in; practice invoices and payments go on
   until the 30 days end. After the 30 days the company takes in no new invoice and files or sends no payment; it stays readable (invoices, payments, the books, the audit trail and the report). Purser may extend the
   pilot at the company's request. The company's owners are told five days before the 30 days end and at their end.
   If the pilot is not extended, Purser closes the company **14 days** after the 30 days end (later if the notice of
   the end has not yet reached an owner; and if the company asked to go on or to talk and has no answer yet, later still,
   at most **60 days**; after an answer it stays open for at least **7 days** more, within those 60 days): sign-ins, passkeys, keys and message targets end then, and the company's
   data is deleted **30 days** after the closing. Nothing is closed or deleted while a legal hold applies.
3. The pilot's scope, the people who take part and what success looks like are in **[Annex A, filled in together]**.
4. Either party may end the pilot at any time by e-mail; clause 7.3 then applies.

## 3. Test money only

1. The pilot moves **test money only**: payments run in Airwallex's sandbox, on a simulated bank or on a public
   testnet, never with real funds. Real payments, if ever, need a separate written agreement and are not part of this
   pilot.
2. Nothing in the pilot is a payment service provided by Purser. Purser is software; it never holds, receives or
   transmits the company's money.

## 4. The company authorises every payment

1. Every payment above the limits the company's CFO sets in Purser needs the approval of the company's own
   **authorised approver (the CFO, or a second approver the company names)**, given with their own passkey over the
   exact terms of that payment. Below those limits, payments run within the limits the CFO signed.
2. The company decides who may approve, sets and changes its limits, and remains responsible for every payment its
   approvers authorise and for the limits it sets. Purser never approves a payment for the company.

## 5. AI output is advice

1. Purser's AI agents and Ask Purser use AI models (Anthropic's Claude). What they write (readings of invoices, review
   notes, proposals, answers) is **advice to the company's people, not a decision**, and can be wrong. It is labelled
   as AI-generated.
2. The company checks what it relies on. No decision with legal or similarly significant effect on a person is made by
   a model.

## 6. Execution by the payment provider

1. Where a payment is executed through a payment provider (Airwallex; on a testnet, Alta), **that provider's own terms
   govern the execution**, between the company and that provider. *Counsel: open. Confirm how the company's account is opened in the pilot (its own sandbox account, or Purser's shared sandbox) and adapt.*
2. Purser is not a party to those terms and is not responsible for the payment provider's acts or availability.

## 7. Data protection

1. For the company's personal data in Purser, the company is the controller and Purser its processor. The
   **data processing agreement in Annex B** ([dpa.md](dpa.md)) applies and prevails on personal data.
2. The company uploads no real personal data and no real invoices beyond what the pilot needs, and none at all to the
   public demo or Ask Purser.
3. After the pilot the company takes its export; Purser deletes the company's data 30 days after it offboards, unless
   the company instructs Purser in writing to archive its books (the DPA, clause 9). When Purser closes a pilot that
   ended and was not extended (clause 2.2), it makes no archive: the data is deleted 30 days after the closing; a
   company that wants its books archived offboards itself first, with that instruction.

## 8. Confidentiality

1. Each party keeps the other's confidential information (anything marked or reasonably understood as confidential,
   including the company's books and Purser's non-public plans) confidential, uses it only for the pilot, and shares it
   only with people who need it and are bound to the same duty.
2. This does not cover information that is public without a breach, already known, independently developed, or that
   the law requires to be disclosed (after telling the other party where allowed). Purser's published source code (MIT
   licence) is not confidential.
3. These duties last **{{confidentiality}}** after the pilot ends.

## 9. No warranty

1. The pilot is provided **as is and as available**, free of charge, for evaluation. Purser gives no warranty that it
   is fit for a purpose, error-free, secure against every attack or always available. There is no service level
   agreement; the [service level statement](service-levels.md) describes best effort only.
2. *Counsel: open. Business to business; check how far the warranty exclusion holds under Art. 6:248 lid 2 BW.*

## 10. Liability

1. Purser's total liability under or in connection with this pilot is limited to **{{liability_cap}}**. As the pilot is
   free, its liability is excluded to the extent the law allows. If that exclusion does not hold, it is limited to
   EUR 1,000 in total.
2. Neither party is liable for indirect or consequential loss, lost profit or lost data, except as clause 10.3 says.
3. The limits do not apply to liability that cannot be limited by law, including for intent or deliberate recklessness
   (*opzet of bewuste roekeloosheid*) of a party or its management. *Counsel: open. Add the data protection carve-out the DPA needs, if any, and check the cap against Purser's insurance (none recorded).*

## 11. Intellectual property and feedback

Purser keeps all rights in Purser (its public code is under the MIT licence); the company keeps all rights in its data.
The company may give feedback; Purser may use it to improve Purser without paying for it and without naming the company
**[unless agreed]**.

## 12. Law and courts

Dutch law applies. Disputes go to **{{forum}}**. {{prevailing_language}}

## Signatures

| For Purser | For the company |
|---|---|
| **[name, role, date]** | **[name, role, date]** |

## Annexes

- **Annex A:** the pilot's scope, participants, success measures (to fill in together).
- **Annex B:** the data processing agreement ([dpa.md](dpa.md)), filled in and signed.

## See also

- [pilotovereenkomst.md](pilotovereenkomst.md): the Dutch text.
- [terms-of-service.md](terms-of-service.md) and [README.md](README.md).
