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
the payee check (Verification of Payee, below). A bill of the payables inbox also carries the invoice's own total line and,
where a person corrected what was read, each field as it was read and as it is now (`document_total_line`,
`document_currency`, `document_corrected`). The approval page shows each as a row.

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
different files. `FILED` means written and handed out, not paid.

**Asked again when it is handed out** (24 December 2026, `fileReadRefusal`). Only the upload moves money, so each time the
file is asked for, Purser asks what it asked before making it: the terms still have the signed hash, the file still says
them (its amount, both accounts, its `EndToEndId`), the passkey that signed is still active, and the signed account is
still the supplier's on file. A phone replaced or reported lost after signing closes the file for good: the bill keeps its
one file, so no second one is made, and a person pays it at the bank after checking it with the supplier.

**Never twice from a restored ledger, in Purser Cloud** (22 December 2026, `src/payouts/outside.ts`). A ledger brought back
to an earlier copy has forgotten what it paid, and no bank refuses a second file. So before a bill is planned from the
own bank, and again before its file is made, Purser asks what a restore does not take back:

- the files made before, kept in D1 (`filed_payouts`: the company, the request id, the bill's id, the terms' SHA-256
  and two times; no account number, no amount). The row is written before the file is made, and the file is handed out
  only once the row says it was made. The usual route asks it too, before it plans and before it pays.
- Airwallex, by the bill's request id and its next three attempts, when the payee on file is one Airwallex holds; and,
  whoever holds the payee, Purser's own record of what this company sent to Airwallex.

A hit means no plan, no file and no payment, and a person looks. No answer stops it too, but is no sign of another
payment: a signed payment stays signed (`payment_unchecked`), and an owner can try it again once the look-up answers. A company whose payees are all at the
stand-in bank never waits for Airwallex. Since 24 December an engine writes its files back to D1 when it opens, and one that comes back with another company key pays
nothing. Not covered: D1 put back by hand to before the file, together with the engine; and the runner on a company's
own machine, which keeps no such register ([backup-and-restore.md](../ops/backup-and-restore.md)).

The file validates against the official schema, `test/fixtures/iso20022/pain.001.001.09.xsd` (ISO 20022, as generated
by ISO's Standards Editor; see that folder's README), checked with `xmllint` in `test/bank-file.test.ts`.

## Paying a bill from your own bank, in the portal (22 December 2026)

For a company with a normal bank and no Airwallex account. The portal adds the choice and the words; the terms, the
passkey, the guard and the file are the ones above (`src/payouts/ownBank.ts` plans, `executeBankFile` files).

1. **The company's own account.** Settings, "Your own bank account", or Connections, "Your own bank": an owner sets its name, IBAN and BIC with
   their passkey over exactly those three values, used once (`POST /v1/engine/own-account`, `cloud/src/holdActions.ts`): a
   stolen session cannot swap one of them. A key, an agent and a model are refused. A published test IBAN only: a
   real account number is refused and not saved, and the refusal comes before the passkey is asked. The page, the audit row (`bank_file.account_set`) and the notice to every
   owner show the last four digits. A payment already proposed keeps the account it was signed with.
2. **The choice.** On a bill that is ready, "Pay from your own bank" (`POST /v1/engine/invoices/{id}/pay` with
   `{ "from": "own_bank" }`) proposes a `bank_file_payment`. The payee check is `not_checked`, since no provider is
   connected, and the page says "Not checked with their bank".
3. **The signature.** The same payment page, passkey, limits and cancel window as any payment. With a cancel window the file is
   made when the window has passed, not before.
4. **The file.** Only the approver downloads it (`TEST-<message id>.xml`). The bill reads "File ready, not confirmed yet". The page
   calls it a test file and says not to upload it to a real bank during the pilot.
5. **The statement.** An owner or the approver adds a camt.053 file. A line that matches what was signed reads "Your bank
   booked it on <date>"; one with another amount, currency or account, or dated before the file was made
   (22 December: this payment may already have been made), asks a person to look, and nothing else changes.
6. **A line that needs a person.** An owner who asked the bank records its answer, "The bank paid it" or "The bank did not pay
   it", with their passkey over exactly that answer and every line shown (`POST /v1/engine/proposals/{id}/own-bank-check`).
   The lines stay as recorded, the payout stays `FILED`, so the bill takes no second file and no other payment. A new line that
   does not match asks again. After "paid" the bill reads "Your bank paid it, an owner recorded" and its file stays closed for
   good. After "did not pay" the same file can be downloaded again, under a warning that the bank may still hold it and that a
   second upload can pay twice; not while another line still shows the payment (booked before a flagged return, or pending):
   then the bill reads "Your bank did not pay it, an owner recorded" and the file stays closed. The words signed say which of
   the two it will be. A "did not pay" that was wrong is put right with "The bank paid it after all", by any owner; both
   answers stay on record. "Paid" is never taken back: the ledger itself refuses it.
7. **A line without Purser's reference.** Someone may have paid the bill at the bank by hand, or the bank may have dropped the
   reference. When such a debit is of the bill's amount and currency and went to the supplier's account, the bill shows "A line
   we could not match: €X on <day>" (`unmatched_lines`), and so does the page where a payment of it is signed. Once the bill's
   file was made, a debit of that amount with no reference and no account counts too, and one still pending; the bill and the
   download then say "This may be this payment: ask your bank before you upload the file". It only tells: nothing is matched,
   booked, cleared or refused from it. The one thing it stops is code paying the bill alone, within a company's own limit.
8. **A file that was never uploaded.** An owner says so, with their passkey over exactly that file (its SHA-256), how often it was downloaded and a
   reason (`POST /v1/engine/proposals/{id}/file-thrown-away`). The words signed say how often it was downloaded, and that
   paying again pays twice if it was uploaded after all. Refused once any line of the statement shows the payment, or an
   unnamed one that may be it. The payout is closed, its file is never handed out again, and the bill can be paid under a
   new request id and a new signature, never by code alone. Purser cannot see whether the file was uploaded: a statement line
   that names it later is an alarm and closes the bill to every payment, and says so when another one was made meanwhile.

Refused, each with its reason in the company's language: no own account set; a payee without a BIC on file; a bill that
asks to pay the company's own account; a bill agreed by negotiation (these terms cannot carry that agreement); a bill that
already has a payment on any route; a currency other than the euro.

## Reading it in Purser Cloud

`GET /v1/engine/proposals/{id}/bank-file` (a signed-in person who may approve: the file holds both full IBANs, so no key
gets it, whatever its scopes) answers `{ bank_file: { msg_id, xml, xml_sha256, ... } }`, or 404 when none was filed. It
never makes a file. Each time it hands one out, an audit row (`bank_file.downloaded`) says who took it and for which
payment, with no account number.

It answers 409 with the reason, and hands out nothing, while the emergency stop is on; when the payee was blocked since;
once any line of the bank's statement is on record for the payment (a pending one, and one an owner answered with "the bank
paid it", too), so a second upload is not invited; and while the register outside the ledger
cannot say that the file was made.

## What the bank booked: camt.053 (built and tested here; no live bank connection)

`FILED` means written and handed out, not paid. The bank's own statement says what it booked: `npm run camt053 --
statement.xml` (or `POST /v1/engine/bank-statements` in Purser Cloud, for an owner or the approver) reads a camt.053
statement strictly and matches each debit to a `FILED` bank file payout only on the exact EndToEndId, amount, currency
and creditor IBAN: booked, pending, returned (with its reason), or flagged (amount, currency or IBAN mismatch, an unknown
EndToEndId, a duplicate booking, a reversed return, a line dated before the file was made, a statement restating an entry differently). It records and flags only: no money moves, no file is resent, no payout or terms
change, and the same statement twice changes nothing. [camt053.md](camt053.md).

## Verification of Payee

Terms v2 carry `payee_check: { result: match | close_match | no_match | not_checked, checked_at, provider_ref }`.
Execution refuses a `no_match`, and a check older than `approval.payee_check_max_age_hours` (24 by default; a longer age
loosens the policy, so it takes the CFO's Face ID). The approval page shows the result and warns on anything but
`match`; a `no_match` cannot be approved there. **Purser has no Verification of Payee provider connected**: the result
comes from whoever planned the payment (the CLI takes it as an argument). v1 terms carry no payee check and verify as
before (`test/payee-check-terms.test.ts` verifies a committed v1 receipt).

## Limits

- **The books do not follow the statement yet.** A booked line is shown on the bill and in its history, but the invoice's
  own status, the ledger, the pilot's cash forecast and the open total still count the bill as open. The page says so.
- **A company without Airwallex cannot add a supplier for real yet.** Paying from the own bank needs a payee on file, and
  adding one runs through the Airwallex sandbox or its stand-in, so a new supplier waits there.
- A statement that shows the money came back leaves the bill blocked for a second payment: a person asks the bank. A
  sandbox company that made a file is not reset, also after the bank booked it: the file has left Purser, and a reset
  would forget it.
- The pilot's cap per payment holds for a bank file. The caps per day and month guard the shared Airwallex test balance
  and do not count files. **They must count files before the first real IBAN is allowed**: until then this route takes
  test IBANs only.
- **Lines that are not shown beside a bill**: a payment dated before the invoice (a prepayment); one to an account that is
  neither on the invoice nor on file; without a file, one whose account the bank left out; and, once the bill is booked under
  Purser's reference, one that does not name the invoice's number. The import's own answer lists them all. A line shown there
  cannot be dismissed: it goes when the bill is booked, paid or refused. Two bills of one supplier for the same amount both
  show it. Lines imported before 22 December 2026 carry no account and are not looked up.
- **The command line** (`npm run bank-file -- <proposal>`) follows the same rule for a file asked again, and prints the
  warning on its error output.
- No EBICS, no bank API, no upload: the company sends the file. Purser does not see the bank's balance (the bank
  refuses an uncovered file) and learns whether the bank executed it only from a camt.053 statement the company
  imports ([camt053.md](camt053.md)).
- EUR and SEPA only, one transaction per file, the supplier's BIC from the payee on file.
- The supplier's full IBAN is not in the signed terms (its SHA-256 is): it is read from the invoice as filed and must hash
  to the signed value.
- Tests: `test/bank-file.test.ts` (one cent changed, unsigned, expired, no_match, a bill already paid, twice the same
  file, a resume after a crash, the engine's dispatch, the schema), `test/bank-file-policy.test.ts` (the second key,
  two people, the velocity stop, a pause, a revoked agent, the entity refusal, one payee history),
  `test/cloud-bank-file.test.ts` (the read route), `test/cloud-own-bank-restore.test.ts` (a restored ledger, both ways
  round, D1 silent, Airwallex silent), `test/cloud-own-bank.test.ts` (the portal's flow and its refusals: no
  account, a real account number, one cent changed, not the approver, a second file, another company, a wrong amount on
  the statement), `test/cloud-own-bank-page.test.ts` (no page calls a file paid), `test/browser/own-bank.check.ts` (the
  five steps in a browser).
