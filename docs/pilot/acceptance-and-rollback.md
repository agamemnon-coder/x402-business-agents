# Pilot acceptance test, sign-off and rollback (P25-035)

## Acceptance tests (each run once by the company, recorded in the audit log)

| # | Test | Passes when |
|---|---|---|
| A1 | An invoice under the limit is proposed and paid on the sandbox | PAID, one transfer, proof bundle verifies |
| A2 | An invoice above the limit waits for the CFO's passkey | Not paid until signed; paid once after |
| A3 | One cent changed after signing | Refused at the execution guard |
| A4 | A new or changed supplier account | Held until a call-back is recorded |
| A5 | The emergency stop | No payment leaves until lifted with the passkey |
| A6 | A fraud scenario pack | Every scenario held or refused |
| A7 | Two approvers above EUR 10,000 | Needs both, each with their own key |

A pilot company's per-payment cap is EUR 5,000, so a payment for A7 would be refused at the cap before any approval.
For A7 the operator raises the cap first (`POST /v1/admin/tenants/{id}/pilot` with `invoice_max_eur`) and sets it back
afterwards.

Each test is also held by automated tests on test money, run together by `npm run pilot:acceptance`
(`src/pilot/acceptance.ts`, which names the files for each). Its record, `docs/pilot/acceptance-record.json`, gives the
commit, the time and each one's verdict: the product's half, before the company runs A1–A7 on its own sandbox.

## Sign-off

The company's CFO and Purser's owner sign: the date, A1–A7 passed (audit-log references), open issues and who owns
each. Template: append to the [pilot agreement](../compliance/templates/pilot-agreement.md).

## Rollback

The pilot runs on a sandbox company with test money, so rolling back is ending it: pull the emergency stop, export the
records (Settings → Your data), and end the company yourself (self-service offboarding, `POST /v1/offboarding`, 30 days'
grace) or ask Purser to ([retention](../compliance/retention.md)).
A pilot that simply ends does this by itself: the owners are told on day 25 and at the end, and 14 days later, when nobody
extended it, Purser closes the company; the books go after the same 30 days, and a receipt page shows the day they went.
A company that asked to go on or to talk is not closed before somebody answered, at most 60 days later.
Nothing the company runs depends on Purser: invoices stay in its own books.
