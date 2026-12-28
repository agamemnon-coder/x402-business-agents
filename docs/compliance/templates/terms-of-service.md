<div align="center">

<a href="../../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/brand/purser-mark-dark.svg"><img src="../../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Terms of service: a template

**Draft general terms for Purser Cloud, its pilot and its public demo, for business customers only, on test money: what Purser is and is not, who authorises payments, AI output as advice, your duties, a liability cap, force majeure, suspension, ending the service, and Dutch law.**

[![Template, not legal advice](../../assets/badges/template-not_legal_advice-46596a.svg)](#document-control)&nbsp;[![Reviewed by counsel: no](../../assets/badges/reviewed_by_counsel-no-46596a.svg)](#document-control)&nbsp;[![Published: only with the entity set](../../assets/badges/published-only_with_the_entity_set-46596a.svg)](#document-control)&nbsp;[![Nederlands](../../assets/badges/Nederlands-algemene_voorwaarden-007f78.svg)](algemene-voorwaarden.md)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by counsel | Published |
|---|---|---|---|---|---|
| The maintainer | 1.1 | 28 December 2026 | Before Purser Cloud is offered outside a written pilot | No | Only while the site's Worker has `PURSER_LEGAL_ENTITY` |

> [!IMPORTANT]
> **Template, not legal advice; not reviewed by counsel; nobody has accepted it.** Words in **[brackets]** are filled
> in by the site (Purser's own details, from `PURSER_LEGAL_ENTITY`); `{{placeholders}}` are the shared settings in
> [README.md](README.md#settings); *notes marked Counsel: open* are for the lawyer and are left out of the page. The
> site renders this text at `/terms` (and the Dutch text, [algemene-voorwaarden.md](algemene-voorwaarden.md), at
> `/nl/voorwaarden`) only while its Worker has `PURSER_LEGAL_ENTITY`
> ([worker/README.md](../../../worker/README.md#who-runs-purser-the-imprint-terms-and-dpa)); until then those addresses
> answer 404 and the pilot form asks for no acceptance. Setting it publishes these terms and makes the pilot form ask
> for their acceptance: have counsel review them first.

## 1. Who we are and what these terms cover

1. These terms are the general terms of **[Purser's legal name, trade name, legal form and KvK number]** ("Purser",
   "we", "us"). They apply to every offer, pilot request, pilot and agreement under which we give a business ("you")
   access to Purser: Purser Cloud, its console, API and MCP server, the runner software where agreed, and the public
   demo (together "the service").
2. You accept them when you tick the box that accepts them (for example on the pilot form) or sign an agreement that
   refers to them. We record the version and the SHA-256 of the text you accepted, with the time.
   *Counsel: open. Check that ticking an unticked box next to a link to the full text, before the request is sent, is enough to make the terms available under Art. 6:234 BW for a contract concluded electronically, and that the record of version, hash and time is enough to prove it.*
3. Your own general terms do not apply. *Counsel: open. Art. 6:225 lid 3 BW (battle of forms): an express rejection is needed; check the wording.*
4. Where a written agreement with you (such as a signed pilot agreement) differs from these terms, the written agreement
   prevails. Our data processing agreement prevails on personal data. These terms prevail over the acceptable use
   policy and the service level statement where they differ.

## 2. Business customers only

The service is for businesses and organisations acting in the course of their trade, business or profession, not for
consumers. By accepting these terms you confirm that you act for a business and may bind it.
*Counsel: open. Consumer law does not apply (B2B). Small businesses may still invoke the black and grey lists of Arts. 6:236 and 6:237 BW by reflexwerking through Art. 6:233 sub a BW; large businesses (Art. 6:235 BW) cannot invoke Arts. 6:233 and 6:234 BW at all. Check the liability, suspension and claim-period clauses against both lists.*

## 3. What Purser is, and is not

1. Purser is software: AI agents that read supplier invoices, check them and propose payments, a console, an API, an
   MCP server, and records you can verify.
2. **Purser is not a bank, a payment institution or an electronic money institution, and does not provide payment
   services.** Purser never holds, receives or transmits your money and is never in the flow of funds. A payment is
   executed by a payment provider with which you hold your own account, under that provider's own terms.
3. **The agents only propose.** A payment above the limits your CFO sets needs your own authorised approver's passkey
   signature over the exact terms of that payment; Purser's code refuses any payment whose terms differ by one cent
   from what was signed. Below those limits, payments run only within the limits your CFO signed.
4. Purser does not give legal, tax, accounting or financial advice.

## 4. Test money only

1. **Today the service runs on test money only**: the Airwallex sandbox, a simulated bank and a public testnet (Alta).
   **Nothing in the service moves real funds** until a new version of these terms and a separate written agreement say
   otherwise.
2. You do not connect a live bank or payment account, a live API key or a real card to the service.

## 5. Your account and your people

1. You decide who in your business has which role, you keep your people's passkeys, keys and devices safe, and you
   tell us at once at **security@purseragent.com** if you think an account, passkey or key is misused.
2. You are responsible for everything done under your account and with your passkeys and keys.

## 6. You authorise your payments

1. You set and change the limits, you decide who may approve, and you are responsible for every payment your
   approvers authorise and for every payment made within the limits you set.
2. We never approve a payment for you, and no model, agent, tool or API can.

## 7. AI output is advice

Purser uses AI models (today Anthropic's Claude) to read documents, propose payments, write review notes and answer
questions. Their output is advice, labelled as AI-generated, and can be wrong or incomplete. You check what you rely
on. No model takes a decision with legal or similarly significant effect on a person.

## 8. Your duties

You:

1. set limits that suit your business, and review them;
2. verify a supplier, and any change to a supplier's bank details, through a channel you trust before you approve a
   payment to it;
3. check what the agents read and propose before you approve it, and keep your own books and records as the law asks
   of you;
4. upload only data you have the right to process, and no special categories of personal data;
5. follow the [acceptable use policy](acceptable-use.md);
6. keep the contact details you gave us up to date, so we can reach you about security and changes.

## 9. The pilot

1. A pilot is free of charge unless agreed otherwise in writing. It runs **30 days** from the day your pilot starts in
   Purser Cloud, for up to **100 of your own invoices**.
2. Once the 100 invoices are used, no new invoice of your own is taken in; practice invoices and payments go on until
   the 30 days end. After the 30 days your company takes in no new invoice and files or sends no payment; it stays readable (invoices, payments, the books, the audit trail and the report). At your request we may
   extend the pilot; we decide whether to extend it. Your owners are told five days before the 30 days end and again
   at their end.
3. If the pilot is not extended, we close your company **14 days** after the 30 days end (later if the notice of the
   end has not yet reached one of your owners; and if you asked to go on or to talk and have no answer from us yet, later
   still, at most **60 days**; after our answer it stays open for at least **7 days** more, within those 60 days): sign-ins, passkeys, keys and message targets end then, and your data
   is deleted **30 days** after the closing. Take your export before the closing: once it is closed, nobody signs in to
   take it. Nothing is closed or deleted while a legal hold applies.
4. A pilot is an evaluation. Clause 15 (no warranty) and clause 16 (liability) apply to it in full.
5. We count how the pilot goes: which steps were taken in your company in Purser Cloud, how often, when and on how many
   days; how many practice invoices with a trap in them were stopped; what Claude cost us for your company; and your
   answer to one question (yes, maybe or no), which is kept with the notes you send us. We use this to improve Purser and
   to see whether the pilot works. The count holds no supplier, no amount of yours and no person's name, and sets no
   cookie. We show it to nobody outside Purser in a form that names your company; totals we may show, once they cover at
   least five companies and name none. It goes when your company's data goes. You can leave your company out of the count
   at any time, under **Your pilot**; that changes nothing else for you.

## 10. Fees

The pilot is free. Any fee after the pilot is agreed with you in writing before it applies; we never charge you
without such an agreement.

## 11. Data protection

1. For your data in Purser Cloud you are the controller and we are your processor: our
   [data processing agreement](dpa.md) applies and is part of these terms.
2. For our own activities (the website, the demo, Ask Purser, pilot and privacy requests, security logs) we are the
   controller, as our [privacy statement](https://purseragent.com/privacy) says.

## 12. Confidentiality

1. Each party keeps the other's confidential information (anything marked or reasonably understood as confidential,
   including your books and our non-public plans) confidential, uses it only for the service, and shares it only with
   people who need it and are bound to the same duty.
2. This does not cover information that is public without a breach of this clause, was already known, is developed
   independently, or must be disclosed by law (after telling the other party where allowed).
3. Purser's source code is published under the MIT licence and is not confidential.
4. These duties last for **{{confidentiality}}** after the agreement ends.

## 13. Intellectual property

1. We keep all rights in the service. The code in our public repository is licensed under its own licence (MIT); these
   terms do not limit what that licence allows.
2. You keep all rights in your data. You give us the right to process it only to provide the service to you, as the
   data processing agreement says.
3. You may give feedback; we may use it to improve the service without paying for it and without naming you.

## 14. Availability, support and changes to the service

1. We aim for the objectives in our [service level statement](service-levels.md), on a best-effort basis; we promise
   no level of service.
2. We may change the service. We tell you **{{change_notice}}** before a change that reduces what you rely on, unless
   security or the law requires it sooner.

## 15. No warranty

The service is provided as is and as available. To the extent the law allows, we give no warranty that it is fit for a
particular purpose, error-free, uninterrupted, secure against every attack, or that the AI output is correct.
*Counsel: open. Check against Art. 6:248 lid 2 BW and Art. 7:17 BW where it would apply.*

## 16. Liability

1. Our total liability for all claims together, under these terms and any agreement under them, whatever the cause, is
   limited to **{{liability_cap}}**. If you paid us nothing in that period, as during a free pilot or on the public
   demo, our liability is excluded to the extent the law allows. If that exclusion does not hold, our total liability is
   limited to EUR 1,000.
2. We are never liable for indirect or consequential loss, lost profit, lost savings, lost or corrupted data, damage to
   reputation, fines, or loss caused by:
   - a payment that your approver authorised, or that ran within limits you set;
   - a supplier or bank detail you did not verify;
   - AI output you relied on without checking it;
   - the acts or failures of a payment provider, testnet, AI provider, hosting provider or other service you connect.
3. These limits do not apply to loss caused by intent or deliberate recklessness (*opzet of bewuste roekeloosheid*) of
   Purser or its management, nor to any liability that mandatory law does not allow to be limited. They also protect
   Purser's owner, personally, and everyone who works for Purser, who may each rely on them.
4. A claim lapses if you have not told us of it in writing within **{{claim_period}}** after you knew or should have
   known of the loss.
5. Before we are in default, you give us written notice and a reasonable period to put the matter right, unless that is
   impossible.
*Counsel: open. Purser is an eenmanszaak: the owner is liable with private assets, so the cap matters; consider insurance (no policy is recorded) or a BV. Check a cap of zero for a free pilot against Art. 6:248 lid 2 BW, and the claim period against Art. 6:237 sub h BW (reflexwerking). The intent and deliberate-recklessness carve-out follows the case law on exoneration clauses.*

## 17. Indemnity

You hold us harmless against claims of third parties, including supervisory authorities, that arise from data you
uploaded without the right to do so, or from your use of the service against these terms or the law.
*Counsel: open. Check scope and reasonableness for a small business customer.*

## 18. Force majeure

1. Neither party is liable for a failure caused by circumstances beyond its reasonable control, including failures of
   hosting, network or AI providers, payment providers or testnets, attacks such as denial of service, power failures,
   government measures, war, pandemic and strikes (Art. 6:75 BW).
2. If force majeure lasts more than **{{force_majeure}}**, either party may end the agreement in writing, without
   owing compensation.

## 19. Suspension

1. We may suspend all or part of the service at once, without being liable for it, if we reasonably believe that your
   use breaches these terms or the acceptable use policy, puts the service, our other customers or third parties at
   risk, or is unlawful, or if the law or an authority requires it.
2. We tell you why, unless the law forbids it, and we lift the suspension once the cause is gone. While suspended, your
   data stays readable for export unless that is the risk.
*Counsel: open. Check against Art. 6:237 sub c BW (reflexwerking) and the duty to act proportionately.*

## 20. Term and ending the service

1. The agreement runs from your acceptance until it is ended. A pilot ends as clause 9 says, unless agreed otherwise.
2. You may end it at any time, by e-mail.
3. We may end it with **{{termination_notice}}** notice, by e-mail. We may end it at once if you materially breach these
   terms and do not put it right within 14 days of our notice, if you are declared bankrupt or granted a suspension of
   payments, or if the law requires it.

## 21. Your data at the end

1. Before you go, you take your export (JSON and CSV). We delete your data 30 days after you offboard, unless you
   instruct us to archive your books for the seven years Dutch bookkeeping law asks of you
   ([retention](https://purseragent.com/retention)). The data processing agreement, clause 9, sets out how.
2. If we end the service, we give you time to take your export, unless the law forbids it.

## 22. Changes to these terms

1. We may change these terms. We publish the new version, with its version number and SHA-256, and tell you by e-mail
   **{{change_notice}}** before it applies, unless the change is required by law sooner.
2. If you do not agree with a change, you may end the agreement before it applies. A change does not apply to a pilot
   that is already running unless you accept it.

## 23. Language

{{prevailing_language}}

## 24. Law and courts

1. Dutch law applies. The United Nations Convention on Contracts for the International Sale of Goods does not apply.
2. Disputes go to **{{forum}}**, unless mandatory law gives another court jurisdiction.
*Counsel: open. Art. 108 Rv: check the effect of a forum clause on cases for the kantonrechter (claims up to EUR 25,000).*

## 25. Other provisions

1. If a provision is void or voidable, the rest stays in force, and the parties replace it with a valid provision as
   close to it as possible.
2. You may not transfer your rights or duties without our written consent. We may transfer the agreement to a
   successor of our business, and tell you.
3. Notices are given by e-mail: to us at the address shown on our [legal page](https://purseragent.com/legal), to you at
   the address you gave us.

## See also

- [algemene-voorwaarden.md](algemene-voorwaarden.md): the Dutch text.
- [pilot-agreement.md](pilot-agreement.md): the pilot agreement.
- [dpa.md](dpa.md): the data processing agreement.
- [acceptable-use.md](acceptable-use.md) and [service-levels.md](service-levels.md).
- [README.md](README.md): every template, its page and the shared settings.

## Notes for counsel

- Arts. 6:231 ff. BW: these are general terms. Art. 6:233 sub b and Art. 6:234 BW: the user must give the other party a
  reasonable opportunity to take note of them before or at the conclusion of the contract; electronically, by making
  them available so that they can be stored and accessed later. The pilot form shows and links them and requires an
  unticked box to be ticked before it sends (src/business/pilotRequest.ts, worker/src/pilotDesk.ts). Purser Cloud has
  no public sign-up: a company is made by the platform owner after a written pilot agreement, which refers to these
  terms.
- Reflexwerking: a small business may rely on the black and grey lists (Arts. 6:236, 6:237 BW) through the open norm of
  Art. 6:233 sub a BW. The liability, suspension, claim-period and change clauses are the ones to check.
- Art. 6:227b BW (information before an electronic contract) may be set aside between businesses; check it is.
- Sole proprietorship: the owner is personally liable. No insurance is recorded in this repository.
- The regulatory position (not a payment service under PSD2 and the Wft) is documented separately, not here.
