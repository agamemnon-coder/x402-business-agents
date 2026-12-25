<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Outreach rules: e-mail, LinkedIn and calls

**The rules behind the owner's hand-sent outreach (Telecommunicatiewet Art. 11.7, the GDPR, misleading advertising and LinkedIn's own terms), and a short do and don't list to keep beside the outbox.**

[![B2B e-mail: Art. 11.7 Tw](https://img.shields.io/badge/B2B_e--mail-Art._11.7_Tw-007f78?style=flat-square&labelColor=0b1c2c)](#e-mail)&nbsp;[![Eenmanszaak: treat as a person](https://img.shields.io/badge/eenmanszaak-treat_as_a_person-46596a?style=flat-square&labelColor=0b1c2c)](#e-mail)&nbsp;[![Sent: by hand](https://img.shields.io/badge/sent-by_hand-007f78?style=flat-square&labelColor=0b1c2c)](#the-list)&nbsp;[![Review by 2027-03-21](https://img.shields.io/badge/review_by-2027--03--21-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)

[The list](#the-list) · [E-mail](#e-mail) · [LinkedIn](#linkedin) · [Calls](#calls) · [Personal data](#personal-data-in-outreach) · [Claims](#what-the-message-may-claim) · [Sources](#sources)

</div>

## Document control

| Owner | Version | Written | Review by | Sources |
|---|---|---|---|---|
| The maintainer (@agamemnon-coder) | 1.1 | 21 December 2026, changed 24 December 2026 | 21 March 2027, and before any automated or bulk sending | Telecommunicatiewet Art. 11.7; ACM, *Spam voorkomen in uw reclame* (modified 3 November 2026); GDPR Arts. 6, 14, 21; BW Arts. 6:194 to 6:196 |

> [!IMPORTANT]
> **Test money / sandbox; not legal advice.** Purser's own reading for one person sending messages by hand to
> businesses. Bulk or automated sending, buying lists or messaging consumers changes the answer: ask counsel first.

Since 21 December 2026 the owner's Growth desk holds these rules as code ([docs/growth/growth-desk.md](../growth/growth-desk.md),
[`src/growth/rules.ts`](../../src/growth/rules.ts)): it drafts, refuses what breaks one and names it, and never sends.

## The list

**Do**

1. Send a first sales e-mail **only with consent, also to a B.V.**: they invited contact, or their own page asks for
   offers. Then keep the page and **the words** with which it asks. A plain info@ address, or a KvK listing, without such
   words is no consent: do not e-mail them. Write about something that fits their business.
2. Treat an **eenmanszaak, vof or maatschap** and any **personal** address (jan@company.nl) as a natural person: send
   only where they invited contact, or start on LinkedIn with a connection request instead (see the exception below and
   Counsel: open).
3. Say **who you are** in every message: Purser, your name, KvK 99470160, and a way to reply to stop (Art. 11.7(7)).
4. Give an **easy opt-out** ("reply *stop* and I will not write again") and honour it the same day; keep a
   do-not-contact list, and check it before every send.
5. Keep a short **record** per contact: where you found the address, the date, what you sent, any opt-out. The ACM
   expects proof of consent up to five years after sending where consent is the basis.
6. Mention, at the first message, where you found their details (GDPR Art. 14) and link the privacy page.
7. Keep every claim to what a committed record shows: "test money only", "sandbox", "pilot"; never "live", "licensed",
   "bank-grade", an audit Purser has not had, or a figure that no record backs ([what the message may claim](#what-the-message-may-claim)).

**Don't**

1. Don't buy or scrape lists of e-mail addresses, and don't guess addresses (firstname@company) for cold e-mail.
2. Don't automate LinkedIn (no bots, scrapers, browser extensions that send for you): LinkedIn's terms forbid it, and
   bulk sending changes the legal answer above.
3. Don't hide the sender, use an alias, or send from a domain that is not Purser's.
4. Don't follow up after a "no" or silence more than once or twice; never after an opt-out.
5. Don't send newsletters or "updates" to people who never asked for them; the existing-customer exception is only for
   customers who bought from Purser.
6. Don't call consumers or eenmanszaken without their consent (see [Calls](#calls)).
7. Don't say Purser holds a licence, moves real money, is used by a company that has not agreed to be named, or is
   endorsed by a partner.

## E-mail

Article 11.7 of the Telecommunicatiewet (Tw), in the version of 15 August 2026, and as the ACM explains it. Paragraph 3
is the sentence about companies, word for word:

> In afwijking van het eerste en tweede lid, is geen voorafgaande toestemming vereist voor het overbrengen van
> ongevraagde communicatie voor commerciële, ideële of charitatieve doeleinden aan een rechtspersoon of een natuurlijke
> persoon die handelt in de uitoefening van zijn beroep of bedrijf, indien: a. de verzender gebruik maakt van
> elektronische contactgegevens die door de desbetreffende eindgebruiker voor het ontvangen van ongevraagde
> communicatie voor commerciële, ideële of charitatieve doeleinden zijn bestemd en bekendgemaakt en deze worden gebruikt
> in overeenstemming met de door de eindgebruiker aan de contactgegevens verbonden doeleinden […]

- **The rule:** unsolicited commercial e-mail needs the recipient's **prior consent** (Art. 11.7(1)).
- **The exception for businesses:** where the recipient is a legal person, or a natural person acting in the exercise
  of a profession or business, no prior consent is needed if the sender uses **electronic contact details the recipient
  intended and published for that purpose**, and uses them for the purpose the recipient attached to them
  (Art. 11.7(3)(a)). Since 24 December 2026 Purser reads this narrowly: only a page that **asks for offers** in so many
  words shows that the address is meant for them, and the desk refuses a first e-mail without that page and those words.
  A general contact address says nothing about offers. **Counsel: open:** whether that reading is right or stricter than
  the law asks; the ACM's page says only to send to those who gave consent beforehand, and names no exception for
  businesses.
- **Existing customers** may receive e-mail about the sender's own similar products if they were offered an opt-out
  when their address was collected and in every message (Art. 11.7(4)).
- **Every message** must show the sender's real identity and a valid address or number for stopping the messages
  (Art. 11.7(7)), and must not hide that it is advertising.
- **Who is responsible:** the person who presses send, the one who orders it and whoever supplies the addresses (ACM).

**Counsel: open:** whether a personal work address of an employee at a BV, or the address of an eenmanszaak, published
on its website as the business contact, falls within the Art. 11.7(3)(a) exception; the cautious reading above treats
personal addresses as needing consent.

## LinkedIn

- **Connection requests and messages** sent one by one by a person, to someone whose role makes the message relevant,
  are the ordinary use of the platform. Whether a LinkedIn message is an "electronic message" under Art. 11.7 is not
  settled: **Counsel: open.** Apply the same rules as for e-mail (identity, relevance, one follow-up, honour a "no").
- **LinkedIn's User Agreement** forbids bots and other automated methods to send messages or to scrape profiles. A breach
  risks the account, which is the owner's main channel.
- Profile data copied into a spreadsheet is personal data: the GDPR applies ([below](#personal-data-in-outreach)).

## Calls

- Since **1 July 2021** businesses may call **consumers** for sales only with prior consent or when they are (or recently
  were) customers ([ACM](https://www.acm.nl/nl/publicaties/acm-toezicht-gericht-op-beeindiging-ongewenste-telefoontjes)),
  and the government says the **Bel-me-niet Register** has been abolished because consent is now required
  ([Rijksoverheid](https://www.rijksoverheid.nl/documenten/vraag-en-antwoord/bescherming-van-consumenten/ongewenste-telefoontjes-van-bedrijven-en-goede-doelen)).
- An **eenmanszaak, vof or maatschap** is on the same side as a consumer: the ACM says that consumers and other natural
  persons, "zoals eenmanszaak, vof en maatschap", may be called only with their consent (or, for charities, lotteries and
  publishers, an earlier customer), and that the caller needs proof of it per person
  ([ACM](https://www.acm.nl/nl/verkoop-aan-consumenten/reclame-en-verleiden/verkoop-telemarketing), read 24 December
  2026). The desk refuses such a call until you write down when and how they agreed.
- Calling a **business line** of a legal person is, on Purser's reading, not subject to that rule; the person called may
  object, and the objection must be honoured. **Counsel: open:** the exact rules for calling business subscribers.
- Automated calls without a person on the line always need consent (Art. 11.7(1)).

## Personal data in outreach

- **Lawful basis:** legitimate interest (GDPR Art. 6(1)(f)) for contacting a named person in their professional role
  about a relevant product, after a short balancing test ([legitimate-interest.md](legitimate-interest.md) is the
  template).
- **Tell them** at the first message where their details came from and where the privacy notice is (GDPR Art. 14(3)(b)).
- **Objection to direct marketing is absolute** (GDPR Art. 21(2) and (3)): after "stop", no further message, and keep
  only what is needed to remember not to write.
- **Keep the outreach sheet small:** name, role, company, source, date, status. Not in the repository: no prospect's
  personal data belongs in Git.

### How long

The desks delete by these days themselves ([src/company/keep.ts](../../src/company/keep.ts) is where the code reads
them; a test compares that file with this table).

| Who | Kept | Counted from |
|---|---|---|
| A company or a person Purser never wrote to | 90 days | the last thing done with it |
| One Purser wrote to or spoke with | 365 days | the last message, answer or call |
| One who asked for a pilot | 365 days | the request |
| One whose pilot or contract runs | as long as it runs, then 365 days | its end |
| One who said stop | nothing but a sealed fingerprint of the address and the company's domain | |

## What the message may claim

Misleading advertising toward businesses is unlawful under BW Arts. 6:194 to 6:196 (and comparative advertising has its
own conditions, Art. 6:194a). For Purser the safe rule is the repository's own: **never claim a figure that no committed
record shows**, and say "test money only" wherever a payment is mentioned ([CLAUDE.md](../../CLAUDE.md#what-purser-is)).
The claims the compliance pages never make (an audit, a licence, meeting a standard) are never made in outreach either.

## Sources

Read on 21 December 2026; the ACM's two pages on e-mail and calls, and the text of Art. 11.7, again on 24 December 2026.
The reading of 24 December corrected the paragraph numbers above. The page of the Autoriteit Persoonsgegevens on direct
marketing could not be read that day.

- Telecommunicatiewet, Art. 11.7: https://wetten.overheid.nl/BWBR0009950, read as the government's own open data of the
  version of 15 August 2026: https://repository.officiele-overheidspublicaties.nl/bwb/BWBR0009950/2026-08-15_0/xml/BWBR0009950_2026-08-15_0.xml
- ACM, Spam voorkomen in uw reclame (modified 3 November 2026): https://www.acm.nl/nl/verkoop-aan-consumenten/reclame-en-verleiden/spam-voorkomen-uw-reclame
- ACM, Verkoop via telemarketing: https://www.acm.nl/nl/verkoop-aan-consumenten/reclame-en-verleiden/verkoop-telemarketing
- ACM, telemarketing to consumers from 1 July 2021: link above · Rijksoverheid, ongewenste telefoontjes (Bel-me-niet Register): link above
- GDPR, Regulation (EU) 2016/679, Arts. 6(1)(f), 14, 21: https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng
- Burgerlijk Wetboek Boek 6, Arts. 6:194 to 6:196: https://wetten.overheid.nl/BWBR0005289
- LinkedIn User Agreement, section on prohibited automation: https://www.linkedin.com/legal/user-agreement
