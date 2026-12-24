# What the law asks when data leaks

Written by `npm run breach:pages` from `src/breach/law.ts`; do not edit by hand. Not legal advice: each rule was read at
its source on the day beside it, and the last lists say what is not settled.

Purser has two roles, with two clocks and two receivers. For a customer's data it is the **processor**: it tells the
customer, and the customer decides about the supervisor. For its own data (site, pilot requests, its log) it is the
**controller**: it reports to the Autoriteit Persoonsgegevens (AP) itself.

| Rule | Whose duty | What it says | Read |
| --- | --- | --- | --- |
| [GDPR Art. 33(2)](https://eur-lex.europa.eu/eli/reg/2016/679/oj) | Purser | A processor tells the controller without undue delay after becoming aware. The text gives no number of hours, and Purser does not weigh the risk first: that is the customer's to do. | 2026-12-24 |
| [GDPR Art. 33(1)](https://eur-lex.europa.eu/eli/reg/2016/679/oj) | Purser | A controller tells the supervisor without undue delay and, where feasible, within 72 hours of becoming aware, unless a risk to people is unlikely. Later needs the reason with it. | 2026-12-24 |
| [GDPR Art. 34](https://eur-lex.europa.eu/eli/reg/2016/679/oj) | Purser | At a high risk to people, they are told without undue delay, in plain language. Not needed when the data cannot be read by the taker, for example through encryption. | 2026-12-24 |
| [GDPR Art. 33(5)](https://eur-lex.europa.eu/eli/reg/2016/679/oj) | Purser | Every breach is written down, reported or not: the facts, the effects and what was done. | 2026-12-24 |
| [EDPB Guidelines 9/2022 v2.0, par. 31 and 34](https://www.edpb.europa.eu/system/files/2023-04/edpb_guidelines_202209_personal_data_breach_notification_v2.0_en.pdf) | Purser | Aware means reasonably certain that a security incident compromised personal data. A short look first is allowed, and it starts at once. | 2026-12-24 |
| [EDPB Guidelines 9/2022 v2.0, par. 43 to 48](https://www.edpb.europa.eu/system/files/2023-04/edpb_guidelines_202209_personal_data_breach_notification_v2.0_en.pdf) | Purser | The EDPB advises a processor to tell promptly and to send the rest in phases. In principle the customer counts as aware once Purser tells it. | 2026-12-24 |
| [AP: zo meldt u een datalek](https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-een-datalek) | Purser | Only through the online form. A weekend, a holiday, illness or being busy is no reason to be late: send a preliminary notice in time and complete it later. Save it at once; it cannot be opened again. | 2026-12-24 |
| [AP: zo meldt u als verwerker een datalek](https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-als-verwerker-een-datalek) | Purser | Purser may file for a customer only when that customer authorised it in writing, one notice per customer. The customer stays responsible. | 2026-12-24 |
| [AP: datalekregister](https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/datalekregister) | Purser | All breaches go in, with the facts, the consequences and the measures. The AP advises writing down why one was not reported. | 2026-12-24 |
| [NIS2 Art. 23; Cyberbeveiligingswet Arts. 26 to 29](https://wetten.overheid.nl/BWBR0052872) | The customer | A customer that is an essential or important entity gives an early warning within 24 hours, a notice within 72 hours and a final report within a month of that notice. It can ask Purser for facts through its contract. | 2026-12-24 |
| [DORA Arts. 19 and 30; Delegated Regulation (EU) 2025/301 Art. 5](https://eur-lex.europa.eu/eli/reg_del/2025/301/oj) | The customer | A financial entity reports a major incident within 4 hours of classifying it, and at most 24 hours after becoming aware. Its contract must make Purser help at no cost, or at a cost agreed before. | 2026-12-24 |

## A lawyer must still confirm

- From which moment Purser, as processor, counts as aware, and whether a first alarm from a supplier already does.
- Which number of hours, if any, a data processing agreement should name.
- Whether a leaked supplier name with an account number is a high risk to people, for sole traders above all.
- A leak that touches customers' data and Purser's own at once: one case with two duties, as built here.
- Whether Purser itself falls under the Cyberbeveiligingswet.
- Whether, and in what words, a customer should authorise Purser to file with the AP for it.
- The Digital Omnibus (COM(2025) 837) would change the 72 hours. It was not law on 24 December 2026, as far as secondary sources say; the Council's own page could not be opened.
- That the fields below still match the AP's form: its published question list is version 1.0 of September 2022.

## The owner's choice

None of these is told to a customer as a promise.

- A number of hours for telling a customer. The draft agreement says 48; no signed agreement does. Until one does, Purser says only what the law says: without undue delay.
- Who acts when the owner cannot: there is no deputy today.
- Whether Purser offers to file with the AP for customers.
