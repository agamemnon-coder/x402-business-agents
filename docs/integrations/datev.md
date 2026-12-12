# DATEV: a month's supplier payments as a Buchungsstapel

**Label: format export, built, not tested live.** `npm run datev -- 2026-11 [out.csv]` writes the booked supplier
payments of one month from the ledger's journal (`src/ledger/datev.ts`) as a DATEV Buchungsstapel, for a German tax
adviser to import into DATEV Rechnungswesen. There is **no live connection to DATEV** (no DATEVconnect, no upload): the
file is handed over. The file has not been imported into DATEV software here.

## What is in the file

- The **EXTF header**: format 700, category 21 (Buchungsstapel), version 13; the adviser's number and the client's
  number (`datev.consultant_number`, `datev.client_number`, CFO settings; the command warns when they are not set);
  the fiscal year from 1 January; four-digit accounts; the month as the batch's dates; booking type 1; fixed
  (Festschreibung 1) only when the month is closed in the ledger, otherwise not fixed (Festschreibung 0) with a warning
  that the batch can still change; EUR.
- The **column line**: the first 14 of the format's columns (Umsatz, Soll/Haben-Kennzeichen, WKZ Umsatz, Kurs,
  Basis-Umsatz, WKZ Basis-Umsatz, Konto, Gegenkonto, BU-Schlüssel, Belegdatum, Belegfeld 1, Belegfeld 2, Skonto,
  Buchungstext).
- **One posting per amount** of every entry posted in the month that moves money between a bank account (12xx) and the
  payables (2100): a supplier payment, the bank fee booked in the same entry, a reversal of one. Konto is the ledger's
  account, Gegenkonto the bank account; S when the account is debited, H when credited; the amount with a decimal comma;
  Belegdatum the posting day (TTMM); Belegfeld 1 the invoice number; Buchungstext the entry's description.
- Windows-1252 text with CRLF line ends, as DATEV reads it (a character outside it becomes `?`).

Not in it: accruals (no money moved), receipts, other months. An entry it cannot express (another currency than EUR,
more than one bank line) is listed by the command as not exported, with why, never guessed.

## Limits

- Purser's own chart of accounts (four digits), not SKR03 or SKR04: mapping the accounts is the adviser's (a mapping
  setting is planned, not built). VAT keys (BU-Schlüssel) are left empty: the payments carry no VAT of their own.
- EUR postings only; the batch is fixed (Festschreibung) only for a month closed in the ledger.
- **The period lock** (`src/ledger/periodLock.ts`): a month holding an entry written into it after it closed (the
  ledger itself never posts there: a late item goes to the first open month) is refused with the entry named, never
  exported. "After it closed" is read from the lock, not from the entry's own `created_at`: each lock keeps the
  ledger's last entry (id and hash) when it was made, so an entry in a closed month with a higher id, or a lock whose
  last entry hashes differently now (the chain rewritten), is a breach; for a lock made before it kept its last entry,
  a `created_at` after the close or going back by entry id is. A month pack or report, built on balances run up to its
  month's end, is refused while any month up to it holds a breach. The year's
  closing entry (exactly `close-year:<Y>`, on `<Y>-12-31`, profit and loss to retained earnings) is the one entry posted
  into a closed month on purpose and does not count. A closed month is written fixed only while the ledger's whole
  chain verifies. The same check stops the accountant's month export, the month pack and report, the whole-ledger CSV
  and the GL journal, and shows in the ledger's JSON (`test/exports-period-lock.test.ts`).
- Tests: `test/datev-export.test.ts`, on a demo ledger of the demo company's November (made-up data, test money).
