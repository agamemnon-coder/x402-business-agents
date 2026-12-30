# UBL files for your bookkeeping package

A booked invoice or credit note as a UBL file with the supplier's own PDF inside, so that a bookkeeper can upload or mail it to
a package that has no link with Purser: no key, no account, no app to register. Code: `src/lib/ublCopy.ts`, `cloud/src/bookUbl.ts`.
Tests: `test/ubl-for-bookkeeping.test.ts`. **None of these files was imported in a real package here**: try one first.

## How

1. One: open the invoice in Purser, **Booked as**, **Download as UBL**.
2. All of a period, or everything new: Books, **Files for your bookkeeping**, choose *Moneybird, e-Boekhouden or another package,
   UBL*. You get a ZIP; unpack it first. Purser remembers what was in it, so the next one holds only what is new
   ([connections.md](../connections.md#accounting-exports-format-exports)). One downloaded on its own is not remembered.
3. Upload or mail the files.

| Package | What its own pages say (read on 30 December 2026) |
|---|---|
| Moneybird | A UBL invoice is uploaded (*Toevoegen*, *Uploaden*) or mailed to your administration, and its fields are filled in. It takes UBL 2.1 ([help page](https://helpcenter.moneybird.nl/nl/articles/207121-ubl-facturen-verwerken)). |
| e-Boekhouden.nl | Documents are uploaded or mailed to the digital archive; its guide for go2UBL has invoices sent on to it as UBL files ([guide](https://cdn.e-boekhouden.nl/handleiding/Handleiding_go2UBL.pdf)). Whether it reads a UBL you upload yourself the same way is not said there. |
| Exact Online | It reads a structured e-invoice from its XML and makes a booking proposal from it ([help page](https://support.exactonline.com/community/s/article/All-All-HNO-Concept-financial-entries-fin-ent-procentpropc?language=nl_NL)). For Exact there is also its own import file: use one of the two, never both. |

## What is in it

UBL 2.1 in the fields of Peppol BIS Billing 3.0, on which the Dutch NLCIUS builds: the supplier's name and VAT number, your
company's name, number, days, currency, each booked line with its net amount, VAT rate and your own ledger account
(`cbc:AccountingCost`), the VAT per rate and the totals. A credit note is a `CreditNote` with the number of the invoice it
credits, when it names one. Reverse-charged lines are category `AE`; a line without VAT is `E` with only that said, because Purser
does not know which exemption it is.

**Purser is not the supplier.** The file says so in its own note, in Dutch and English, and that it is no request for payment. It
holds no bank account and no payment instruction: those are in the supplier's PDF.

**What is left out rather than guessed:** the supplier's and your KvK number, electronic addresses and postal addresses. NLCIUS and
Peppol ask for those on an invoice that a supplier sends, so this file is for an upload or an e-mail, not for sending over the
Peppol network. A document without a day or a number, or with VAT of another country at a rate its amounts do not show, is not
made into a file; it is named. A PDF of more than 5 MB, or a document that came as a photo or as XML, is not inside; the ZIP's
read-me names those.

## When such a file comes back

It is marked as Purser's copy (`purser-copy:` before the invoice's id). Uploaded or mailed to Purser again, in your company or
another, it is blocked as a copy and never paid, and a credit note in it cannot be accepted (`src/ap/peppol.ts`); from a watched
mailbox or folder it is refused before its PDF is taken out (`src/workplace/ubl.ts`). The PDF on its own is the supplier's document, and
is stopped as the same document it already was.

## What a real import still has to show

Whether each package takes a file without a KvK number and an electronic address, shows the PDF, takes a credit note with its
minus, books each line on the account in `AccountingCost`, and matches the supplier by VAT number.
