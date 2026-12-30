# A payment that died before its first step, refused on resume (18 December 2026)

Found by the nightly money chaos run (`npm run chaos:money -- --seed 20261218 --count 3000 --only R2446`), test money
only. Fixed on the same day; the money-path review of the fix found one more case (batch lines), fixed before merge.

## What happened

The runner's process died after a payment went `EXECUTING` and before its first money step (on the read-only
ledger-behind lookup). Meanwhile another payment went out. On each restart the resume refused it before anything
was sent (the EUR floor; the next day, its expired quote), and it stayed `EXECUTING`: no alarm, nothing paid, but not
in a known state either (invariant I4 of the chaos run).

## What changed

`closedIfRefusedBeforeAnyStep` ([src/policy/saga.ts](../../src/policy/saga.ts)), used by the invoice and supplier
executors: on a restart's resume only, a refusal before any step closes the payment as `NEEDS_REAPPROVAL` with the
reason, and frees what it held. It closes only when there is **no outside record of any kind** (`outsideRecord`): no
money step (each outside call is a step, `STARTED` before the call), no payout row under its request id, no conversion
or used quote under its conversion's request id, and not a line of a batch. Terms that cannot be read count as a
record. Anything with a record may have reached the bank: it is resolved by its request id, or settled by its batch,
as before.

The first version checked money steps alone. The money-path review found that a line of an Airwallex batch transfer has
no step of its own (the batch writes the lines' payout rows and sends them as one); a resume would have closed a line
whose money was at Airwallex. The batch-line and payout-row checks closed that before merge.

**Since 30 December 2026** a step that began is no such record by itself (`nothingUnanswered` in
[src/policy/outsideRecord.ts](../../src/policy/outsideRecord.ts)): on a host that waits for an answer right before the bank, the
process can end after the step began and before anything was sent, and such a payment stayed `EXECUTING` with its money held. The
payout's row is always written before the payout is sent, so without that row nothing went out, and a conversion's step says
until it is sent that it was not. With a payout row, or a conversion sent and not answered, it is resolved as before.

## What a person should know

A resumed payment of which nothing went out is closed whatever refused it, also a temporary refusal such as the CFO's
pause or the emergency stop during an incident. Nothing was sent; paying it is a new proposal and a new signature.

## Tests

[test/execution-floors.test.ts](../../test/execution-floors.test.ts): the R2446 death closes it, sends nothing, frees
its holds, and the executor then refuses it; a step already started is resolved and pays once; a batch line at
Airwallex stays `EXECUTING` for its batch; a payment with its payout row written stays `EXECUTING`. The chaos run holds
at seed 20261218 (3,017 scenarios) and the default seed (317), canaries caught 4 of 4.
