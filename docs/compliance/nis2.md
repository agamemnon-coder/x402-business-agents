<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# NIS2 and the Cyberbeveiligingswet: scope

**Why Purser is outside the Dutch Cyberbeveiligingswet today, the size and type triggers that would bring it in, and what its customers who are in scope will still ask of it.**

[![Cbw: in force 15 Aug 2026](https://img.shields.io/badge/Cbw-in_force_15_Aug_2026-007f78?style=flat-square&labelColor=0b1c2c)](#the-law)&nbsp;[![Purser: out of scope, micro](https://img.shields.io/badge/Purser-out_of_scope%2C_micro-46596a?style=flat-square&labelColor=0b1c2c)](#why-purser-is-out-of-scope-today)&nbsp;[![Review by 2027-03-24](https://img.shields.io/badge/review_by-2027--03--24-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[The law](#the-law) · [Out of scope](#why-purser-is-out-of-scope-today) · [Triggers](#when-it-would-apply) · [Through customers](#what-reaches-purser-anyway) · [Sources](#sources)

</div>

## Document control

| Owner | Version | Written | Review by | Sources |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder) | 1.1 | 21 December 2026; Dutch articles checked against the official text on 24 December 2026 | 24 March 2027, and when a trigger below is near | Directive (EU) 2022/2555 (NIS2); Cyberbeveiligingswet, Stb. 2026, 187; inwerkingtredingsbesluit, Stb. 2026, 189 |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** Purser's own reading. The mapping of Purser's controls to NIS2 Art. 21(2)
> stays in [controls.md](controls.md#nis2-directive-eu-20222555-art-212-cybersecurity-risk-management-measures): it
> shows what an entity running Purser could point to, not that Purser is bound.

## The law

- **NIS2**, Directive (EU) 2022/2555, applies to entities of the types in its Annexes I and II that are medium-sized or
  larger (Art. 2(1)), and to some types regardless of size (Art. 2(2)).
- **The Netherlands** transposed it in the **Cyberbeveiligingswet** (Cbw), Wet van 8 juli 2026, Stb. 2026, 187, in force
  on **15 August 2026** (Stb. 2026, 189); it replaced the Wet beveiliging netwerk- en informatiesystemen
  ([NJB, Staatsblad: Cyberbeveiligingswet](https://www.njb.nl/wetgeving/staatsbladen/cyberbeveiligingswet/); the
  government's planning to that date: [Kamerstuk 36764, nr. C](https://zoek.officielebekendmakingen.nl/kst-36764-C.html)).
  The old law is repealed. The text of 15 August 2026 is the only version so far (read on 24 December 2026).
- **Who**: essential entities by law (Cbw Art. 8), important entities by law (Art. 12), and entities a minister
  designates (Arts. 9 and 10). Cloud computing and managed service providers fall under the Dutch law when their **main
  establishment** is in the Netherlands (Art. 4(3)): where the decisions on cyber risk are mainly taken (Art. 4(5)).

| What the Cbw asks of an entity in scope | Article |
|---|---|
| Measures that fit the risk, the supply chain included | 21, for suppliers 21(3)(d) |
| The board approves the measures; each member can show the knowledge and holds a certificate of a training, within two years | 24 |
| An early warning of a significant incident to the CSIRT and the authority: without delay, at the latest 24 hours after it knows | 25, 26 |
| The notification: without delay, at the latest 72 hours after it knows; **24 hours** for a trust service provider whose trust service is hit | 27 |
| The final report: at the latest one month **after that notification**; still going on then: a progress report, and the final one within a month of the end | 29 |
| Telling the recipients of its services, where the incident can harm them | 30 |
| Registering, and giving changes within two weeks | 43, 44 |

Where an EU act for one sector asks at least the same, that act applies instead (Cbw Art. 22 for the measures, Art. 31
for the reports).

## Why Purser is out of scope today

| Test | Purser | Result |
|---|---|---|
| Type in Annex I or II | Purser Cloud would be a **cloud computing service** (Annex I, digital infrastructure) and possibly a **managed service provider** (Annex I, ICT service management, B2B) once it serves companies | A type that counts, but only from medium size |
| Size (NIS2 Art. 2(1); Cbw Arts. 8 and 12; Commission Recommendation 2003/361/EC) | A pre-revenue eenmanszaak with one person: a micro-enterprise (fewer than 10 staff, turnover and balance sheet at most € 2 million). Medium starts at 50 staff, or when turnover **and** balance sheet are both above € 10 million | **Below the threshold** |
| Size-independent types (NIS2 Art. 2(2); Cbw Arts. 8(1) and 12(1)(c) to (e)) | Not a provider of public electronic communications, **not a trust service provider**, not a DNS service provider or TLD registry, not a sole provider of an essential service, not a public administration | **None applies** |
| Designation (Cbw Arts. 9 and 10) | No designation by a minister. The grounds: the only provider in the Netherlands of an essential service, large effects on public safety, a systemic risk, or special weight for a sector or region | — |

**Counsel: open:** the size-independent category of trust service providers. Purser's approval notaries, transparency
log and time-stamping ([docs/security/approval-notary.md](../security/approval-notary.md),
[docs/legal/eidas-qes.md](../legal/eidas-qes.md)) are internal controls of the payment path today. If Purser ever offered
time stamps, seals or signature validation to others as a service, check first whether that is a *trust service* under
eIDAS Art. 3(16), which would bring Purser into NIS2 whatever its size: under the Cbw a micro
trust service provider is an **important** entity (Art. 12(1)(e)) and a **qualified** one is **essential** (Art. 8(1)(a)).

## When it would apply

| Trigger | Then |
|---|---|
| 50 staff, or turnover and balance sheet both above € 10 million (with linked enterprises counted) | An important entity as a cloud computing or managed service provider (Cbw Art. 12(1)(a)); essential above medium size (Art. 8(1)(f)). Register and set up the measures and the reports of [the table above](#the-law) |
| Purser offers a trust service, DNS or a public electronic communications service | In scope regardless of size |
| A minister designates Purser (Cbw Arts. 9, 10) | In scope |

## What reaches Purser anyway

Banks and payment institutions follow DORA, which takes precedence over NIS2 for them; other customers that are
essential or important entities must manage their **supply chain** (NIS2 Art. 21(2)(d), Cbw Art. 21(3)(d)) and will put security clauses
in their contracts with Purser. Purser answers those with the same material it has for DORA customers:
[vendor-questionnaire.md](vendor-questionnaire.md), [templates/ict-contract-clauses.md](templates/ict-contract-clauses.md),
[incident-response.md](incident-response.md) and the control map above. The CRA's reporting duty for Purser's downloadable
products runs separately ([cra.md](cra.md)).

If data leaks at Purser, such a customer may have to warn within 24 hours of knowing, so it needs the facts from Purser
early: [breach-law.md](breach-law.md) and the breach desk.

## Sources

Read on 21 December 2026; the Dutch law again on 24 December 2026, in the official consolidated text (the government's
repository of wetten.overheid.nl) and the Staatsblad. **Not read:** the ministerial rules in the Staatscourant, and
Implementing Regulation (EU) 2024/2690, which sets the measures and the thresholds of a significant incident for cloud
providers, managed service providers and trust service providers. Read both before a trigger above is near.

- NIS2, Directive (EU) 2022/2555, Arts. 2, 3, 21, 23, Annexes I and II: https://eur-lex.europa.eu/eli/dir/2022/2555/oj/eng
- Commission Recommendation 2003/361/EC (definition of micro, small and medium-sized enterprises): https://eur-lex.europa.eu/eli/reco/2003/361/oj/eng
- Cyberbeveiligingswet, consolidated text in force since 15 August 2026: https://wetten.overheid.nl/BWBR0052872/2026-08-15/0
- Cyberbeveiligingswet, Stb. 2026, 187: https://zoek.officielebekendmakingen.nl/stb-2026-187.html · inwerkingtredingsbesluit, Stb. 2026, 189: https://zoek.officielebekendmakingen.nl/stb-2026-189.html
- Cyberbeveiligingsbesluit, in the same Staatsblad (Stb. 2026, 189)
- NJB, Staatsblad: Cyberbeveiligingswet (in force 15 August 2026): link above
- eIDAS, Regulation (EU) No 910/2014 as amended by Regulation (EU) 2024/1183, Art. 3(16): https://eur-lex.europa.eu/eli/reg/2014/910/oj/eng
