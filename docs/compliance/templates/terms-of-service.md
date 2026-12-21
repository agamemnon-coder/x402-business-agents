<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Terms of service: a template

**Draft terms for Purser Cloud and its public demo, for business users, on test money: what Purser is and is not, who authorises payments, AI output as advice, no warranty, a liability cap, data protection, and ending the service.**

[![Template, not legal advice](https://img.shields.io/badge/template-not_legal_advice-475569?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Reviewed by counsel: no](https://img.shields.io/badge/reviewed_by_counsel-no-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)&nbsp;[![Published: no](https://img.shields.io/badge/published-no-f43f5e?style=flat-square&labelColor=1f2937)](#document-control)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 0.1 (draft) | 30 November 2026 | Before Purser Cloud is offered to anyone outside a pilot | No | No |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel; not in force.** Nobody has accepted these terms and the
> site does not show them. There is no company behind Purser yet, so the provider is a blank. Words in **[brackets]**
> are to fill in; *notes in italics* are for the lawyer. For a pilot, use [pilot-agreement.md](pilot-agreement.md).
> The site renders this template at `/terms` (version and date shown, the lawyer's notes left out) only while its
> Worker has `PURSER_LEGAL_ENTITY` ([worker/README.md](../../../worker/README.md#who-runs-purser-the-imprint-terms-and-dpa));
> until then that address answers 404. Setting it publishes these terms: have counsel review them first.

## 1. Who we are

These terms are between **[Purser's legal name, address, registration number]** ("Purser", "we") and the business that
uses Purser Cloud ("you"). Purser Cloud is for businesses only, not for consumers. *Lawyer: Dutch law on general terms
(Art. 6:231 ff. BW): make sure they are provided before or at the conclusion of the contract.*

## 2. What Purser is, and is not

1. Purser is software: AI agents that read supplier invoices, check them and propose payments, a console, an API and an
   MCP server, and records you can verify.
2. **Purser is not a bank, a payment institution or an e-money institution.** It does not hold, receive or transmit your
   money. Payments are executed by a payment provider you hold an account with, under that provider's own terms.
3. **Today Purser runs on test money only**: the Airwallex sandbox, a simulated bank and a public testnet. **[Until
   this sentence is changed by a new version of these terms, nothing in Purser moves real funds.]**

## 3. Your account

1. You keep your people's passkeys and keys safe, and you decide who has which role. You tell us at once if you think
   an account or key is misused.
2. You are responsible for what is done under your account, within the limits you set.

## 4. You authorise your payments

1. A payment above the limits your CFO sets needs the approval of your own authorised approver, given with their own
   passkey over the exact terms. Below those limits, payments run within the limits your CFO signed.
2. You set and change the limits, and you are responsible for the payments your approvers authorise and for the limits
   you set. We never approve a payment for you.

## 5. AI output is advice

Purser uses AI models (today Anthropic's Claude) to read documents, propose payments, write review notes and answer
questions. Their output is advice, labelled as AI-generated, and can be wrong. You check what you rely on. No model
makes a decision with legal or similarly significant effect on a person.

## 6. Acceptable use

You do not use Purser to break the law, to pay anyone a sanctions list names, to attack or overload the service, to
reach another business's data, or to upload data you have no right to process. On the public demo and in Ask Purser
you upload no real personal data and no real invoices.

## 7. Data protection

1. For your data in Purser Cloud you are the controller and we are your processor; our data processing agreement
   ([dpa.md](dpa.md)) applies once signed, and prevails on personal data.
2. For our own activities (the website, the demo, Ask Purser, pilot and privacy requests, security logs) we are the
   controller, as [/privacy](https://kit11.max-31b.workers.dev/privacy) says.

## 8. Availability and changes

1. We aim for the objectives in [ops/slo.md](../../ops/slo.md) but promise no level of service. We may change Purser;
   we tell you **[30 days]** before a change that reduces what you rely on, unless security requires it sooner.
2. We may change these terms; we tell you **[30 days]** before, and you may end the service before they apply.

## 9. No warranty

Purser is provided as is and as available. To the extent the law allows, we give no warranty that it is fit for a
particular purpose, error-free, uninterrupted or secure against every attack. *Lawyer: check against Art. 6:248 BW and
the general-terms rules.*

## 10. Liability

1. Our total liability for all claims in a year is limited to **[the fees you paid us in the twelve months before the
   claim, or EUR [amount] if higher]**.
2. We are not liable for indirect or consequential loss, lost profit or lost data, nor for the acts of payment providers
   or other services you connect.
3. These limits do not apply where the law does not allow them, including intent or deliberate recklessness of our
   management.

## 11. Ending the service

1. You may stop at any time: take your export, then offboard. We delete your data 30 days after your export, unless
   you instruct us to archive your books for the seven years Dutch bookkeeping law asks of you
   ([docs/privacy/retention.md](../../privacy/retention.md#offboarding-a-company)).
2. We may end or suspend your access if you break these terms materially or the law requires it; we tell you why, and,
   unless the law forbids it, give you time to take your export.

## 12. Law and courts

Dutch law applies; disputes go to the competent court in **[city]**, the Netherlands.

## See also

- [pilot-agreement.md](pilot-agreement.md): the shorter agreement for a pilot.
- [dpa.md](dpa.md): the data processing agreement.
