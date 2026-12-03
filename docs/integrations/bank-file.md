# Bank file: a SEPA credit transfer any bank executes (pain.001.001.09)

**Label: format export, built, not tested live.** Purser writes one ISO 20022 `pain.001.001.09` file for an approved
payment; the company uploads it to its own bank (or its ERP or bank connector hands it on). No bank is called by Purser,
nothing here has been sent to a bank, and every IBAN in this repository is a test or documentation IBAN.

## What the CFO signs

A `bank_file_payment` is planned from an invoice on file (`npm run bank-file -- plan <invoice> <result> <provider ref>`,
`proposeBankFilePayment` in `src/payouts/bankFile.ts`). Its terms are `kit11.approval-terms/v2` and name, so the
passkey signs them: the amount in EUR; the supplier (name, IBAN's last four, BIC, the SHA-256 of the full IBAN, the payee
on file); the company's own account in full (`bank_file.debtor_name`, `bank_file.debtor_iban`, `bank_file.debtor_bic`,
CFO settings); the reference; the requested execution date; the bill's request id (`src/payouts/requestId.ts`); and
the payee check (Verification of Payee, below). The approval page shows each as a row.

A bank file asks for what an invoice payment of the same money asks: the four-eyes threshold, the second key (its
amount, a new payee, changed bank details, a new country) and two people for an amount far above what the payee is
usually paid. Bank files and invoice payments to the same payee on file are one payee history
(`src/policy/paymentOf.ts`), so a payee paid by either is not new to the other.

## How the file is made: the same guard as a rail payout

`npm run bank-file -- <proposal> [out.xml]`, or the engine (`src/executors/index.ts` runs a `bank_file_payment` with
`executeBankFile`, no Airwallex rail):

1. `hashFirst` and `beginExecution` (`src/policy/hashFirst.ts`, `src/policy/approvals.ts`): the stored terms hash to the
   approved hash, the stored passkey signature verifies over them, the approval has not expired, the cancel window has
   passed, the payee check is not `no_match` and not older than the policy allows. One cent changed: refused, no file.
2. The file's own checks: the payee on file is the one signed for, the invoice's IBAN as read hashes to the signed
   hash, the holds an invoice payment's executor checks (`bankFileHoldReason`: no emergency stop or blocked payee, the
   treasury agent not stopped by its velocity limit, not paused, not revoked or expired, and the paying legal entity:
   a company that holds entities is refused, as a bank file names none), and no other live payout of the same bill
   (the one-live-payout-per-bill index in `src/db/schema.sql` refuses it in the ledger as well).
3. One transaction: the payout row `SUBMITTING` under the bill's request id, the file stored (`bank_files`), the row
   `FILED`, each audited (`bank_file.submitting`, `bank_file.filed`). Then the proposal is `EXECUTED`.

**Never twice.** A second request returns the stored file, the same bytes. The file is also a pure function of what was
signed (`pain001`): `MsgId` and `PmtInfId` are derived from the terms hash, `EndToEndId` is its first 35 characters,
`CreDtTm` is the approval's time, and the full hash is in the remittance (`Ustrd`), so one approval cannot yield two
different files, even rebuilt from a restored ledger. `FILED` means written and handed out, not paid.

The file validates against the official schema, `test/fixtures/iso20022/pain.001.001.09.xsd` (ISO 20022, as generated
by ISO's Standards Editor; see that folder's README), checked with `xmllint` in `test/bank-file.test.ts`.

## Reading it in Purser Cloud

`GET /v1/engine/proposals/{id}/bank-file` (approve scope: the file holds both full IBANs, so a read-only key gets 403)
answers `{ bank_file: { msg_id, xml, xml_sha256, ... } }`, or 404 when none was filed. It reads only: a GET never makes
a file.

## What the bank booked: camt.053 (built and tested here; no live bank connection)

`FILED` means written and handed out, not paid. The bank's own statement says what it booked: `npm run camt053 --
statement.xml` (or `POST /v1/engine/bank-statements` in Purser Cloud, for an owner or the approver) reads a camt.053
statement strictly and matches each debit to a `FILED` bank file payout only on the exact EndToEndId, amount, currency
and creditor IBAN: booked, pending, returned (with its reason), or flagged (amount, currency or IBAN mismatch, an unknown
EndToEndId, a duplicate booking, a reversed return, a statement restating an entry differently). It records and flags only: no money moves, no file is resent, no payout or terms
change, and the same statement twice changes nothing. [camt053.md](camt053.md).

## Verification of Payee

Terms v2 carry `payee_check: { result: match | close_match | no_match | not_checked, checked_at, provider_ref }`.
Execution refuses a `no_match`, and a check older than `approval.payee_check_max_age_hours` (24 by default; a longer age
loosens the policy, so it takes the CFO's Face ID). The approval page shows the result and warns on anything but
`match`; a `no_match` cannot be approved there. **Purser has no Verification of Payee provider connected**: the result
comes from whoever planned the payment (the CLI takes it as an argument). v1 terms carry no payee check and verify as
before (`test/payee-check-terms.test.ts` verifies a committed v1 receipt).

## Limits

- No EBICS, no bank API, no upload: the company sends the file. Purser does not see the bank's balance (the bank
  refuses an uncovered file) and learns whether the bank executed it only from a camt.053 statement the company
  imports ([camt053.md](camt053.md)).
- EUR and SEPA only, one transaction per file, the supplier's BIC from the payee on file.
- The supplier's full IBAN is not in the signed terms (its SHA-256 is): it is read from the invoice as filed and must hash
  to the signed value.
- Tests: `test/bank-file.test.ts` (one cent changed, unsigned, expired, no_match, a bill already paid, twice the same
  file, a resume after a crash, the engine's dispatch, the schema), `test/bank-file-policy.test.ts` (the second key,
  two people, the velocity stop, a pause, a revoked agent, the entity refusal, one payee history),
  `test/cloud-bank-file.test.ts` (the read route).
