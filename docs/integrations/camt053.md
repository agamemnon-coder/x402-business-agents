# Bank statement reconciliation (camt.053)

**Label: built and tested here; no live bank connection.** Purser reads an ISO 20022 `camt.053` bank statement
(`BankToCustomerStatement`, versions `camt.053.001.02` to `.13`) that the company downloads from its own bank, and matches
it to the SEPA bank files Purser wrote ([bank-file.md](bank-file.md)). No bank is called, nothing here has been run
against a real bank's statement, and every IBAN and statement in this repository is made up (documentation IBANs, test
money).

A bank file payout is `FILED` once its file is written: handed out, not paid. The statement is how Purser learns what
the bank booked. It **only records and flags**: it never moves money, never makes or resends a file, and never changes
a payout row, a proposal or the signed terms.

## Use

```sh
npm run camt053 -- statement.xml      # the ledger in KIT11_DB
```

It prints a short report, flags first. Exit codes: `0` read with no flag, `3` read with flags a person must check, `1`
refused (nothing recorded), `2` usage.

In Purser Cloud: `POST /v1/engine/bank-statements` with the XML as the body (`Content-Type: application/xml` or
`text/xml`, at most 4 MB), for an owner (an owner's session or an admin key) or the approver (the CFO, or an owner of
a company with no CFO). A viewer, an accountant, the AP clerk and a read-only key get 403 before the body is read. The
company is always the caller's own: the route asks the caller's own company's engine, whose ledger holds only that
company's payouts. Answers `{ statement: { statement_sha256, msg_id, version, again, lines, counts, ... } }`, or 400 with
the reason.

## How a line is matched

Each debit (`CdtDbtInd` `DBIT`) and each credit that returns a payout (a `CRDT` transaction with `RtrInf`) is one line
per transaction (`NtryDtls/TxDtls`). It matches a payout **only** when all of these are exact:

1. the `EndToEndId` is the one Purser wrote: the first 35 characters of the signed terms hash (`bankFileIds` in
   `src/payouts/bankFile.ts`), of a payout of this ledger that is `FILED` on the bank file rail;
2. the amount, in integer cents, is the signed amount;
3. the currency is the signed currency;
4. the creditor's IBAN hashes to the signed `creditor.iban_sha256` (for a return: the related account that is not the
   company's own), and the statement is of the account the terms were signed to pay from.

| Outcome | When |
|---|---|
| `booked` | all four exact, status `BOOK` |
| `pending` | all four exact, status `PDNG` or `INFO` (not booked) |
| `returned` | all four exact, a booked credit with `RtrInf`; its reason code (`AC04`, ...) is kept. Nothing is resent: paying again needs a new proposal and the CFO's passkey |
| `amount_mismatch` | the EndToEndId is a payout's, the amount is not the signed one (one cent off is enough), a partial return included |
| `currency_mismatch` | the EndToEndId is a payout's, booked in another currency |
| `iban_mismatch` | the EndToEndId is a payout's, the creditor's account is not the signed one, or the statement names none |
| `unknown_end_to_end_id` | no `FILED` bank file payout of this company carries the EndToEndId (or the line has none: `NOTPROVIDED`) |
| `duplicate_booking` | the same EndToEndId booked a second time in the same direction under another bank entry, whatever the amount: flagged loudly (`!! DUPLICATE BOOKING` in the report, `bank_statement.duplicate_booking` in the audit log) |

A reversal (`RvslInd` true) turns the reported direction around: a reversed debit is money back and is read as a
return, never as the payout booked. Credits that are not returns (money in from customers) are not payouts: counted,
not recorded. Every outcome is written
to `bank_statement_entries` with an audit row `bank_statement.<outcome>`; the import itself is `bank_statement.imported`
and a refused statement `bank_statement.refused`. Only the counterparty's last four digits are kept, never a full IBAN.

## Never twice

- The same statement file again (its SHA-256 is on file) changes nothing and answers what was recorded (`again: true`).
- An entry a later statement repeats (the bank's `AcctSvcrRef`, with the same status) is not recorded again. A `PDNG`
  line later booked is recorded as booked, not as a duplicate.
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
read for meaning.

## Limits

- No live bank connection: no EBICS, no bank API; the company downloads the statement from its bank.
- camt.053 only: not camt.052 (intraday) or camt.054 (notifications). No camt.053 XSD is vendored, so a statement is not
  validated against the schema; only the fields above are read.
- It records what the bank booked; it does not change the payout's status (`FILED` stays `FILED`), take a payment back in
  the books or tell the ERP. Those are for a person, from the flags and the report.
- Amounts in currencies with other than two decimals are refused when they carry more than two.
- Tests: `test/camt053.test.ts` (booked, pending then booked, a return with its reason, one cent more and less, another
  IBAN and currency, an unknown EndToEndId, a duplicate booking across and within statements, the same statement twice,
  another company's payout never matched, DOCTYPE/XXE, oversize, bad amounts and sums), `test/cloud-bank-statements.test.ts`
  (the route's roles, body type and cap, the engine's refusals).
