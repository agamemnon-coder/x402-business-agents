<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Accessibility statement

**Purser aims for WCAG 2.2 level AA on its public pages, Purser Cloud and the approval page. This says what was measured on 24 and 25 December 2026, what does not meet it yet or is not known, and how to tell us.**

[![Target: WCAG 2.2 AA](https://img.shields.io/badge/target-WCAG_2.2_AA-007f78?style=flat-square&labelColor=0b1c2c)](#the-target)&nbsp;[![Status: known gaps](https://img.shields.io/badge/status-known_gaps-46596a?style=flat-square&labelColor=0b1c2c)](#known-gaps)&nbsp;[![Audited by a third party: no](https://img.shields.io/badge/third--party_audit-none-46596a?style=flat-square&labelColor=0b1c2c)](#what-a-person-still-has-to-test)

[Target](#the-target) · [Measured](#what-was-measured) · [Help on the page](#help-on-the-page) · [Known gaps](#known-gaps) · [Still to test by a person](#what-a-person-still-has-to-test) · [Contact](#feedback-and-contact)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer | 2.1 | 25 December 2026 (2.0: 24 December, 1.0: 30 November 2026) | When a check below changes, and at least on 24 June 2027 |

## The target

The public site, the hands-on demo (`/try/full`), Purser Cloud and the approval page aim for **WCAG 2.2 level AA**. They
do not fully meet it: see the [known gaps](#known-gaps). This statement is the maintainer's own, from its own checks in
one browser. No third party and no person with a disability has tested the pages. Whether the European Accessibility Act
or EN 301 549 applies to Purser as a business is not assessed here (not legal advice).

## What was measured

In Chromium, on test data, on 24 December 2026; the last row on 25 December. The checks are in the repository and can be run again.

| What | How | Where |
|---|---|---|
| Signing one payment with the keyboard alone | From the page to "signed" and back, in English and Dutch, on the invoice page and the approval page. What a screen reader is given is read from Chromium's accessibility tree: the amount, the payee, the last four of the account that is signed, the whole number on file for that supplier when it is the same account, until when, and that it is test money are said before the button and with it. "Signed", "paid" and "not signed" are each said once | [everyone.check.ts](../test/browser/everyone.check.ts) |
| Purser Cloud: Welcome, Home, Invoices, an invoice, Suppliers, Security, Settings | At 320 px (a 1280 px window at 400%): no sideways scroll, the focus never wholly behind a bar, targets of 24 px or apart. With the text spacing of 1.4.12: no text cut off. Also forced colours, and a wrong key told at its field | the same |
| Home, For companies, Answers, the Dutch page, the pilot form | At 320 px, with and without that text spacing: no sideways scroll. The pilot form keeps the focus inside, names what is missing and ties it to the field | [everyone-site.check.ts](../test/browser/everyone-site.check.ts) |
| The payment signed on `/try/full` | The payee, the whole account number, the amount and "test money" are said with the button | the same |
| axe-core 4.14.1, WCAG 2.0 to 2.2 A and AA | 42 page views of the public site: 0 serious or critical, 0 moderate or minor. Automatic rules find only part of the problems | [the record](evidence/accessibility-axe-2026-12-24.json), [how it runs](evidence/accessibility-axe.md) |
| Home, `/try`, the demo, the pilot form, the questions in both languages; Purser Cloud's Home, Invoices, an invoice, Suppliers, Settings; the approval page. Light and dark | axe-core finds nothing at 1280 and 320 px. With Tab: every control reached in order, its focus seen at 3 to 1 and not behind a bar. Fields with an edge of 3 to 1. At 640 px (200%), 320 px (400%) and with the text alone at 200%: no sideways scroll, no text cut off (the crumbs in the portal's bar aside: the title says the same) | [wcag-aa.check.ts](../test/browser/wcag-aa.check.ts) |

## Help on the page

- **Easy reading**, in Settings and beside a payment to sign: larger text, more contrast, no movement, and the payment in
  short sentences. Remembered per person, in that browser.
- **Read it to me**, beside a payment to sign: the payment said aloud by a voice of the device itself. If the device has
  none, the page says so; the payment is not sent to a voice on the internet.
- **Print the checks** of an invoice: the checks alone, on paper.
- **No Face ID?** The passkey then asks for what the device offers: a fingerprint, its PIN, another phone or a security key.

## Known gaps

| Gap | WCAG 2.2 | Where |
|---|---|---|
| The signed terms hold only the last four of the account. The whole number shown and said beside them is the one on file for that supplier; when it is another account, or no whole number is on file, the page says so and gives only the last four. The button waits while it is read (8 seconds at most; then the page says it could not be read), and it is read again at the press: when it changed, that press signs nothing and the page says so. A batch does the same for each payment in it. When a payee's account on file is another one, that payment or batch has no button to sign it, and the page says what to do | none fails; it limits what a person can check | the invoice page, a batch on Invoices and the approval page |
| Some answers of the server are in English on a Dutch page. They are marked as English on the page, but not when a change is announced | 3.1.2 Language of Parts | Purser Cloud |
| The payment's terms end after a set time (the page says when). They can't be extended; a new request has to be made and signed | 2.2.1 Timing Adjustable: a limit that protects the payment, but not judged by an outsider | signing |
| Easy reading and Read it to me are not on the public site or on `/try/full` | none | the site |
| A few labels are 12 px, such as the tabs at the foot of a phone's screen. They grow with the browser's zoom | none fails; hard to read | Purser Cloud |
| The site is in English, with a page about Purser and the questions in Dutch | none | the site |
| On a phone the site's Home shows the demo above the text that stands before it in the page. In Chromium the keyboard follows what is seen; in a browser without `reading-flow` it follows the page | 2.4.3 Focus Order: each part still makes sense in that order | Home |
| Not walked: every other page of the site, the pages for accountants and administrators, PDF exports, Firefox and Safari | not known | |

What is not Purser's own (Airwallex's hosted pages, the film's player, the passkey window of the browser) is its maker's.

## What a person still has to test

A check reads what Chromium gives a screen reader. It can't tell whether that is pleasant, clear or enough. Still to do:

1. Sign one payment, start to end, with NVDA and Firefox or Chrome on Windows, VoiceOver on an iPhone and a Mac, and
   TalkBack on Android, by people who use them daily. Afterwards ask: what did you sign, for whom, and how much?
2. The passkey window itself with a screen reader, including without Face ID.
3. The amount and the account number in a Dutch and an English voice.
4. Voice control and switch control, a magnifier, and a phone in one hand.
5. Easy reading with people who are dyslexic, read slowly or are tired: is it easier?

## Feedback and contact

If something on a Purser page is hard or impossible to use, or you need it in another form, write to the privacy
contact published on [/privacy](https://kit11.max-31b.workers.dev/privacy) (the same address handles accessibility),
saying which page and what happened. Or open an issue in the repository. The maintainer answers within 10 working
days (a target, one person). There is no other complaints route yet.

## See also

- [accessibility.md](accessibility.md): how the pages are built for accessibility.
- [evidence/accessibility-axe.md](evidence/accessibility-axe.md): how the axe run works, and what it found first.
