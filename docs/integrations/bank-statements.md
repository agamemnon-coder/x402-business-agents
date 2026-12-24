# Bank statement files: CAMT.053, MT940 and your bank's CSV

**Label: built, not tested live.** Purser reads a bank statement file that the company downloads from its own bank, and
ticks off the bill whose bank file ([bank-file.md](bank-file.md)) the bank booked. No bank is called and none of this has
been run on a real bank's file: every file in this repository is made up, with example account numbers and test money.

A statement never pays, approves, resends or changes a payment. The matching rules are the same for every format and are
in [camt053.md](camt053.md#how-a-line-is-matched). What the books do with a match is [below](#what-the-books-do).

## Which file to take

**CAMT.053 when your bank has it.** It names the reference, the account paid and money that came back in fixed places.
MT940 is second. A CSV says the least, and no standard fixes it: use it when the other two are not there.

| Bank | CAMT.053 | MT940 | CSV or text |
|---|---|---|---|
| ING | read | read; layout from the bank [1] | read, Dutch and English, with or without the balance; layout from open source, **not confirmed by the bank** [2] |
| Rabobank | read | read; layout from the bank [3]. Rabobank says it offers MT940 until 15 November 2026 [4] | read, Dutch and English; layout from open source, **not confirmed by the bank** [5] |
| ABN AMRO | read (unzip it first) | read; layout from open source, **not confirmed by the bank** | the TXT file is read; layout from open source, **not confirmed by the bank** [6] |
| Knab | read | read when it follows the layouts above; Knab's own was not found | read; layout from open source, **not confirmed by the bank** [2] |
| ASN Bank (also former SNS and RegioBank) | read (unzip it first) | the bank no longer offers it [8] | read; the fields and their order from the bank [7], the separator and the quotes from open source. The older layout of 19 columns is from open source, **not confirmed by the bank** |
| Triodos | read | read; layout from the bank [9] | **not read**: it does not say the currency. Use one of the other two |
| bunq | the bank's help names no CAMT.053 | read when it follows the layouts above; bunq's own was not found | **not read**: it does not say the currency. Use MT940 |
| Revolut Business | read | read when it follows the layouts above; Revolut's own was not found | **not read**: it names the account, not its IBAN, and its layout could not be checked |

"Read" means that Purser reads the format. It does not mean the bank tested or approved it. Any other bank's CAMT.053
or MT940 is read when it follows the same standard. Any other CSV is refused.

## How to download it

Only the steps the bank itself describes (read 24 December 2026):

| Bank | Steps |
|---|---|
| ABN AMRO [10] | 1. In Internet Bankieren: Zelf regelen, Bij- en afschrijvingen downloaden. 2. Choose the account and the days. 3. Choose CAMT.053, MT940 or TXT |
| ASN Bank [8] | 1. Open the account's overview and choose to download transactions. 2. Choose the days and CAMT.053. 3. Download, and open the zip file |
| Triodos [11] | 1. Zelf regelen, Downloads, Transacties exporteren. 2. Choose the account, the days and the format, then Export aanvragen. 3. Download |
| bunq [12] | 1. Profile, Accounting, Export Statement. 2. Choose the account and the days. 3. Choose MT940 |
| Revolut Business [13] | 1. Home, the three dots, Statements, Account statement. 2. Choose the account and the days. 3. Choose XML (CAMT.053) or TXT (MT940), then Generate |
| Knab [14] | The files are in the Persoonlijke Bankomgeving; the bank's public page gives no steps |
| ING, Rabobank | We could not open the bank's own page with the steps, so we give none |

Take **all transactions of whole days**, for one account, without a filter or a search.

## Adding it

- In Purser Cloud: on the bill, "Add your bank statement". An owner or the approver only.
- By the API: `POST /v1/engine/bank-statements` with the file as the body, as `application/xml`, `text/xml`,
  `text/plain` or `text/csv`, at most 4 MB. Any other type gets 415.
- On the command line: `npm run camt053 -- <statement file>` (exit codes: [camt053.md](camt053.md#use)).

The file's **content** says what it is, never its name or the type it was sent with.

## What is checked

A payment reads "booked" only when all of these are exact: the amount in cents, the currency, the company's own account,
the supplier's account, and Purser's own reference (the EndToEndId, or `PURSER <terms hash>` in the description). A line
that lacks one is flagged for a person, never booked. A direct debit is never read as a payment from Purser's file.

The whole file is refused, with a reason and nothing recorded, when:

| What | Code |
|---|---|
| it is of another account than the company's own | `not_our_account` |
| its layout is not one Purser knows, or could be two | `unknown_format`, `ambiguous` |
| its CSV leaves out the currency or the account (bunq, Triodos, Revolut Business) | `csv_not_read` |
| it is half a file: an MT940 without a closing balance or with a page missing, a CSV whose last line is cut off | `incomplete` |
| the balances do not follow from the lines (MT940 always; ING with balances, Rabobank, ABN AMRO and ASN for CSV) | `balance` |
| an amount, a day, a currency or the own account is not written as that bank writes it, a formula for one | `amount`, `date`, `currency`, `account` |
| a row has another number of cells, a statement or an ASN serial number is in it twice, or a field is unknown | `invalid` |
| it is an MT942 (movements during the day) | `mt942` |
| it holds a NUL, another control character, UTF-16, or two encodings | `encoding` |
| it is larger than 4 MB or has more than 5,000 lines | `too_large`, `too_many` |
| it is empty, or still a zip | `empty`, `zip` |

UTF-8 (with or without a byte order mark) and windows-1252 are read. Descriptions are text: they are kept, and nothing in
them is an instruction. In a structured description only the fields the bank puts before the payer's own text count, and
a field that is there twice counts as absent.

## Never twice

- The same file again records nothing.
- A line with the bank's own unique reference is known again in a later file. For CSV that is ASN's serial number.
- MT940 and the CSV files with balances have no such reference that we can rely on. There a line is known again by its
  day, the balance after it, its full content and its count within the day. This holds for whole days: a file's **first
  day** may start halfway, so its lines are not known again. One exception: an MT940 whose opening balance is of an earlier
  day, and whose lines give their booking day, holds its first day from the start. Its first day counts too, so a daily and
  a weekly file can overlap.
- Everything else is told apart by its place in the file. So an overlap can flag a payment as booked twice when it was
  not. The page then says it can be the same line read twice, and to look at the account: is the payment there once, an owner
  answers "The bank paid it" and the books hold it again. It is never the other way round for a file of whole, unfiltered days.
- Keep to one format per account. The same payment from CAMT.053 and then from a CSV is flagged as booked twice.

## What the books do

Purser's books follow the lines on record (`src/ap/pay.ts` syncPayments, `src/ledger/ownBank.ts`): in Purser Cloud right
after the import, and otherwise on the next sync, also when an import was cut off halfway.

| The bank's statement says | The books |
|---|---|
| booked, an exact match and nothing flagged | One entry on the bank's own day: accounts payable is debited (2100), the company's own bank account credited (1205). The bill counts as paid |
| the same payment again, in the same or another file | Nothing new. If a line is flagged, see the last row |
| the money came back later | A reversing entry of its own, on the day the bank says; the first entry stays. The bill is open again for a person. Its file stays closed and no second payment can be made |
| booked and came back in one file | Nothing: the bill was not paid. It stays open for a person, its file stays closed |
| pending, flagged, or a booked line that names no day | Nothing. The bill stays open and the page says so |
| money came in that names the payment, in a file that does not mark returns | The entry is reversed and the bill is open again, until an owner says what it was. The file stays closed whatever the answer |
| money came in from the supplier's account for exactly the amount, without Purser's reference | Nothing. The bill shows it as money in that may be this payment coming back; a person asks |
| booked on a day more than two days after the file was added | Nothing: no bank has booked that yet. The line is flagged |
| a line is flagged after the payment was booked | The entry is reversed until an owner answers. "The bank paid it" books it again; "it did not" leaves it open |

- What an owner records is not a statement: "the bank paid it" without an exact line on record books nothing.
- An entry in a month that is closed goes into the first open month, with its own day in the text, as every late entry.
- The entry is refused while the signed terms do not hash to what was signed.
- A bank file is in euros only, so no exchange rate is needed.
- Account 1205 holds only what Purser booked from bank files. It is **not the balance at your bank**, so the cash
  forecast and the payment schedule leave it out.
- T:0 and a connected accounting program are not told of these entries.

## Limits

- **Money that came back.** CAMT.053, ING's and Rabobank's MT940, and Rabobank's and ASN's CSV can mark a return. The
  other files show it as plain money in. Purser then goes by its own reference: with it, in its field or in the text, the
  bill stops counting as paid and a person looks. Without it, money from the supplier's account for exactly the amount is
  only shown beside the bill, which stays paid. Without it, and with another amount or account, or none, **Purser says
  nothing**: a bank that takes costs off, or that names no account, is missed. CAMT.053 says the most.
- A CSV cut exactly between two lines cannot be told from a shorter one. The payment then stays open until the next file.
- A file with two accounts is refused whole, also when one of them is the company's own.
- MT940 without a booking day is read by its value day.
- A bank can change its CSV without notice. Purser then refuses the file and says so.
- Tests: `test/bank-statement-files.test.ts`, `test/camt053.test.ts`, `test/cloud-bank-statements.test.ts`, `test/own-bank-books.test.ts`,
  `test/cloud-own-bank.test.ts`.

## Sources

Read 24 December 2026.

1. ING, MT940 & MT942 format description for InsideBusiness Payments (Feb 2025):
   <https://assets.ing.com/m/5f4411ca5643dd0d/original/MT940-MT942-Format-description-for-IBP.pdf>; Structured MT940 &
   MT942 (Aug 2023): <https://assets.ing.com/m/4dac40a51dd3ec00/original/ING-Format-Description-Structured-MT940-MT942-1.pdf>
2. Open source: ofxstatement-dutch 1.7.1 (<https://pypi.org/project/ofxstatement-dutch/>), YNABGoingDutch
   (<https://github.com/DanielHaitink/YNABGoingDutch>), csv2qif (<https://github.com/hansij66/csv2qif>)
3. Rabobank, Format description MT940 Structured (Aug 2019):
   <https://media.rabobank.com/m/1efbb3abc236afb/original/Format-description-MT940S-Structured.pdf>
4. Rabobank's format overview, seen in search results only (the page did not open for us)
5. Open source: beancount-rabobank 0.4.0 (<https://pypi.org/project/beancount-rabobank/>), bank2ynab
   (<https://github.com/bank2ynab/bank2ynab>). The bank's description of its credit card CSV has the same days and amounts:
   <https://media.rabobank.com/m/95c0e37928528a9/original/Formaatbeschrijving-CSV-Creditcard-pdf.pdf>
6. Open source: <https://github.com/denilsonsa/abn-amro-statement-parser>. ABN AMRO's own MT940 description did not open for us
7. ASN Bank, Uitleg transactieoverzicht in ASN Online Bankieren (30 September 2025):
   <https://www.asnbank.nl/web/file?uuid=e2460173-b844-47ef-bba8-fd37134b3f61&owner=6916ad14-918d-4ea8-80ac-f71f0ff1928e&contentid=852>
8. ASN Bank: <https://www.asnbank.nl/zakelijk/boekhoudpakket-koppelen/camt053.html>
9. Triodos, MT940 formaatbeschrijving: <https://www.triodos.nl/downloads/mt940-formaatbeschrijving?id=833b31cfd216>
10. ABN AMRO: <https://www.abnamro.nl/nl/zakelijk/producten/digitaal-bankieren/mkb/internetbankieren/mogelijkheden/bestanden-downloaden.html>
11. Triodos: <https://www.triodos.nl/veelgestelde-vragen/in-welke-bestandstypen-kan-ik-overzichten-downloaden?id=ecea2482a3bc>
12. bunq: <https://help.bunq.com/articles/how-do-i-export-a-bank-statement>
13. Revolut Business help, <https://help.revolut.com>, seen in search results only (the page did not open for us)
14. Knab: <https://www.knab.nl/zakelijk/boekhouden/bankkoppeling>

A live link instead of a file: [live-bank-links.md](live-bank-links.md). Purser has none.
