<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Pilot agreement: a template

**A short agreement for a company that pilots Purser on test money: no warranty, a liability cap, confidentiality, the data processing agreement attached, AI output as advice, the company's CFO authorising every payment, and the payment provider's own terms for execution.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-475569?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Signed: with nobody](https://img.shields.io/badge/signed-with_nobody-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-16a34a?style=flat-square&labelColor=1f2937)](#3-test-money-only)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Signed |
|---|---|---|---|---|---|
| The maintainer | 0.1 (draft) | 30 November 2026 | Before it is offered to anyone | No | With nobody |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel.** It is the maintainer's draft for a lawyer to review and
> adapt before it is offered to any company. There is no company behind Purser yet, so the provider's details are
> blanks. Words in **[brackets]** are for the parties to fill in; *notes in italics* are for the lawyer and are
> removed before signing.

## 1. Parties

- **Provider:** **[Purser's legal name, registered address, registration number]**. *Blank until a company is
  registered: a pilot should not be signed by a private person without the lawyer's advice on liability.*
- **Company:** **[the pilot company's legal name, registered address, registration number]**, represented by
  **[name, role]**.

## 2. The pilot

1. The provider gives the company access to Purser (Purser Cloud and, where agreed, the runner software) from
   **[start date]** to **[end date]** (the *pilot period*), to evaluate AI agents that read supplier invoices, check
   them and propose payments, which the company's approvers approve or reject.
2. The pilot's scope, the people who take part and what success looks like are in **[Annex A, filled in together]**.
3. Either party may end the pilot at any time by writing to the other; clause 9 then applies.

## 3. Test money only

1. The pilot moves **test money only**: payments run in Airwallex's sandbox, on a simulated bank or on a public
   testnet, never with real funds. **[If real payments are ever to be made, that is a separate written agreement and
   not part of this pilot.]**
2. Nothing in the pilot is a payment service provided by the provider. Purser is software; it does not hold, receive or
   transmit the company's money.

## 4. The company authorises every payment

1. Every payment above the limits the company's CFO sets in Purser needs the approval of the company's own
   **authorised approver (the CFO, or a second approver the company names)**, given with their own passkey over the
   exact terms of that payment. Below those limits, payments run within the limits the CFO signed.
2. The company decides who may approve, sets and changes its limits, and remains responsible for every payment its
   approvers authorise and for the limits it sets. The provider never approves a payment for the company.

## 5. AI output is advice

1. Purser's AI agents and Ask Purser use AI models (Anthropic's Claude). What they write (readings of invoices, review
   notes, proposals, answers) is **advice to the company's people, not a decision**, and can be wrong. It is labelled
   as AI-generated.
2. The company checks what it relies on. No decision with legal or similarly significant effect on a person is made by
   a model.

## 6. Execution by the payment provider

1. Where a payment is executed through a payment provider (Airwallex; on a testnet, Alta), **that provider's own terms
   govern the execution**, between the company and that provider. The company opens and holds its own account with the
   provider, accepting its terms. *Lawyer: confirm how the company's account is opened in the pilot (its own sandbox
   account, or a connected account through Purser's platform) and adapt.*
2. The provider of Purser is not a party to those terms and is not responsible for the payment provider's acts or
   availability.

## 7. Data protection

1. For the company's personal data in Purser, the company is the controller and the provider its processor. The
   **data processing agreement in Annex B** ([dpa.md](dpa.md)) applies and prevails on personal data.
2. The company does not upload real personal data or real invoices beyond what the pilot needs, and none at all to the
   public demo or Ask Purser.
3. After the pilot the company takes its export; the provider deletes the company's data 30 days later, unless the
   company instructs the provider in writing to archive its books (the DPA, clause 9).

## 8. Confidentiality

1. Each party keeps the other's confidential information (anything marked or reasonably understood as confidential,
   including the company's books and the provider's non-public code and plans) confidential, uses it only for the
   pilot, and shares it only with people who need it and are bound to the same duty.
2. This does not cover information that is public without a breach, already known, independently developed, or that
   the law requires to be disclosed (after telling the other party where allowed).
3. These duties last **[two years]** after the pilot ends. *Lawyer: Purser's code is open source; say that the
   published repository is not confidential.*

## 9. No warranty

1. The pilot is provided **as is and as available**, free of charge **[or: for EUR [amount]]**, for evaluation. The
   provider gives no warranty that Purser is fit for a purpose, error-free, secure against every attack or always
   available. There is no service level agreement; the objectives in [ops/slo.md](../../ops/slo.md) are not promises.
2. *Lawyer: check consumer law does not apply (business to business) and how far a warranty exclusion holds under
   Dutch law (Art. 6:248 BW, reasonableness and fairness).*

## 10. Liability

1. Each party's total liability under or in connection with this pilot is limited to **[EUR [amount], e.g. the fees
   paid, or a fixed amount if free]**.
2. Neither party is liable for indirect or consequential loss, lost profit or lost data, except as clause 10.3 says.
3. The limits do not apply to liability that cannot be limited by law, including for intent or deliberate recklessness
   (*opzet of bewuste roekeloosheid*) of a party or its management. *Lawyer: add the data protection carve-out the DPA
   needs, and check the cap against the provider's insurance, if any (none today).*

## 11. Intellectual property and feedback

The provider keeps all rights in Purser; the company keeps all rights in its data. The company may give feedback; the
provider may use it to improve Purser without paying for it and without naming the company **[unless agreed]**.

## 12. Law and courts

Dutch law applies. Disputes go to the competent court in **[city]**, the Netherlands. *Lawyer: confirm.*

## Signatures

| For the provider | For the company |
|---|---|
| **[name, role, date]** | **[name, role, date]** |

## Annexes

- **Annex A:** the pilot's scope, participants, success measures (to fill in together).
- **Annex B:** the data processing agreement ([dpa.md](dpa.md)), filled in and signed.
