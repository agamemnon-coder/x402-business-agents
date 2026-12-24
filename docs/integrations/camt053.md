# Bank statement reconciliation (camt.053)

**Label: built and tested here; no live bank connection.** Purser reads an ISO 20022 `camt.053` bank statement
(`BankToCustomerStatement`, versions `camt.053.001.02` to `.13`) that the company downloads from its own bank, and matches
it to the SEPA bank files Purser wrote ([bank-file.md](bank-file.md)). No bank is called, nothing here has been run
against a real bank's statement, and every IBAN and statement in this repository is made up (documentation IBANs, test
money).

Purser also reads MT940 and the CSV of some banks, with the same rules after the file is read:
[bank-statements.md](bank-statements.md). This page is about camt.053 and about the matching, which every format shares.

A bank file payout is `FILED` once its file is written: handed out, not paid. The statement is how Purser learns what
the bank booked. It **only records and flags**: it never moves money, never makes or resends a file, and never changes
a payout row, a proposal or the signed terms.

## Use

```sh
npm run camt053 -- statement.xml      # or an MT940 or CSV file; the ledger in KIT11_DB
```

It prints a short report, flags first. Exit codes: `0` read with no flag, `3` read with flags a person must check, `1`
refused (nothing recorded), `2` usage.

In Purser Cloud: `POST /v1/engine/bank-statements` with the file as the body (`Content-Type: application/xml` or
`text/xml`, or `text/plain` or `text/csv` for the other formats; at most 4 MB), for an owner (an owner's session or an admin key) or the approver (the CFO, or an owner of
a company with no CFO). A viewer, an accountant, the AP clerk and a read-only key get 403 before the body is read. The
company is always the caller's own: the route asks the caller's own company's engine, whose ledger holds only that
company's payouts. Answers `{ statement: { statement_sha256, msg_id, version, again, lines, counts, ... } }`, or 400 with
the reason. Who imported it is named on every audit row it writes and on the statement (`imported_by`): a person's
session (`session:<user>`, actor `human`), a key (`key:<key id>`), or the command line (`cli`).

## How a line is matched

The direction is the entry's own `CdtDbtInd`; `RvslInd` true says the entry reverses an earlier one (ISO 20022: "CRDT
and RvslInd true: the original operation was a debit"). Each debit, and each credit that brings a payout back (a `CRDT`
transaction with `RtrInf`, or a `CRDT` entry with `RvslInd` true), is one line per transaction (`NtryDtls/TxDtls`). It matches a payout **only** when all of these are exact:

1. the `EndToEndId` is the one Purser wrote: the first 35 characters of the signed terms hash (`bankFileIds` in
   `src/payouts/bankFile.ts`), of a payout of this ledger that is `FILED` on the bank file rail;
   A debit the bank gave without an `EndToEndId` is looked up by the signed terms hash in its remittance text, which the file
   carries too (`PURSER <terms hash>`), and so is a credit whose `EndToEndId` is not one of Purser's: wrapped or cut short, at least 35 characters of it, and one hash only;
2. the amount, in integer cents, is the signed amount;
3. the currency is the signed currency;
4. the creditor's IBAN hashes to the signed `creditor.iban_sha256` (for a return: the related account that is not the
   company's own), and the statement is of the account the terms were signed to pay from.

| Outcome | When |
|---|---|
| `booked` | all four exact, status `BOOK` |
| `pending` | all four exact, status `PDNG` or `INFO` (not booked) |
| `returned` | all four exact, a booked credit with `RtrInf` (its reason code, `AC04`, ..., is kept) or a booked credit reversing the payout's debit (`CRDT`, `RvslInd` true), also after the payout was booked. Nothing is resent: paying again needs a new proposal and the CFO's passkey |
| `amount_mismatch` | the EndToEndId is a payout's, the amount is not the signed one (one cent off is enough), a partial return included |
| `currency_mismatch` | the EndToEndId is a payout's, booked in another currency |
| `iban_mismatch` | the EndToEndId is a payout's, the creditor's account is not the signed one, or the statement names none |
| `unknown_end_to_end_id` | no `FILED` bank file payout of this company carries the EndToEndId (or the line has none: `NOTPROVIDED`) |
| `duplicate_booking` | the same payment booked a second time in the same direction under another bank entry, whatever the amount, unless an owner recorded of the first that the bank did not pay it (then the real booking reads `booked` and closes the file by itself): flagged loudly (`!! DUPLICATE BOOKING` in the report, `bank_statement.duplicate_booking` in the audit log). A debit reversing a return is not a second booking |
| `return_reversed` | a debit with `RvslInd` true under a payout's EndToEndId: it reverses an earlier credit, so a return may be cancelled and the payout may stand. Never read as "not paid": a person checks with the bank, and nothing is paid again |
| `conflicting_restatement` | a later statement restates an entry already recorded (the same `AcctSvcrRef` and status) with other content (amount, currency, EndToEndId, counterparty, date or return reason): the first record stands, unchanged; the restatement is recorded beside it as this flag |
| `booked_before_file` | the four match, but the line is dated before the payment's file was made (22 December 2026): never read as booked. The payment may already have been made, so the bill asks for a check and its file is not handed out: an owner asks the bank and records what it said. The bank gives a day, not a time, in its own zone: the file's own day counts as possible (an hour's margin for SEPA banks west of UTC). A line with no day counts by the statement's own |
| `credit_unmarked` | a booked credit without `RtrInf` or `RvslInd` that names a payout, by its EndToEndId or by the terms hash in its text, whatever the amount (24 December 2026). Several MT940 and CSV layouts do not mark returns. The bill stops counting as paid and an owner says what it was; its file never opens again |
| `dated_ahead` | the four match, but the line says it was booked more than two days after the import: nothing is read from it |

Any other credit (money in from customers) is counted, not recorded, with one exception: from the account and for exactly the
amount of a bank file of this company, it is recorded as `unknown_end_to_end_id` without a payout, and shown beside the bill
once that is booked. Every outcome is written
to `bank_statement_entries` with an audit row `bank_statement.<outcome>`; the import itself is `bank_statement.imported`
and a refused statement `bank_statement.refused`. Only the counterparty's last four digits are kept, never a full IBAN.

## Never twice

- The same statement file again (its SHA-256 is on file) changes nothing and answers what was recorded (`again: true`).
- An entry a later statement repeats (the bank's `AcctSvcrRef`, with the same status) with the same content (a hash of
  what the line says, `content_sha256`) is not recorded again; with other content it is flagged
  `conflicting_restatement`, never skipped. A `PDNG` line later booked is recorded as booked, not as a duplicate.
- The same bank reference twice in one file (in one statement block or across two), for the same status, is refused.
- The import decides and writes in one IMMEDIATE transaction: two imports at once cannot both record a line, and a
  write the ledger refuses comes back as a refusal (`conflict`), with nothing recorded.
- An entry without an `AcctSvcrRef` is identified by its place in its own file, so an overlapping statement without
  references is flagged as a duplicate booking rather than missed: the safe direction.

## A statement is untrusted data

It is parsed by `src/ap/xmlStrict.ts` (as Peppol and KSeF invoices are): a `DOCTYPE` anywhere is refused, so there is no
entity, no XXE and no fetch; only XML's five entities are read; UTF-8 only; at most 4 MB, 150,000 elements, depth 32,
and 5,000 entries and transactions; past any cap it is refused, never truncated. The fields are lifted by their ISO
20022 places only and checked with zod (`src/payouts/camt053.ts`): amounts as plain decimals with a currency and at most
whole cents, IBANs with a valid checksum, statuses from `BOOK`, `PDNG`, `INFO`, texts capped. A batch booking whose
transactions carry no amount of their own, transactions that do not add up to their entry, and the same bank reference
twice in one statement are refused, never guessed. A statement of any account other than the company's own account for
bank files (`bank_file.debtor_iban`) is refused whole. The remittance and the return's text are kept as text and never
read for meaning: the one thing looked for in the remittance is one of this ledger's own terms hashes. The counterparty's
account is kept as its SHA-256 (`iban_sha256`), so a line without a reference can be shown beside the bill it may be of
([bank-file.md](bank-file.md), step 7).

## Limits

- No live bank connection: no EBICS, no bank API; the company downloads the statement from its bank.
- Of the camt messages, camt.053 only: not camt.052 (intraday) or camt.054 (notifications). No camt.053 XSD is vendored, so a statement is not
  validated against the schema; only the fields above are read.
- One line for a payment, whatever it says, closes its file: pending, booked, returned and flagged ones, and a flagged one an
  owner answered with "the bank paid it". Only "the bank did not pay it", signed with the owner's passkey for every flagged line
  on record, lets the same file be downloaded again, with a warning ([bank-file.md](bank-file.md)); "paid" can still put that
  right, never the reverse. A pending line the bank
  later drops keeps the file closed: ask the bank.
- In the portal a bill paid from the company's own bank reads "Your bank booked it on <date>" from these records
  ([bank-file.md](bank-file.md)).
- The import itself only records lines: the payout's status (`FILED` stays `FILED`), its terms and its proposal never
  change. The books follow afterwards from the lines on record, and take a payment back when the money came back
  ([bank-statements.md](bank-statements.md#what-the-books-do)). The ERP is not told; that is for a person.
- Amounts in currencies with other than two decimals are refused when they carry more than two.
- Tests: `test/camt053.test.ts` (booked, pending then booked, a return with its reason, one cent more and less, another
  IBAN and currency, an unknown EndToEndId, a duplicate booking across and within statements, the same statement twice,
  another company's payout never matched, a credit reversal after the booking, a debit reversal (return_reversed), a
  conflicting restatement, a line dated before the file (and one of the same day), the importer on every audit row, a reference twice across statement blocks, a concurrent
  import, a write the ledger refuses, DOCTYPE/XXE, oversize, bad amounts and sums), `test/cloud-bank-statements.test.ts`
  (the route's roles, body type and cap, the engine's refusals, a successful import booked and attributed, another
  company's key reaching only its own ledger).
