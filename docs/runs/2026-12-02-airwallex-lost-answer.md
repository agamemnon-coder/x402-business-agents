# Airwallex sandbox: the answer to a transfer is lost, and the payment is run again (2026-12-02)

Record: [2026-12-02-airwallex-lost-answer.json](2026-12-02-airwallex-lost-answer.json), written by `npm run airwallex:lost-answer -- live` ([src/cli/airwallexLostAnswer.ts](../../src/cli/airwallexLostAnswer.ts), [src/proof/awxLostAnswer.ts](../../src/proof/awxLostAnswer.ts)). This page is written from the record.

> The CFO signs, the transfer call times out, and the agent can't tell whether money moved. Is a retry reconciled instead of paying twice?

**Yes, on this run.** Airwallex accepted the first create and its answer never reached Purser. The attempt failed with its payout row left SUBMITTING. Run again, Purser looked the request id up at Airwallex and adopted the transfer it held. It sent no second create. One transfer exists under the request id, and it is PAID (by the sandbox's simulation). A second create sent on purpose with the same request id was refused by Airwallex (`duplicate_request_id`).

- **Airwallex sandbox only, test money.** Every call went to `api.sandbox.airwallex.com` through Purser's own client, counted against an approved budget before it was sent.
- **The payment.** Invoice `BTX-LA-061402` from Bergtex Textil GmbH, EUR 1.00, planned by Purser's own planning code (proposeInvoicePayment) in a fresh ledger. Its request id `f9f333f5-6671-52c2-a01d-b419320d798c` is the one derived from the ledger's company key and the bill (src/payouts/requestId.ts). It was signed over its exact terms by a labelled virtual test passkey (lost-answer virtual test passkey), not by a person's Face ID, and executed by the real euro executor (src/executors/invoicePayment.ts, submitTransfer).
- **The lost answer.** This run puts one wrapper between Purser's client and the network, which the product does not have (`losingFetch`). The wrapper sends the first `POST /transfers/create` to Airwallex for real, keeps Airwallex's answer from Purser and throws as a timeout does. Purser's client reports that as AirwallexAmbiguous: no answer, outcome unknown. The network then stays down for the rest of that attempt, so Purser's own look-up right after the lost answer got no answer either. Those calls never left this machine. The harness kept the withheld answer's transfer id for this record only.
- **The retry.** With the network back, the same approved payment is run again with the same code and the same ledger. After that, outside Purser, the very same create is sent once more on purpose, to see Airwallex's own guard. Then the request id is looked up.

## Result

| | |
|---|---|
| Creates sent to Airwallex (Purser's, and the one sent on purpose) | 2 (1 by Purser's executor, 1 on purpose) |
| Creates Airwallex accepted | 1 |
| Airwallex's answer to the first create (withheld from Purser) | 201, transfer `fe9b4d5b-f696-494d-93d2-0ccc7db0f18a` |
| What Purser's client reported for that create | AirwallexAmbiguous: Airwallex /transfers/create: no answer; outcome unknown |
| What Purser said when the first attempt ended | no answer: the network to Airwallex is down (the lost-answer check) |
| Calls the outage stopped before they left (Purser's look-up after the lost answer) | 5: `GET /transfers` |
| Payout row after the first attempt | SUBMITTING, no transfer id (proposal FAILED) |
| Adopted on retry (transfer.adopted, the transfer from the first create) | yes: `fe9b4d5b-f696-494d-93d2-0ccc7db0f18a`, PAID |
| Payout row and proposal after the retry | PAID (proposal EXECUTED) |
| The same create sent again on purpose | refused: 400 `duplicate_request_id` (trace `40ceefb6143f4887b3316542e61f10eb`) |
| Transfers under the request id at Airwallex afterwards | 1: `fe9b4d5b-f696-494d-93d2-0ccc7db0f18a`, EUR 1.00, PAID |
| Paid once (one transfer, the first create's, PAID by the sandbox's simulation) | yes |
| Airwallex calls (approved budget) | 15 (30) |
| Errors | none |

## The ledger's events

`passkey.enrolment_opened` → `passkey.pending` → `passkey.enrolled` → `proposal.created` → `proposal.approved` → `proposal.executing` → `proposal.failed` → `proposal.executing` → `transfer.adopted` → `transfer.status` → `transfer.status` → `transfer.fee` → `proposal.executed`

## Calls

Method, endpoint (ids folded), Airwallex's HTTP status and error code; never a body, a query or a header. A call the outage stopped never left this machine and is not here.

| # | Time (UTC) | Phase | Call | HTTP | Code |
|---:|---|---|---|---:|---|
| 1 | 06:14:02.531 | plan | `POST /authentication/login` | 201 |  |
| 2 | 06:14:03.485 | plan | `GET /beneficiaries` | 200 |  |
| 3 | 06:14:04.137 | plan | `GET /balances/current` | 200 |  |
| 4 | 06:14:04.529 | first attempt | `GET /balances/current` | 200 |  |
| 5 | 06:14:04.897 | first attempt | `POST /transfers/create` | 201 |  |
| 6 | 06:14:13.841 | retry | `GET /balances/current` | 200 |  |
| 7 | 06:14:14.225 | retry | `GET /transfers` | 200 |  |
| 8 | 06:14:14.571 | retry | `GET /transfers/{id}` | 200 |  |
| 9 | 06:14:14.998 | retry | `POST /simulation/transfers/{id}/transition` | 200 |  |
| 10 | 06:14:15.863 | retry | `GET /transfers/{id}` | 200 |  |
| 11 | 06:14:16.411 | retry | `POST /simulation/transfers/{id}/transition` | 200 |  |
| 12 | 06:14:17.199 | retry | `GET /transfers/{id}` | 200 |  |
| 13 | 06:14:17.509 | retry | `GET /balances/current` | 200 |  |
| 14 | 06:14:17.841 | repeat on purpose | `POST /transfers/create` | 400 | `duplicate_request_id` |
| 15 | 06:14:18.616 | look-up | `GET /transfers` | 200 |  |
