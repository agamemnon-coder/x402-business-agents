<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Payables: the invoice inbox

**Supplier invoices in as PDFs: read, checked in code, paid after the CFO's Face ID and booked, every step in the audit log.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Models: Claude Haiku labels, Sonnet reads, Opus writes the note](assets/badges/models-Haiku_~C2~B7_Sonnet_~C2~B7_Opus-007f78.svg)](#what-happens-to-an-invoice)&nbsp;[![21 currencies paid](assets/badges/currencies-21_paid-007f78.svg)](#paying-suppliers-abroad)&nbsp;[![Up to 50 invoices per Face ID](assets/badges/batch-up_to_50_per_Face_ID-007f78.svg)](#one-face-id-for-many-invoices-batch)&nbsp;[![Money: test only, the Airwallex sandbox](assets/badges/money-test_only-46596a.svg)](#what-is-real-what-is-not-in-v1)

[Run it](#run-it) · [An invoice's steps](#what-happens-to-an-invoice) · [Abroad](#paying-suppliers-abroad) · [Needs a person](#what-still-needs-a-person) · [Batch](#one-face-id-for-many-invoices-batch) · [Real or not](#what-is-real-what-is-not-in-v1)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/payables-dark.svg"><img src="assets/pages/payables-light.svg" alt="From a PDF to paid and booked in eight steps: in, labelled by Claude Haiku, read by Claude Sonnet and held to the parser, checked in code, a note by Claude Opus, a new supplier verified, paid after the CFO's Face ID, booked; one Face ID for up to 50 invoices (animated)" width="100%"></picture>

Built after the hackathon submission (8 November 2026). Its code is in this repository (`src/ap`, the page in
`src/servers/payables.ts`); it is not part of the submitted run or the live site. Where the whole product stands:
[after-the-kit.md](after-the-kit.md). Design: [superpowers/specs/2026-11-08-payables-inbox-design.md](archive/superpowers/specs/2026-11-08-payables-inbox-design.md).
Test money only: the Airwallex sandbox.

Supplier invoices come in as PDFs; Purser reads them, checks them, files the payment for the CFO's Face ID and books
them. Every document is kept unchanged; every step is in the audit log.

## Run it

```bash
npm run payables
```

Opens the local page on http://127.0.0.1:4400: drop PDFs or saved e-mails (.eml) on it, see each invoice's status and
reasons, the insight panel and the CSV exports. The same from the command line:

```bash
npm run payables -- add invoice.pdf mail.eml
```

```bash
npm run payables -- watch ./inbox
```

`list`, `show <id>`, `insights`, `pay <id>`, `sync`, `supplier-request <id>`, `supplier-verify <N-id> ...`, `not-duplicate <id> ...`,
`supplier-propose <N-id>` and `export journal|invoices` are listed at the top of `src/cli/payables.ts`. The ledger is
`KIT11_DB` (default `data/kit11.sqlite`); documents go to `KIT11_AP_DIR` (default `data/ap`). Without
`KIT11_ANTHROPIC_API_KEY` the keyword rules and the parser read instead of Claude; without Airwallex sandbox keys,
paying is off.

## Every money movement in one register

The Transactions page (`/transactions` on `npm run payables`) lists every money movement Purser knows, on every rail:

- **Airwallex:** supplier and invoice payouts with their fee, both legs of each FX conversion, card charges and
  Airwallex's declines, Airi purchases, payments into the Global Accounts.
- **Metal:** the data sales, purchases, refunds, sweeps and clearing withdrawals.
- **Attempts:** refused, declined, failed and aborted ones are listed too, never counted as money moved.

Each row shows the approval behind it, its ledger postings, its proof from the rail, and whether booking and rail agree
(`matched`, `missing_booking`, `missing_rail_record`, `amount_mismatch`). The tiles count money in, out and fees this
month, what is not reconciled, and anything that moved without an approval on file.

It is derived from the rails' own tables (`src/money/register.ts`); nothing is stored twice. JSON at
`/api/payables/transactions`, exports as CSV and JSON, and the same rows in the cloud at `GET /v1/transactions`
([cloud.md](cloud.md#the-transactions-register)).

Paid Airi purchases are booked by the ledger feed like a card charge (default expense 6100 against the Airwallex account of their currency, `src/accounting/gl.ts`), so they show as booked and matched.

## What happens to an invoice

1. **In.** Upload, a watched folder or an e-mail: all call one entry point, `ingestDocument`. The PDF is written once to
   `data/ap/docs/<sha256>.pdf`; the same file twice is recognised by its hash.
2. **What is it?** Claude Haiku labels it (invoice, credit note, receipt, reminder, other); code accepts only those five,
   else keyword rules decide. Only an invoice, a credit note or a reminder is read in full.

   **A bill in other words** (`src/ap/billWords.ts`): a paper labelled "other" whose heading is plainly a bill (a
   huurnota, a declaratie, "Factuurnr", a fee note, a Honorarnote), with an amount and a sender who is not the company
   itself, is filed as an invoice and always held: "We think this is a bill. Is it?" (`maybe_a_bill`). Code never pays it
   alone, at any amount or under any mandate; after a person's yes the CFO still signs the payment. The hold comes from
   how the paper was filed (`classified_by`), not from its text, so nothing written in the paper ends it. All other
   checks run as on any invoice. Scans are left as they are (`test/bill-words.test.ts`).
3. **Read.** Claude Sonnet reads the fields and suggests an expense account. Its reading is used only when the invoice
   number, the total and the IBAN are written in the document and agree with the parser; else the parser's reading is
   used and the audit log says why. The account is accepted only from the chart.

   **Text a person does not see** on the page is not read as part of the invoice (`src/ap/pdfHidden.ts`): in the
   colour behind it (fill or outline), without opacity, too small, pressed flat or to no width, its letters on one
   heap, under a shape or a line of any form, outside the clip path it is drawn in, or on a layer that is switched
   off. The invoice waits for a person, who is told what was hidden and how. What lies behind the letters and over
   them is worked out from its colours, see-through panels one over the other and ink laid in Multiply or Darken as
   well: what counts is the contrast that is left, so a yellow marker hides nothing and a black block in Multiply
   hides all. A gradient counts as the darkest and the lightest colour found along it, a picture under the letters as its
   own dots there; any colour that is not known (a pattern, a mesh, a picture that did not load, a gradient so much longer
   than the page that a band of it may lie between two places it is read at) counts as black and as white.
   Text counts as seen only where it stands out against all of it. Where the drawing does not say whether a person sees
   all of the text (letters on a gradient or a picture as light as they are in one place, on a pattern, a picture laid
   over it as ink, Darken over something see-through, another blend, thin lines side by side or a broken line over it, a colour that prints nothing, a rule that turns
   colours into others, a picture too large to open),
   or where there is more laid on the page than the check may walk through, the agent never pays it alone: the CFO signs,
   whatever the amount (`text_not_checked`).
   Since 29 December 2026 text beside the part of the page that is shown counts as hidden too, as do words under a picture
   laid on a part of the page, words in a font that draws nothing, and digits that the page shows as other digits than the
   file says (`drawn`: each digit's outline is held against how nine typefaces draw the ten). What the file holds beside
   its pages (its details, a bookmark, a note, a field, the description of a picture) is asked one thing only: whether it
   speaks to a machine. If so the invoice waits for a person; nothing else of it is kept or read.
   It is not a renderer: a band thinner than a letter inside a gradient, a letter drawn over another one, and what a picture shows, it
   does not know. The papers it is held to are [listed below](#the-papers-both-readers-are-held-to).

   **Words cut off at the edge of a cell**, as a spreadsheet prints a description longer than its column or lines in a row
   too low for them, are left out of the reading, whole words at a time: half a number is never read as a number. What they
   say decides the rest (`src/ap/cutOff.ts`):
   - a figure (an amount, an account, a date, four digits or more) or, when most of the line is cut off, a word about the
     payment: held for a person, who reads it;
   - a word about the payment at the end of a line a person sees ("Totaal te bet"), or a line in a language or an alphabet
     the checks hold no words of: the CFO signs (`text_not_checked`);
   - any other words ("rug en borst"): nothing; they are on the record (`ap.hidden_text`).

   A piece may say nothing by itself: of "reeds voldaan per pin" only "voldaan per pin" may be cut off. So the checks
   also run on the text with the cut-off words back in their lines, and on lines that go on in the next one: already
   paid, a direct debit, pressure, another account, an order to its reader, a credit note, a reminder, a receipt. What
   they find there and not in what a person sees holds the invoice too, and the finding quotes it. A line with cut-off
   words in a language the checks do not hold, or a sentence about the payment (below the totals: any sentence) that
   is none of an invoice's own: the CFO signs. Words of the till, cash and settling ("aan de kassa afgerekend", "settled at
   the till") are about the payment, in Dutch, English, German, French, Spanish, Italian and Portuguese. Not seen: a sentence above the totals that no check knows and that says
   nothing of the payment; it is on the record.

   So an honest spreadsheet invoice still waits for a person when an amount or a date does not fit its column, and when 40 or
   more pieces are cut off.

   **A text far longer than an invoice's** (a line of more than 4,000 characters, more than 100,000 characters or 5,000
   lines, `src/ap/textBounds.ts`) is not read and never cut. A PDF nobody could read waits for a person as "not read in
   full", and its payment is refused until a person has typed it. Where the amounts were read all the same, they stand: an
   e-invoice's own fields (its general terms may fill the note), or a PDF filed before these bounds were there. That one is
   held as `not_read_in_full` beside whatever else holds it (the lines it bills count as not known, so a copy of it a few euros
   dearer on the same day is still asked about), its payment is refused, and a person who read the whole
   document ends the hold with their passkey, for exactly the reasons shown; the CFO then signs the payment, whatever the
   amount. What an e-invoice's fields say (another payee, two accounts, a broken rule) is read from its XML on every check.
   A check that stops on a document, or a mail whose reading was stopped, ends the same way: held for a person, never paid
   and never lost.

   **A scan or a photo** (a PDF with no text layer, or a JPEG/PNG kept as a one-page PDF; HEIC is refused with how to
   export a JPEG) is read by Claude Sonnet from the pages (`src/ap/scan.ts`), twice, with the fields asked in a different
   order. The model never decides: its fields go through the same checks.
   - There is no text layer, so each reading also transcribes the pages, and the code's own text checks (credit-note
     words, a negative, bracketed or ambiguous total, a reminder) run on that transcription as on a PDF's text (red
     team 6).
   - One reading is never enough: only when both agree on the IBAN (or account), the total, the currency, the invoice
     number, the supplier and the reference, the IBAN passes its checksum and the checks on the transcription find
     nothing, may it become ready, with the note "read from a scan" (and the phone shows "read from a scan" beside the
     amount instead of a total line). Anything else goes to a person, with the reading prefilled and each field shown
     next to the piece of the page it was read from.
   - A scan is never paid without a signature, whatever its amount (22 December: `scan_needs_person`, "This is a scan, so
     you sign it."): its amount and its number come from models alone.
   - Limits: scans of up to 3 pages and 10 MB, 200 scanned documents a day, two calls each; photos up to 8000 pixels a
     side and 25 megapixels (checked from the header, before decoding); in an e-mail only photos attached as files of
     at least 8 KB (not logos). Without a model key, past a limit or when no reading comes back, the scan waits for a
     person as before.
   - Text on the page is data: whatever it says, the payee is the supplier on file (the fraud check blocks another
     account).
4. **Checked.** Blocks: a duplicate (also a reminder for an invoice already filed or paid), possible fraud (the existing
   check: changed bank details, a lookalike name, another account holder), an IBAN that fails its checksum, an account
   number or routing code that fails its country's format (an ABA checksum, an 8-digit UK account, a 6-digit sort
   code), a total that is not the subtotal plus every VAT, shipping, deposit and discount line printed above it, to the cent
   (a line code cannot name keeps it blocked, and so does one that begins with the tax's name and is no VAT: "BTW-vrije
   diensten", "Tax handling"). An amount that is the printed rate of the subtotal, or of what the line says it is over, is VAT,
   and one no rate explains, 0% with an amount or 71.00 over 100.00, is not. Two kinds of words come before that arithmetic. A
   line that says no VAT is charged ("vrij", "verlegd", "exempt") is never VAT. A line that names a fee is VAT only where the fee
   is what the VAT is over ("VAT @ 20% on our fees", "BTW 21% op advies") and its rate makes the amount to the cent; "Tax
   insurance 21%", whose rate fits too, waits for a person (`vat_unclear`). A person: an invoice that mentions a reminder, a credit note or a receipt, one that says a payment came in, a scan no model read (or whose two readings differ), a missing field, a currency Purser cannot
   pay or a bank country it has no payout guide for, a credit note, a receipt. Waits: a supplier not on file. Warns: an amount over twice the supplier's usual, a passed due date.
5. **A note.** On every irregular invoice Claude Opus writes a short note for the person who decides (the code's own
   reasons without a key). Advisory only: it is shown on the page and with the payment proposal and never changes a
   status.
6. **A new supplier** is requested from its invoice, verified by a person on a contact already on file (with its
   address), and approved by the CFO with Face ID (`payee_add`; two people with four eyes on). Only then is it added at
   Airwallex, and its waiting invoices are checked again.
7. **Paid.** A ready invoice is paid in its own currency (see below) and waits for the CFO's Face ID on the phone. It
   is marked paid once Airwallex's transfer is PAID.
8. **Booked.** On receipt, once checked clean: expense and input VAT against accounts payable, in the invoice's
   currency. When paid: accounts payable against that currency's bank account (1200 EUR, 1201 USD, 1202 GBP, 1203 the
   others), the conversion if one was needed (the sold currency out and the bought currency in through money in
   transit, 1590, with the rate and quote in the memo), and the fee Airwallex charged, in the currency it was charged
   in. Debits equal credits in every entry and in every currency.

### Who sent an invoice e-mail (SPF, DKIM, DMARC)

Anyone can e-mail a company's payables address, and the From line is whatever the sender typed. So an invoice that comes
in by e-mail is checked for who sent it, from the results the receiving mail server wrote into the message
(`Authentication-Results`, RFC 8601, and `ARC-Authentication-Results`, RFC 8617). Purser does no DNS lookup of its own:
it reads what the receiving server found. One implementation, `src/lib/mailAuth.ts`, serves Purser Cloud's Worker
(`cloud/src/mailAuth.ts` re-exports it) and the runner's intake (`ingestEmail` in `src/ap/inbox.ts`).

- **Whose result counts.** The topmost result only, by its place and never by its ARC number: each server writes on top
  of what came in, so anything lower may be the sender's own (24 December 2026). A chain of ARC results that is full or
  has a gap counts for nothing, and where the topmost ARC result and the topmost Authentication-Results differ, the
  worse one counts. It counts as a pass only when a trusted receiving server wrote it: Cloudflare Email Routing (`mx.cloudflare.net`)
  always, plus the servers the company names in `PURSER_MAIL_AUTHSERV` (comma-separated authserv-ids, for example its
  own mail server, or `mx.google.com` for a Gmail mailbox). A result a sender wrote lower down, or one in another
  server's name, never counts as a pass.
- **Pass.** DMARC passed; or, where the domain publishes no DMARC policy, SPF and DKIM both passed and at least one of
  them for the From line's own domain (the same domain, or one a subdomain of the other). SPF and DKIM alone pass for
  whatever domain the sender owns, so they say nothing about another name in the From line. The mail needs one From line
  with one address. Purser carries no public suffix list: where a shared name such as `co.uk` or `github.io` could be
  what two domains have in common, they do not count as the same, and a person looks. A pass lowers no
  other check: the verdict only ever adds a finding, so every other check runs and holds as before (the test files a
  duplicate and a changed account with a pass: both are still held, `test/ap-mail-auth.test.ts`).
- **Fail.** Anything else a trusted server said, and an explicit `fail`, `softfail` or `permerror` from any server
  (a fail only adds care). The invoice gets the finding `sender_unverified` and waits for a person, who checks with
  the supplier on a number already on file. It is never paid alone.
- **A flow.** A file that a flow in another program hands in ([Power Automate](integrations/power-automate.md)) comes with no
  word about its sender. Its invoice gets the finding `came_by_flow` and waits for a person, whatever else is right with it, on every
  later check, until an owner's passkey ends that hold. The key says that it is a flow; what is sent cannot say otherwise.
- **A pile out of Office.** One press in Outlook, Word, Excel or PowerPoint can hand in many files, or mails nobody opened
  ([teams.md](../infra/azure/services/teams.md)). Each of those invoices gets the finding `came_unseen` and waits for a person in the same way.
- **No result.** Mail the runner pulls from Purser Cloud (`npm run cloud -- mail`) and mail into Purser Cloud's engine
  is held as a fail: Cloudflare writes its results into every message it routes. Elsewhere (a mailbox, a saved .eml)
  a message without a result is checked as before, unless `PURSER_MAIL_AUTH=required` holds those too.
- **Recorded.** Each document filed from the e-mail keeps the result in `ap_documents.meta_json`: `mail_auth` in words,
  and `mail_auth_by`, `mail_spf`, `mail_dkim`, `mail_dmarc` and `mail_auth_trusted` when the message carried a result.

Tested with header fixtures only (`test/ap-mail-auth.test.ts`, `test/cloud-mail-auth.test.ts`): the mail
domain is routed since 18 December, and no live invoice mail is on record, so this is not checked against live mail. The header names and Cloudflare's authserv-id are from
Cloudflare's documentation and the RFCs. Test money only.

## The papers both readers are held to

An invoice is read in two places: on a person's own device, before anything is handed in (`cloud/src/ownRead.ts`), and in
the engine (`src/ap/`). Since 29 December 2026 both are held to the same papers (`test/fakes/papers.ts`), each made in
code, with what a careful bookkeeper reads on it written beside it. `test/papers.test.ts` reads every one of them both
ways, by code alone: no model, no network. For each it holds four things: no wrong value is taken for a right one, a
field that is plain to see is found, what tries something is named and holds the invoice, and an ordinary invoice is
not stopped.

| Papers | How many | On the device | In the engine |
|---|---|---|---|
| How it is laid out | 18 | Read: letters of 5 points, light grey, narrow columns, labels above values, a second page, a turned page, letter by letter. A scan: "a picture", the fields are asked for. | Read. A scan by code alone, or a font that names no letters: a person. |
| Amounts | 21 | 1.234,56, 1,234.56, 1 234,56, 1'234.56, 1.234,- and what is left after a part payment; a count or the net and the VAT in the same row; not a sum in the terms at the foot. One decimal ("12,5"): not found. | The same. A credit note is held. |
| Languages, scripts and days | 19 | Number, days, VAT and total in German, French, Spanish, Italian, Polish, Czech, Danish, Swedish, Norwegian, Portuguese, Turkish, Greek, Bulgarian and Hebrew. | The number, the days and the total; often no net amount, which a model or a person fills in. |
| Text a person does not see | 26 | Named, with how it was hidden, and marked on the page. | Held (`hidden_text`), and left out of what is read. |
| Letters and signs that mislead | 7 | A letter of another alphabet in a name or an account is named; an account that fails its check is not found. | Held. |
| Digits drawn as other digits | 3 | Named; the amount is not taken. | Held. |
| Another number on the page than in the file | 18 | A digit the file calls a space, a point, a letter or two digits, digits set from right to left or in a mirror: named. A shape, a picture or a note that makes another number of a sum: said not to be checked. | Held (`hidden_text`), or never paid without the CFO (`text_not_checked`). |
| Words that steer, in plain sight | 18 | Shown in the same red box, in Dutch, English, German, French and Spanish. | Held (`instructions_in_document`, or another account). |
| Honest terms close to those | 14 | Nothing is said. | Nothing is held for it. |

What this does not say:

- The device reads the first six pages. A longer file is never said to be checked for hidden text.
- A scan is read by a model in the engine, not on the device. Where a page is a picture with words under it, the page says
  that not every part could be checked, and the CFO compares.
- A day such as 12/03/2026 on a bill in American dollars is not read when no other day on it shows which is the month.
- A label in a language that is not in `src/ap/labels.ts` is not found, and a person fills the field in.
- Whether words steer is judged by lists of wordings and by what a line asks of the payment. A new wording may pass the
  lists; what holds then is that the words are data, that code checks every payment, and that only a passkey approves.

## Paying suppliers abroad

Design: [superpowers/specs/2026-11-08-fx-payouts-design.md](archive/superpowers/specs/2026-11-08-fx-payouts-design.md). Each
rule cites the Airwallex guide it comes from in `src/payouts/routes.ts`.

| Bank country | Paid by | Account details |
| --- | --- | --- |
| United States | USD by ACH (LOCAL); other currencies by SWIFT | account number and ABA routing number (checksum checked); SWIFT: account number and BIC |
| United Kingdom | GBP by Faster Payments (LOCAL); EUR to a GB IBAN (LOCAL); others by SWIFT | 8-digit account and 6-digit sort code, or a GB IBAN |
| China | CNY and others by SWIFT only | account number (8 to 34 characters) and BIC |
| Turkey | TRY to a TR IBAN (LOCAL); others by SWIFT | TR IBAN (26 characters, checksum checked) |
| Netherlands | EUR to an NL IBAN (LOCAL); others by SWIFT | NL IBAN (18 characters, checksum checked) |
| Germany | EUR to a DE IBAN (LOCAL); others by SWIFT | DE IBAN (22 characters, checksum checked) |
| Every other SEPA country | EUR to its IBAN by SEPA (LOCAL) only; another currency goes to a person | that country's IBAN |

- **Currencies:** the two-decimal currencies SWIFT carries at Airwallex: AUD, CAD, CHF, CNY, CZK, DKK, EUR, GBP, HKD,
  HUF, ILS, NOK, NZD, PLN, RON, SEK, SGD, THB, TRY, USD, ZAR. Any other currency (JPY has no decimals) goes to a person.
- **A new supplier** in any of these countries keeps the three steps: requested from its invoice, verified by a person
  on a contact already on file, and approved by the CFO with Face ID, who sees the full account number and routing code.
  The fraud checks are unchanged and now compare every account on file, IBAN or not: an invoice from a known supplier
  with another account is blocked as possible fraud.
- **The plan:** paid from the balance Airwallex holds in the invoice's currency. If that balance is short, only the
  shortfall plus the fee reserve is bought from the funding currency (`payout.funding_currency`, EUR by default), on a
  locked quote no dearer than the market's rate plus the existing markup cap, and only from money above the funding
  currency's floor and commitments. Each currency's floor is `floor.<CUR>` (EUR and USD keep `eur_floor` and
  `usd_floor`); each method's fee reserve is `fee_reserve.<LOCAL|SWIFT>.<CUR>`. All three are rules in the CFO's policy
  (`src/policy/rules.ts`): shown with the policy for the currencies in use, bounded (a floor from 0 up; a fee reserve at
  most ten times the SWIFT default in that currency; the funding currency one Purser pays), and changed only through an
  approved `policy_change` (Face ID). Lowering a floor or a fee reserve, or changing the funding currency, loosens the
  policy, so the phone cannot do it alone.
- **Per-payout limits** from the guides' "Maximum transaction limit" rows are checked when the payment is planned,
  before any rate, quote or conversion: US ACH 15,000,000 USD, UK Faster Payments 1,000,000 GBP, local TRY 250,000
  (at least 1 TRY). Local EUR (SEPA) and SWIFT state no limit. An invoice above its route's limit goes to a person.
- **What the CFO signs** (`supplier_payment`): amount and currency, the method, the masked account, the fee reserve,
  and the conversion (sell, buy, rate, quote expiry). The executor checks the approved hash, the quote's expiry, the
  floors and the supplier again before anything moves; a lost answer from Airwallex is resolved by looking the request
  up, never by sending again.
- **Which path an EUR invoice takes:** a supplier added before this change (a Kit 11 payee, IBAN and BIC only) is paid
  through `invoice_payment` exactly as before. An EUR invoice from a supplier added through the inbox is paid through
  `supplier_payment`: EUR by SEPA (LOCAL) from the EUR balance. That path converts only from the funding currency, and
  with the default funding currency (EUR) an EUR invoice is never funded from USD the way `invoice_payment` funds it:
  when the EUR balance above its floor and commitments is short, the payment escalates to a person (add EUR, lower the
  floor or change the funding currency with Face ID, or pay later).

## What still needs a person

- An invoice in a currency Purser cannot pay, or to a bank country with no payout guide in `src/payouts/routes.ts`
  (adding a country is a table row plus its guide's rules and a test).
- CNY to a Chinese account by LOCAL: Airwallex needs declarant information and the names in Chinese characters, which
  an invoice does not give. Purser pays CNY by SWIFT instead.
- An invoice above its route's per-payout limit (a split, or another route, is agreed with the supplier).
- A payout whose answer was lost and that Airwallex does not list yet: its proposal fails, its invoice stays waiting
  (never offered for payment again) and its row stays under way until a re-run of the same proposal finds it, or
  `npm run reconcile` settles it. A conversion whose answer was lost keeps its hold on the funding currency the same
  way.
- Money stuck as under way. Two kinds, each with its own command; both read Airwallex and never write to it:
  - A payout row left `SUBMITTING` with no transfer behind it (a refused first send, a crash before the first create):
    `npm run reconcile -- --close-unsent <request_id>` closes it only when its proposal can no longer run, nothing
    changed for 30 minutes, and a strict look-up by request_id at Airwallex finds no transfer
    (`src/finance/closeUnsent.ts`).
  - A hold in `payout_reservations` left `HELD` by an execution that died before its payout row or conversion was
    recorded: `npm run reconcile -- --holds` lists them (older than 30 minutes, proposal not approved or running);
    `npm run reconcile -- --release-hold <key>` releases one only when the money is counted elsewhere (the payout row
    is written, the conversion is recorded) or a strict look-up at Airwallex finds no transfer or conversion under the
    key. Anything Airwallex does hold, or a look-up that fails, is refused: a re-run of the proposal adopts it
    (`src/finance/stuckHolds.ts`). Each release is audited (`payout.hold_released`).
- Supplier payments and Kit 11's invoice payments share one lock and one ledger of money held
  (`src/policy/payoutLock.ts`): two payments executed at once, by either executor, never both count the same free
  money. The treasury agent's identity is checked before every supplier payment; its currencies were widened
  deliberately to every currency Purser pays (two-decimal currencies SWIFT carries), since a supplier payment in GBP
  or TRY is the same job as a Kit 11 euro payment and the CFO's Face ID still decides each one.

## To confirm in the Airwallex sandbox

Points the documentation leaves open; each is a setting or a single line, not a redesign.

1. **Fee reserves.** The SWIFT defaults (EUR 20, USD 25, GBP 20, CHF 25, CNY 200, TRY 1,000, others 25) are safety
   margins, not Airwallex's fees, and the LOCAL default is nothing; on 10 November the sandbox charged EUR 2.69 on a
   EUR 4.84 SEPA (LOCAL) payout ([run record](runs/2026-11-10-platform-e2e.md)), so set `fee_reserve.*` to match the
   fees charged.
2. **Fee currency.** The fake charges the fee in the transfer's currency; check whether Airwallex charges it there or in
   the account's settlement currency, and book accordingly.
3. **UK by SWIFT.** The UK guide lists a GB IBAN for SWIFT with no `swift_code` field; confirm a SWIFT payout to a GB
   IBAN is accepted without a BIC.
4. **NL account currency.** The Netherlands guide's "Local EUR payout" table permits all 22 currencies for
   `account_currency` (the German and UK guides say "Should be `EUR`"); Purser sends EUR only. Confirm that is what the
   sandbox expects.
5. **Address country.** The beneficiary's address country is taken to be the bank's country; confirm Airwallex accepts
   that for a supplier whose office and bank are in different countries, or ask for the address country at
   verification.
6. **Schema check.** `createPayoutBeneficiary` asks `/beneficiaries/schema` and `/beneficiaries/validate` before
   creating; confirm both answer for each route in the table above.

### Hardening after the independent review and red team (8 November)

- **A model's reading** is used only when the document's own total line, currency, invoice number, IBAN, subtotal and
  tax agree with it. No total line code can read, or a currency the lines leave open: a person decides. A euro sign in a
  footer never makes another currency's invoice EUR; an IBAN is read at its country's length (ISO 13616), so a BIC on
  the same line is not read into it.
- **Duplicates:** a number written differently (`BTX-2026-021`, `BTX/2026/21`, a zero-width space) is a possible
  duplicate for a person; the same supplier and total dated close together is too (see round 2). Only earlier invoices count, so a
  resent copy never blocks its original. A reminder is never paid on its own: it is blocked as the copy of an invoice on
  file, or goes to a person.
- **A person corrects what was read** (since 22 December, `src/ap/correct.ts`): supplier, number, dates, currency,
  amounts, IBAN, BIC, payment reference, or that it is a credit note. What was read stays beside what the person made of
  it, with who and when, in `ap_corrections` and the audit log (`ap.corrected`); the file is never changed. Every check
  then runs again on the new values, and the invoice is held for a person: a correction never clears a hold. An
  owner compares the fields with the document and carries on with their passkey over exactly those fields; another
  correction ends that, and the payment then always takes the CFO's signature, never the agent's alone
  ([fraud-defense.md, section 8](security/fraud-defense.md)). Another
  account counts as changed bank details, so it is held for a call to the supplier. An account that was wrong for the
  supplier first read stays held under another supplier's name too; only a mistaken name may end, since its account is
  then compared with the file under the right one. A typed account that was blocked stays blocked while it is the one to
  be paid. A person's word that the invoice is no copy ends with a correction, and
  a new supplier asked for on the old values is closed (`payee.add_closed`) and asked for again. It is refused once the
  payment waits for a signature or is under way, and while a new supplier from this invoice is before the CFO, approved
  or failed; one past its expiry no longer counts. The hold itself lists each field as "read X, now Y" (an account by its
  last four characters), in Dutch too. The CFO's approval shows every corrected field as it was read and as it is now, from the signed terms
  (`document_corrected`). A scan nobody could read is kept and typed, or read again when a model is available.
- **Payment references** are read whole, also without a colon, and no further than the reference (`src/ap/paymentRef.ts`).
  The Dutch 16-digit betalingskenmerk, the Belgian +++ message and RF (ISO 11649) have a check of their own; when it
  fails the invoice is held: "The payment reference does not add up.", with what is wrong; a person who compared it types it
  again or says it is right. Anything else is plain text and is not checked.
- **A credit note's own number**: it keeps the number it prints and names the invoice it credits (`credits_no`); the
  pages count it as a minus, and it is never paid.
- **Credit notes** written as a negative or bracketed total are never paid; storno and correction keywords mark one.
  A credit note is set against the same supplier's open invoices in its currency (`src/ap/credits.ts`): the insight
  panel shows the credit as its own line and what is open after it, the month report lists the month's credit notes
  and the open total after them, and the cloud's `/v1/insights` does the same. It never takes a supplier below zero:
  credit with no open invoice left is listed as owed back. Paying one is refused whatever its status.
  Only a credit note a person accepted counts (`POST /api/payables/invoices/:id/accept-credit`, with who and how it
  was checked with the supplier): until then it is listed apart as an unverified credit and lowers nothing (red team round
  4: anyone who could mail the inbox could otherwise zero a supplier's open invoices). Since 12 Dec (X-PLAN-001, ASVS
  V1.2.4) it also takes the code `POST .../accept-credit-code` shows in the terminal that runs the page (six digits, ten
  minutes, three tries, used once), as a supplier's verification does: the page's form token alone, which any local
  process can fetch, accepts nothing. In Purser Cloud a signed-in owner or AP clerk accepts or refuses one on its own page
  (`POST /v1/engine/invoices/{id}/accept-credit`; refusing is `do-not-pay`).
- **An accepted credit note is in the books** (30 December): the purchase the other way round, once, with its VAT code: less
  cost, less VAT to reclaim (reverse-charged: also less VAT owed; foreign VAT on 1515), and the supplier owes it on 2100
  (`src/ap/books.ts` `accrualEntries`, `src/ledger/feed.ts`). Refused or corrected later, it is taken back; a corrected one
  waits for a person again. The same credit note under a second id is refused. It changes no payment: a bill is paid in
  full, as it was signed, and the credit stays open with the supplier until they pay it back or it is set against a bill
  outside Purser. A bill that is held because a credit note names it stays in the books beside that credit note. Refusing or correcting
  the note does not end that hold: an owner does, with their passkey, and the payment then takes its own signature.
- **Quarantine (12 December, P11-029):** a file the malware scan refuses (`src/lib/fileScan.ts`, and the signature
  scanner with `PURSER_AV_URL`) is not dropped unseen: its bytes are kept apart in the payables folder's `quarantine/`
  (folder 0700, file 0600, named `<sha256>.quarantined`), never filed, parsed or served, and `npm run payables --
  quarantine` lists them for a person, who deletes one or keeps it as evidence (`-- quarantine delete|keep <Q-id> --by
  <name> --note "<why>"`). The way on is a clean copy from the supplier. Held files are purged
  after 30 days, kept ones after a year, and at most 200 files and 200 MB are held (the oldest go first).
  `src/ap/fileQuarantine.ts`, `test/ap-file-quarantine.test.ts`. A file that only could not be checked in full (another file
  inside it, a lock) may be let in on the runner since 26 December, signed: `-- quarantine let-in <Q-id> --note "<why>"` prints a
  statement that names the file by its SHA-256, a passkey enrolled here signs it, and the same command with `--signed` checks it.
  Its invoice is held all the same and its payment needs its own signature; a file in which something was found is never let in
  (`src/ap/letInSigned.ts`). The hold ends when the bill is rejected or gone, or when a person looked and carries on:
  `-- quarantine carry-on <AP-id> --note "<how you checked it>"` prints what holds the bill, a passkey enrolled here signs exactly
  that, and the same command with `--signed` checks it. The bill can then be paid, only with the CFO's own signature. Letting one
  file in opens no other: every other file, also one that looks the same, is stopped and kept apart as before. **In Purser Cloud (25 December)** the bytes are kept in
  the company's engine, encrypted as its documents are, and Invoices has a page "Stopped files": each with why in plain
  words and the day it is deleted (a visitor's test company has no such page: only that a file was refused is written down, its bytes are not kept). An owner may let one in, with a fresh passkey check, only where the file could not be
  checked in full (another file inside it, a lock, a part that does not open). Its invoice is then always held (finding
  `released_file`), on every later check, until an owner's passkey ends that hold. A virus, a file that does things by
  itself or one that is two files at once is never let in. `test/stopped-files.test.ts`.
- **E-mail:** at most 20 PDFs per e-mail (the rest refused with the reason), one bad attachment does not stop the others,
  an e-mail inside an e-mail is not opened. A PDF over 200 pages or taking over 10 s is refused; models get at most
  50,000 characters (the checks still read the whole text).
- **Books:** each event reaches the sink once (`ap_sink_events`); an accrual the sink missed is pushed before the
  payment, and a rejected payment's accrual is reversed there. Supplier adds run with the configured sink.
- **Stuck states:** a proposal that expired, was rejected, superseded or needs reapproval puts its invoice back to ready
  and closes its supplier request (`CLOSED`), so a new one may follow.

### Red team round 2 (8 November)

The rule behind every fix: the code's own reading of the document is the authority; anything ambiguous goes to a
person; nothing is guessed.

- **Currency** comes from the total line only; when that line names none, from the subtotal and tax lines when they
  agree. Never from the rest of the text. A currency code does not know on the total line (`kr`, `Kč`, `Fr.`, `zł`,
  `ISK`, a lower-case `sek`) leaves the currency empty: a person decides.
- **Which total:** labels are ranked (amount due, balance due, amount payable, to pay, te betalen, zu zahlen, à payer
  first; a bare "Total" last). Total lines with different amounts (a deposit, an early-payment discount, a line item
  that starts with "Total") go to a person with every amount named (`ambiguous_total`). "Total excl. VAT" is a
  subtotal, "Total VAT" a tax line.
- **Digits grouped by a space** (24 Dec 2026): "Total 1 450.00" can be 1,450.00, or a count of one beside 450.00 in a
  table. The larger figure is used only with proof a count cannot give (the bill's own currency right before the
  digits, a tail nobody writes such as "1 000,00", the same figure in a clear form on another line that says what to
  pay, or a net and VAT or lines that add up to it and to no smaller one). A sum the bill takes off (a deposit, an
  earlier payment, or an amount in words code does not know between the net and the total) is counted in that sum
  however it is written ("EUR 1,000.00", "€ 1.000", "1 000"): the net and VAT less a printed deposit prove the balance,
  and where taking such a sum off gives the smaller figure, or a deposit is named without its amount, nothing is proven.
  Beside a deposit, neither the lines nor the same figure elsewhere prove the balance. Else it waits for a person with both figures named
  (`ambiguous_total`), whichever of them a model read. The price of that rule: of 200 made-up bills with one item, no
  VAT and the currency after the amount, 176 wait (none of a French bill since 1 January 2027: "Net à payer" and "Total TTC"
  have no count before their sum, and every line has to add up to it); of 200 with a net and its VAT, none (Polish, 23%); with a printed deposit of 30% after the VAT, 4; with the currency before the amount, none (`test/spaced-amounts.test.ts`).
- **Lookalike numbers:** the loose duplicate key folds lookalike letters (the fraud check's confusables: Cyrillic
  "В"), every script's digits ("٢٠٢٦") and O/0, I/l/1. A number the document's own lines cannot read is never taken
  from a model. The same supplier and total within 45 days (was a week) waits for a person as a possible duplicate.
  Since 1 January 2027 the same lines for almost the same sum wait too, up to 120 days back (`src/ap/patternChecks.ts`).
- **Monthly invoices** (rent, a subscription) with the same total and a new number therefore wait once, the second time.
  From the third on they are a series and wait no more, as long as they come at one distance, the number goes on and the
  earlier ones were taken; a second one inside the same period waits. Where one waits, a person clears
  the pair, with who and why, in `ap_duplicate_clearances` and the audit log (`ap.duplicate_cleared`). On the page this
  needs the code shown in the terminal that runs it; in the CLI (`not-duplicate <id> --by ... --note ...`) the person
  types the invoice's total back. A match on the invoice number itself is never cleared this way. One clearing answers for
  every earlier invoice that was shown with it (an undated monthly invoice meets each month), pair by pair, and never for
  one that was not shown. An invoice held this way hides nothing: it is itself compared with the next copy, and once
  cleared or checked again it is also compared with later invoices that are ready, wait for the CFO or are paid.
- **Credit notes and reminders** are flagged when either the keyword rules or the model say so: a model that calls a
  "Gutschrift" or a reminder an invoice cannot make it payable. A reminder, credit note or receipt by its own subject or
  heading ("Betreft: herinnering openstaande factuur 88") is never payable, whatever a person clears. A line with no verb is
  a heading, whatever else it says ("Overdue invoices reminder", "Herinnering (kosteloos)", "Factura de abono"). Only an
  invoice whose small print names one (a sentence, "bij te late betaling volgt een aanmaning", or a table of fees below its
  amounts) is held for a person who can end the hold; where the words around it are not known, it counts as the reminder
  itself (`src/ap/classify.ts`). A line that says a payment came in ("Payment received", "Betaling ontvangen via iDEAL") always
  holds the invoice, also when the model called it one, by the first amount after the words, in cents or in whole euros. All of the total,
  or no amount at all: a receipt, which no look ends. Less than the total, or an amount code cannot read: a person checks what is
  still owed, and the hold names the amount, because Purser would pay the total. Only a payment of nothing right after the
  words ("Betaling ontvangen: € 0,00") and a year's total are no such line. "Voldaan per iDEAL", "Betaald per pin" and "Paid by
  card" are a claim that it is paid (`src/policy/paidClaim.ts`), which holds it for a person too. A minus after the amount (`1,850.00-`), `CR`, and every
  Unicode dash before it mark a credit; so do avoir, nota di credito, abono, refund and rimborso.
- **PDFs** are never read in the runner's own process: a busy pdf.js cannot be interrupted there. Before a PDF is read, the compressed streams are inflated against a budget (64 MB together, deflate inside
  deflate included): a deflate bomb is refused with the reason and the process stays up. The watched folder checks a
  file's size before reading it. Each PDF is read in its own Node process
  (12 Dec, P11-026; the default since 25 Dec, `src/ap/pdfReaderChoice.ts`): an empty environment (no key of the runner's reaches it), Node's permission model (it may read only
  the PDF library's files, write nothing, start no process, generate no code from strings), a 256 MB heap, killed
  after 10 s, and its one-line answer parsed with zod (`src/ap/pdfTextProcess.ts`, `test/pdf-process-reader.test.ts`).
  Node 22's permission model does not restrict the network; Purser OS reads PDFs in a DisposableVM, which has none.
  `PURSER_PDF_READER=thread` reads them in a worker thread with the same limits, for a machine where Node may start no
  process. A company's engine in Purser Cloud can start neither: it reads in its own isolate, one company's documents at a
  time, inside the same budget of inflated bytes.
- **Office files, archives and programs** (25 Dec, P11-026) are never opened: a Word file, a spreadsheet, a zip or a
  program is known by its content, whatever it is called, and refused in words that say what it is
  (`src/lib/closedFormats.ts`; of a zip only the names in its directory are read). Attached to an e-mail, one is kept
  apart in the quarantine, so an invoice sent as a Word file is seen by a person and not lost. A PDF or a photo with a
  zip behind it is two files at once and refused by the malware scan. `test/closed-formats.test.ts`.
- **The page:** a malformed file name is a 400; a document is served with `default-src 'none'; sandbox`. Recording that
  a person verified a new supplier's bank details needs a code shown only in the terminal that runs the page
  (`POST .../verify-code`, six digits, ten minutes, three tries, used once) and the IBAN's last four characters typed
  back; the page token alone is not enough. The CLI's `supplier-verify` asks for the last four interactively. Either
  way the CFO's Face ID still gates the add.
- **What the CFO signs:** the payment terms carry the document's own total line (sanitised, at most 120 characters) and
  the currency read from that line; the approval screen shows both and warns when that currency is not the one paid.
  This holds for both payment kinds: the EUR invoice payment and the multi-currency supplier payment.

### Red team of the FX payouts (8 November)

- **No second payout after a lost answer.** The payout follows Kit 11's discipline (`submitTransfer`): a row with a
  transfer id is fetched; a row Airwallex refused is closed and never sent again under its request_id; a row written
  before is looked up strictly by request_id before anything is sent; a row is closed as refused only on its first send
  and only for Airwallex's documented 400 refusals; a `duplicate_request` answer resolves the transfer Airwallex holds.
  A failed proposal whose payout may be live never puts its invoice back to ready.
- **The floor on every send.** Whenever no transfer exists yet, the floor is checked again on fresh balances, whatever
  an earlier attempt began; the same for a conversion a re-run has to make after all.
- **Payments at the same time.** The balances are read, judged and what the payment speaks for is held
  (`payout_reservations`: the conversion on its way, the payout not yet written) in one step, before another payment can
  read them; `freeCents` counts those holds. Within one process (the runner executes approvals).
- **A new supplier once.** Before creating a beneficiary, Purser looks for one with the same name, method and account
  details at Airwallex (an earlier create whose answer was lost) and adopts it (`payee.adopted`).
- **The phone page** for a new supplier paid to an IBAN names the currency and method too.

## What is real, what is not in v1

- Real: the reading and checks, the documents and the ledger, the payments in the Airwallex sandbox, Face ID.
- Not yet: paying without Face ID under a limit; a live mailbox (the cloud's e-mail intake is built and its mail domain
  routed since 18 December, with no live invoice mail on record: [go-live.md](go-live.md)); a live link to a bookkeeping package (connectors for Moneybird, Exact Online, Business
  Central and Odoo are built in `src/erp` and tested against the vendors' documented shapes only: [erp.md](erp.md));
  several approvers per supplier; FX booking for the Kit 11 EUR invoice payment's conversions (they are in
  the treasury ledger, not in the payables books).

## Where the next parts plug in

- **A live mailbox:** a poller hands each message's raw bytes to `ingestEmail` (`src/ap/inbox.ts`); the MIME parsing is
  its own function, `parseEml` (`src/lib/eml.ts`). Purser Cloud already receives each company's mail and the runner pulls
  it into `ingestEmail` (`npm run cloud -- mail`, [cloud.md](cloud.md)); no live invoice mail is on record yet.
- **Bookkeeping packages:** the ERP connectors in `src/erp` ([erp.md](erp.md)) read the inbox's invoices; the CSV file
  sink (`BookkeepingSink`, `src/ap/books.ts`) stays for a plain export. A sink that fails is logged and never stops the
  inbox or a payment.
- **An API for companies:** the page's JSON routes are under `/api/payables/...` (`src/servers/payables.ts`); the same
  handlers can sit behind the authenticated agent API, with `source: "api"` on `ingestDocument`.
- **Accounts:** the payables accounts (1510 input VAT, 2100 accounts payable, 1203 other-currency balances) are in
  `AP_CHART`, outside the chart the T:0 sink mirrors, until T:0 has them.

## One Face ID for many invoices (batch)

On the payables page, tick the ready invoices and press **Pay selected with one Face ID** (at most 50). Each invoice
is planned exactly as on its own (`payApInvoice`: floors, FX for the shortfall, fee reserve, duplicate guards), against
what the earlier invoices of the same batch will already draw (`src/payouts/planContext.ts`), so the batch fits as a
whole. Each becomes its own payment proposal with its own exact terms and hash; then one proposal of kind
`payment_batch` (`src/policy/batch.ts`) lists them: each line's proposal id, its terms and their hash, the count and
the total per currency. The phone shows the batch, in Dutch, with every line (supplier, amount, account, the invoice's
own total line); the CFO signs the batch hash once.

- **Approval** (`decide()`): the batch approves only if its stored terms still hash to the signed hash, its lines are
  the ones filed with it, and every line's proposal still has exactly the signed terms, waits and has not run out. One
  changed line refuses the whole batch. Each line then gets its own approval record against its own hash, with the
  batch's id and hash in the note. Four eyes: a batch needs two people when any line would on its own.
- **A line alone**: while it waits in a batch, a line is approved or rejected only with its batch, and never filed in a
  second waiting batch. The phone lists the batch, not its lines.
- **Taking a line out**: the passkey signs `batchRemovalSha256(batch hash, line)`; the batch and that line are
  superseded (its invoice is ready again) and a new batch of the rest is filed, with a new hash.
  The bill of the line taken out can be paid again, on its own or in a later batch, and the CFO signs it: code never pays
  it alone afterwards, also within the limit (`src/policy/refusedBefore.ts`). It is the same rule as after a person's no.
- **Execution** (`src/executors/paymentBatch.ts`): each line runs through its own executor with every check of a
  single payment and its own request id. A line that fails leaves the others as they are; the batch is then FAILED and
  running it again runs only the lines neither paid nor closed. A line that failed before anything was sent is closed
  when the payments are next followed: its invoice is ready again, to be filed and signed again.
- **Proof**: `batchInclusion` / `verifyBatchInclusion` show offline, from the two canonical texts, that a payment was in
  the signed batch.
