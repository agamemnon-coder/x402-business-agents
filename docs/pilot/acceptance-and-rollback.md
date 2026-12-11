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

Each test is also held by automated tests on test money, run together by `npm run pilot:acceptance`
(`src/pilot/acceptance.ts`, which names the files for each). Its record, `docs/pilot/acceptance-record.json`, gives the
commit, the time and each one's verdict: the product's half, before the company runs A1–A7 on its own sandbox.

## Sign-off

The company's CFO and Purser's owner sign: the date, A1–A7 passed (audit-log references), open issues and who owns
each. Template: append to the [pilot agreement](../compliance/templates/pilot-agreement.md).

## Rollback

The pilot runs on a sandbox company with test money, so rolling back is ending it: pull the emergency stop, export the
records (Settings → Export), and Purser deletes the company on request within 30 days ([retention](../compliance/retention.md)).
Nothing the company runs depends on Purser: invoices stay in its own books.
