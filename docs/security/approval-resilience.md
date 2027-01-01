# Approval resilience: what happens to money when the connection, the browser or the server fails

Purser's CFO approves a payment by signing the SHA-256 of its exact terms with a passkey (WebAuthn). This page goes
through every failure on the way from that signature to the bank that we could name, and says what Purser does, what
happens to the money, and what proves it. Test money only: the stand-in bank in tests, the Airwallex sandbox in the
records.

## The question

A founder asked on LinkedIn:

> The case I'd test next is a timeout: the CFO signs, the transfer call times out, and the agent can't tell whether
> money moved. Is the signed approval consumed on first submission, so a retry has to reconcile instead of paying twice?

**Short answer: yes, on both sides of the timeout.**

- **The approval is spent the first time it is accepted.** One SQLite transaction does three things: it moves the
  proposal from `PENDING_APPROVAL` to `APPROVED` with a compare-and-set, it writes the one approval row a proposal may
  have (`UNIQUE`), and it stores the signature under its own hash (`PRIMARY KEY`). After that, any submission gets an
  answer that says where the payment stands (`already … EXECUTED`, `FAILED` or `APPROVED`), and nothing runs again.
  This applies to the same signature sent again and to a new Face ID over the same terms.
- **A transfer whose answer is lost is reconciled, never sent again blind.** The payout row is written before the call
  is made. The payout carries a request id derived from the company's key and the bill. After a timeout, Purser looks
  that request id up at Airwallex and adopts what it finds. In the live Airwallex sandbox run, Airwallex refused 9 of 9
  repeats under a request id it had already seen ([docs/runs/2026-11-20-airwallex-replay.md](../runs/2026-11-20-airwallex-replay.md)).
- **Where it is not finished:** each item below says what is still open; none of them can pay twice. Since 2 December
  Purser Cloud's engine also resumes a payment a crash interrupted, once (item A).

## Every case

Labels:

- **stand-in:** an offline test with the stand-in bank and a software passkey, running the real engine or executor.
- **live sandbox:** a committed run record against `api.sandbox.airwallex.com`.

"Money" means how many times the supplier is paid.

| # | Scenario | What Purser does (file:line) | Money | Proof | Status |
|---|---|---|---|---|---|
| 1 | The connection drops **before** the signed assertion reaches the server | Nothing reaches the engine, so the proposal stays `PENDING_APPROVAL`. The Cloud console shows the fetch error and enables the button again (`payCard` in `cloud/src/consoleInvoice.ts`). The CFO signs again and the payment is approved once. If the first signature turns up later, it gets the answer `already EXECUTED` (`processAssertion` in `src/passkey/process.ts`). | 1 | stand-in: `test/approval-resilience.test.ts` "1. the connection drops before the signature reaches the server" | holds |
| 2 | The connection drops **after** the server accepted, so the CFO does not know it went through. The CFO taps Approve again or reloads. | The same body sent again matches a stored signature hash and gets the answer "this signature was already handled: P-… is EXECUTED" (`processAssertion` in `src/passkey/process.ts`). A new Face ID finds the proposal decided and gets the answer `already` (`processAssertion`). The engine pays only on `approved` (`approve` in `src/engine/host.ts`). If the payment failed at the bank, tapping again pays nothing, and `POST …/retry` pays once. In Purser Cloud the confirmation of what was signed also goes to the company's alert targets (the route `POST /v1/engine/proposals/{id}/approve` in `cloud/src/engine/routes.ts`), so the CFO hears of it on a second channel when one is set. | 1 | stand-in: `test/approval-resilience.test.ts` "2. …" (both tests), `test/engine-host.test.ts` "two approvals at once run one after the other and make one transfer", `test/passkey-resend-and-rejection.test.ts` | holds; the pages say where it stands (`test/approval-lost-answer.test.ts`, `test/approve-client-pages.test.ts`) |
| 3 | The CFO closes the tab **during** signing, or **right after** it | During signing, the WebAuthn ceremony is aborted and no assertion exists, so nothing happens. Right after signing, the request either never left (case 1) or left (case 2). On the phone and relay path the relay queues the signature (202) and the runner handles it whether or not the phone is still open (`src/approve/client.ts`). In Purser Cloud, if the engine call is cut off between storing the approval and paying, that is case 7b: the object's alarm resumes it and pays it once (`cloud/src/engine/object.ts`). We have not checked whether Cloudflare cancels an in-flight Durable Object call when the client disconnects; either way the call's watch row stays and the alarm resumes it. | 0 or 1 | the server states: tests for 1, 2 and 7; `test/cloud-engine-resume.test.ts`. The browser itself is not tested here. | holds |
| 4a | Page left open too long: **the proposal expired** | An invoice payment expires 20 minutes after it is filed (`INVOICE_PROPOSAL_TTL_MS` in `src/config/policy.ts`), plus the CFO's cancel window when one is set. It never expires later than its FX quote's `valid_to` minus 30 s (`proposalExpiry` in `src/policy/treasury.ts`). A signature that arrives later is recorded as `approval.too_late` and approves nothing (`processAssertion` in `src/passkey/process.ts`, `decide` in `src/policy/approvals.ts`). The phone page will not start a signature within 3 s of expiry (`askPasskey` in `src/approve/client.ts`). | 0 | stand-in: `test/engine-host.test.ts` "an expired proposal answers in the engine's own words, as before"; `test/passkey.test.ts` "records a valid signature that arrives after expiry as too late, and approves nothing"; `test/invoice-proposal-ttl.test.ts` | holds |
| 4b | Approved in time, but **executed after expiry** (runner offline, cancel window) | The execution guard voids it (`beginExecution` in `src/policy/approvals.ts`). | 0 | stand-in: `test/resume-approved.test.ts` "lets the executor refuse it once the proposal has expired: nothing runs"; `test/adversarial.test.ts` | holds |
| 4c | **FX quote expired** at execution | The approval is voided before Airwallex is called. If Airwallex itself answers `expired_quote`, the proposal is closed as `NEEDS_REAPPROVAL` (`runInvoicePayment` in `src/executors/invoicePayment.ts`). | 0 | stand-in: `test/euroBill.test.ts` "F1: an expired quote voids the approval before Airwallex is called" | holds |
| 4d | **Session expired** while the page was open (Cloud) | The approve route needs a signed-in session (`cloud/src/engine/routes.ts`). The answer is 401, the console signs out (`api` in `cloud/src/console.ts`), and nothing is stored. The CFO signs in and signs again. | 0 | stand-in: `test/cloud-engine-routes-unit.test.ts` "approve: a session only; …" | holds |
| 5 | **Double tap**, two tabs, two devices at once | The console disables the button while it works (`payCard`). The engine runs one action at a time (`act` in `src/engine/host.ts`), so the second approval finds `EXECUTED`. Without that queue, the guarded transition still allows only one: `UPDATE … WHERE status = 'PENDING_APPROVAL'` must change exactly one row (`transition` in `src/policy/approvals.ts`, called by `decide`), inside an IMMEDIATE transaction (`processAssertion`). The second submission is refused with "P-… is APPROVED, not waiting for approval", and only one approval row and one stored signature exist. Two different people under four eyes is the designed second signature, not a race. | 1 | stand-in: `test/engine-host.test.ts` "two approvals at once …"; `test/approval-resilience.test.ts` "5 and 9 … two tabs or two devices …" and "the same signature twice at once …" | holds |
| 6 | **Replay** of a captured signed assertion | For the same proposal, the signature hash is already stored and the answer is `already`. For another proposal: the challenge is SHA-256("purser/approve/v1" ‖ terms hash) (`approvalChallengeOf` in `src/lib/challengeDomain.ts`), the terms carry the proposal id and expiry, and `terms_sha256` is `UNIQUE` (the table `proposals` in `src/db/schema.sql`). So the signature fails with "This signature is over other terms than the ones on screen". A sign-in signature never verifies as an approval (domain tags), and a counter that goes backwards is refused. A signature that was captured before it was ever submitted approves exactly the terms the CFO signed, which is what the CFO did. | 0 extra | stand-in: `test/approval-resilience.test.ts` "6. …"; `test/passkey.test.ts` "refuses a signature over another proposal's terms", "refuses a counter that goes backwards (a cloned key)"; `test/challenge-domain.test.ts` | holds |
| 7a | **Runner** crash after the approval, before or during execution | At start, `resumeInterrupted` runs every `EXECUTING` action again from its last `DONE` step. A `STARTED` step is first looked up at the outside service by its key. An `APPROVED` action that never started is run once, with every check (`src/policy/saga.ts`, called at `src/cli/relay.ts`). | 1 | stand-in: `test/chaos-kill.test.ts` (process SIGKILLed at 9 points of a euro invoice: "resumes, converts once, pays once, reconciles"); `test/resume-approved.test.ts` "runs the approved action once" | holds |
| 7b | **Purser Cloud engine** crash (deploy, eviction) after the approval, before or during execution | Before every action that may pay (approve, retry, Pay, propose), the object writes a watch row and arms its alarm; the action deletes the row when it answers (`cloud/src/engine/object.ts`). When the engine opens in a new object and finds something stuck, a resume is due 5 s later. The alarm runs the engine's resume (`src/engine/host.ts` `resume`): the runner's `resumeInterrupted` on the engine's own rails, inside its action queue, each proposal at the bank it was planned at (`src/engine/awxActions.ts`). An `EXECUTING` payout is looked up by its request id and adopted, never resent blind (`src/executors/invoicePayment.ts`). It never begins an approval held for /try's Pay step, a line of a signed batch, a blocked one, one held for its confirmation or one still in its cancel window; a windowed approval whose confirmation was never recorded is held, fail closed. Still stuck: tried again after 1 minute, doubling, at most hourly. When nothing is left to wait for, the object takes its alarm back. | 1 | stand-in: `test/cloud-engine-resume.test.ts` (stuck `APPROVED` and `EXECUTING` paid once, adoption with no second create, resume racing retry and approve, every exclusion, the object's alarm after a restart, the backoff); `test/approval-resilience.test.ts` "7. …". Real Durable Object: `test/cloud-engine-resume-workerd.test.ts` (`npm run test:d1`): in local workerd the object dies (`ctx.abort`) with a stuck `EXECUTING` and a stuck `APPROVED` payment; after the restart the alarm is armed, workerd fires it, and each is paid once; a healthy engine keeps no alarm. That run found that the stand-in bank was saved only after a payment, which made a resume refuse on the EUR floor; the bank is now kept as it acts (`src/engine/standInBank.ts` `keptAsItActs`). | holds |
| 7c | **The rail times out** (Airwallex accepted, the answer was lost) | Run live on 2 December (see proof). The payout row is written `SUBMITTING` before the call (`writeRow` in `src/executors/invoicePayment.ts`). An ambiguous answer is looked up by request id and adopted only if it is exactly this payout (`submitTransfer` and `createOrAdopt`). A repeat is never sent under a new id. The request id is derived from the company key and the bill (`src/payouts/requestId.ts`). | 1 | stand-in: [docs/zero-trust.md](../zero-trust.md) row `rail-fails-after-accepting` (answer lost, request never arrived, runner died after acceptance). Live sandbox: [2026-12-02-airwallex-lost-answer.md](../runs/2026-12-02-airwallex-lost-answer.md), Airwallex accepted a EUR 1.00 transfer whose answer was kept from Purser; the retry adopted it by request id, sent no second create, and one transfer was paid. And [2026-11-20-airwallex-replay.md](../runs/2026-11-20-airwallex-replay.md), 9 of 9 repeats refused by Airwallex | holds |
| 8 | The terms changed by **one cent** in between | If the request names other terms than the stored ones, it gets `REFUSED_TERMS_NOT_ON_SCREEN` (`approve` in `src/engine/host.ts`). If the stored terms no longer hash to their hash, it gets `terms_tampered` (`processAssertion`). If the old signature is sent with the new hash, it does not verify. If the terms change after approval, the executor hashes the terms again and checks the stored passkey signature again before anything moves (`beginExecution` in `src/policy/approvals.ts`), and the proposal is blocked with the tamper alarm. | 0 | stand-in: `test/approval-resilience.test.ts` "8. …" (both); `test/engine-host.test.ts` "reads and checks the upload, …, refuses a signature over other terms, and pays on the right one"; `test/approved-blocked.test.ts` "when its terms were changed after the passkey signed them …"; `test/execution-signature.test.ts` "refuses a genuine signature over other terms …" | holds |
| 9 | Is the approval **single-use**? | Yes. See the next section. | 1 | stand-in: `test/approval-resilience.test.ts` "5 and 9 …" (three tests) and the tests for 2 | holds |
| 10 | **The bank debited the money but Purser's record missed it** (a crash between Airwallex accepting and the row being written, a lost webhook, a misread status) | **The bill cannot be paid a second time meanwhile.** The `SUBMITTING` row counts as a live payout: the planner's duplicate guard refuses the bill (`livePayoutOfBill` in `src/agents/euroBill.ts`), the unique index `one_live_transfer_per_invoice` and the trigger `one_live_transfer_per_bill` refuse a second row (`src/db/schema.sql`), and the invoice is never offered for payment again while that payout may be live (`syncPayments` in `src/ap/pay.ts`). A re-plan from a restored ledger gets the same derived request id, and Airwallex refuses it. **How Purser finds out:** (a) the runner's restart or a retry looks the request id up and adopts the transfer (`src/executors/invoicePayment.ts`); (b) Airwallex's webhook for that transfer is matched by transfer id and, failing that, by its `request_id`: one naming a `SUBMITTING` row of an invoice or supplier payment only asks (`transfer.adopt_requested`, `src/policy/airwallexEvents.ts`), and the runner then reads Airwallex by that request id and adopts the transfer only if it is exactly this payout under the signed terms and the one the webhook named, by a compare-and-set on the row (`src/payouts/webhookAdopt.ts`), after each webhook and each hourly reconciliation (`src/cli/relay.ts`). A transfer that is not this payout is refused once (`transfer.adopt_refused`), raises the /health alarm and waits for a person; a request id Purser does not hold is still flagged "a payout Purser did not make"; (c) the hourly reconciliation (first run a minute after start) looks up every `SUBMITTING` row by request id and raises a difference (`src/finance/reconcile.ts`). Whoever adopts first, `transfer.adopted` is written once. The CFO's `--close-unsent` refuses while Airwallex holds a transfer under the id. **Lost webhook:** webhooks only prompt; every unfinished payout is read again at Airwallex on each sync (`src/payouts/follow.ts`). **Misread status:** status always comes from reading Airwallex's object, never from the webhook body. **How long:** runner, within seconds of the webhook, else at its next start or within the hour. **Purser Cloud:** the engine's resume, on the object's alarm after the restart, looks the request id up and adopts the transfer (case 7b). The Cloud receives no Airwallex transfer webhook for a company, so instead the object's alarm runs the engine's reconciliation hourly while a payout at Airwallex is `SUBMITTING` or was `PAID` within 7 days (`src/payouts/reconcileOpen.ts`, from `cloud/src/engine/object.ts`). It reads only (two GETs) and adopts a `SUBMITTING` row through the runner's adoption (`adoptByRequestId` in `src/payouts/webhookAdopt.ts`: the same compare-and-set, once, a mismatch refused and flagged). The simulated bank is never read. | 1. A second payment could only happen if a person closes the row with `--close-unsent` (30 quiet minutes, then Airwallex's lookup finds nothing) while Airwallex holds a transfer it does not yet list. The reconciliation then looks that closed row up for 7 days and raises a difference. 2. In Purser Cloud the row is closed without a person, after the signed time and two empty look-ups an hour apart. A second payment would need Airwallex to list the transfer neither then, nor when the bill is planned again, nor right before the new payment is sent. | stand-in: `test/approval-resilience.test.ts` "10. …"; `test/approval-resilience-webhook-reconcile.test.ts` "D. …" (adopted once across replays and a resume; both races with the executor; a mismatch and a wrongly named id refused; unknown and closed ids stay flagged; nothing found yet stays due) and "D for a supplier payment …"; `test/cloud-engine-resume.test.ts`; `test/cloud-engine-reconcile.test.ts` "D: …", "D, raced …", "D, a mismatch …"; `test/close-unsent.test.ts`; `test/airwallex-events.test.ts`; `test/chaos-kill.test.ts` at `transfer:after-create` | holds |
| 11 | **Purser has it PAID, but the bank returned it later** (FAILED or CANCELLED after PAID) | A `payout.transfer.failed` or `.cancelled` webhook only asks for the payout to be read again (`src/policy/airwallexEvents.ts`). **If that webhook is lost**, the hourly reconciliation, which compares every transfer's status with Airwallex's, writes the same `transfer.recheck_requested` row (`src/finance/reconcile.ts`). Either way the row is written once while one is due, so the webhook and the reconciliation together ask once. The next follow-up reads Airwallex and records `transfer.returned_after_paid`: the invoice goes back to a person, the books take the payment back, and nothing is sent again under that approval (`src/payouts/follow.ts`; `src/executors/replaceFailed.ts`). A failure before PAID can be replaced once, only with `KIT11_REPLACE_FAILED_PAYOUT=on`, under a derived request id, within 7 days; not in the Cloud. In Purser Cloud the same comparison (`src/finance/reconcileTransfers.ts`) runs on the engine object's hourly alarm for payouts at Airwallex `PAID` within 7 days, and writes the same `transfer.recheck_requested` row once; the follow-up in the same run records the return. | 0 (the money came back, less Airwallex's fee); never sent twice | stand-in: `test/approval-resilience.test.ts` "11. …"; `test/approval-resilience-webhook-reconcile.test.ts` "E. …" (one recheck across repeated reconciliations, one return, retry and Face ID pay nothing; webhook and reconciliation in either order); `test/cloud-engine-reconcile.test.ts` "E: …"; `test/payout-returned.test.ts`; `test/replace-failed-payout.test.ts`. Live sandbox: `docs/runs/2026-11-17-airwallex-late-failure.json` (failures made with the sandbox's simulation endpoint; a GET stood in for the webhook) | holds (runner and Cloud, within the hour without the webhook) |

## How the approval is spent once (case 9)

In order, for a passkey approval (`src/passkey/process.ts processAssertion`, `src/policy/approvals.ts decide`):

1. **The signature is looked up by its own hash first.** `assertion_sha256` is SHA-256 over the client data,
   authenticator data and signature (`assertionSha256` in `src/passkey/storedSignature.ts`). If it is already stored, the answer
   reports what came of it, and nothing runs (`processAssertion` in `src/passkey/process.ts`).
2. **A decided proposal is not decided again.** `APPROVED`, `EXECUTING`, `EXECUTED` and `FAILED` answer `already`
   (`processAssertion`).
3. **The signature is verified** over the challenge of the stored terms' hash, with user verification, the pinned
   origin and RP id, and a counter that may not go backwards (`verifyApprovalSignature` in `src/passkey/webauthn.ts`).
4. **One IMMEDIATE transaction** (`processAssertion`) does all of the following:
   - the guarded status change: `UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'`,
     which must change exactly one row (`transition` in `src/policy/approvals.ts`);
   - `INSERT INTO approvals`, where `approvals.proposal_id` is `UNIQUE` (`src/db/schema.sql`);
   - `INSERT INTO passkey_assertions`, where `assertion_sha256` is the `PRIMARY KEY`.

   If any step fails, nothing is stored and the submission is refused.
5. **Execution has its own compare-and-set.** `APPROVED` → `EXECUTING` happens inside the execution guard's transaction,
   after the terms are hashed again and the stored signature is checked again (`beginExecution` in `src/policy/approvals.ts`). Each outside call
   is a step in `money_steps`: `STARTED` with its idempotency key before the call, `DONE` after it (`step` in `src/policy/saga.ts`).
6. **The payout is idempotent at the bank too.** `transfers.request_id` is the `PRIMARY KEY`, and one live payout is
   allowed per invoice and per bill (`one_live_transfer_per_invoice` and `one_live_transfer_per_bill` in `src/db/schema.sql`). The request id is derived from the company key and
   the bill (`src/payouts/requestId.ts`). Airwallex refused every repeat under a known request id in the live sandbox
   run.

## Open items (proposed, not changed this week)

Each one fails safe: nothing is paid twice. What is still open is named in its item.

- **A. Closed on 2 December: Purser Cloud's engine resumes after a crash** (cases 3, 7b, 10). The object arms its alarm
  before every action that may pay, and when it starts with something stuck. The alarm runs `resumeInterrupted` on the
  engine's rails inside its action queue, so a stuck `APPROVED` or `EXECUTING` proposal is finished exactly once. /try
  approvals held for Pay, cancel windows, holds and blocked approvals are left alone, and a windowed approval whose
  confirmation was lost is held. Proof: `test/cloud-engine-resume.test.ts`, and against a real Durable Object in local
  workerd `test/cloud-engine-resume-workerd.test.ts` (`npm run test:d1`): stuck `APPROVED` and `EXECUTING` payments paid
  once by the real alarm after a restart, and no alarm left on a healthy engine. That run found and fixed a stand-in bank
  that forgot what it did when the object died mid-payment.
- **B. Fixed (2 December): the approval pages say where a payment stands when the answer is lost** (case 2).
  - **Purser Cloud's console.** When no answer arrives, or a gateway answers 5xx, it says "The answer to your approval did not arrive." It then reads the proposal again up to four times (1, 2 and 4 s apart) and says where the payment stands: still waiting (approving again is safe), approved, being paid, paid, stopped at the bank, expired or rejected. It never shows the browser's "Failed to fetch".
  - **A second tap.** Its `already` answer shows as a calm status with the same check, not a red refusal (`cloud/src/approvalAnswer.ts`, `cloud/src/console.ts` approve()).
  - **The phone pages.** They no longer say "Nothing was approved" on a network error. They read what the runner last synced (`/api/approvals`, `/api/snapshot`) up to five times and say the same (`src/approve/client.ts` afterNoTicket). The phone cannot see the relay's queue, so "still waiting" says that a queued signature is handled at the runner's next sync.
  - **Integrity record.** Both pages are pinned by `docs/evidence/approval-page.json`, regenerated with `npm run approval-page-record`. `npm run verify-approval-page -- <url>` compares a page someone fetches with it. For Purser Cloud's console and approval screen it takes out the values a deployment sets in the config tag (address, RP id, mail domain, trial, sign-in providers, demo company, alerts) and prints each under "set by this deployment, not compared". A key it does not know, or a value of the wrong shape, fails the page. No run against the live pages is recorded here.
  - **Proof.** `test/approval-lost-answer.test.ts` runs the real cloud and engine: the answer lost after payment, a second tap, the request never arriving, and Purser unreachable. `test/approve-client-pages.test.ts` covers the phone pages.
- **D. Closed on the runner (2 December).** A `payout.transfer.*` webhook is matched on `request_id` as well. When it
  names a `SUBMITTING` row, it records a look-up (`transfer.adopt_requested`); the runner then reads Airwallex by that
  request id and adopts the transfer only if it is exactly this payout under the signed terms and the one the webhook
  named, by a compare-and-set on the row (`src/payouts/webhookAdopt.ts`). It never adopts from the webhook body, and it
  adopts once whoever gets there first; a mismatch is refused once and raises the /health alarm. Still open: replacement
  and batch-line rows are only flagged. Purser Cloud has no per-company Airwallex webhook path; instead its engine object
  reconciles payouts at Airwallex hourly and adopts a `SUBMITTING` one through the same adoption
  (`src/payouts/reconcileOpen.ts`). Once the bank has a transfer, an error in Purser (a status read, the fee, the
  settle step) no longer ends the payment as `FAILED` (`src/payouts/atBank.ts`); in the sandbox, which does not settle by itself, that
  settle step alone is run again on that transfer, also for one an earlier version left (`src/executors/settleLeft.ts`, Purser Cloud only; the runner finishes one left `EXECUTING` at its next start). One that a lost answer left `FAILED` is
  adopted, stays `FAILED`, and is followed like any other (`src/payouts/follow.ts`): booked once the bank has it `PAID`,
  after the stored terms and the approval hash are checked again; handed to a person when the bank did not pay it; never
  sent again. The hourly alarm stays on while such a payout is under way, unless it was flagged for a person.
  One the bank does not have ends too. In its signed time the payment may be tried again: it is looked up first, and sent
  under the same request id only when nothing is there. Past it, Purser Cloud closes the row as never sent after two strict
  look-ups at least an hour apart found nothing (`src/payouts/neverSent.ts`); a look-up that fails counts for nothing, a
  payment still `EXECUTING` is never closed. Paying the bill then takes a new request id and a new signature. The closed row
  is looked up hourly for 7 days, and before its bill is planned and before anything of it is sent; a transfer found there
  is flagged, and the bill goes to a person. A new supplier whose create got no answer may be tried again in its signed
  time as well (the beneficiary is looked up first), and is closed past it. The lines of a batch that ended before it was
  submitted are closed with it, past its signed time: its draft at Airwallex is looked up, also when its id never reached
  Purser, and deleted while it is one; a batch Airwallex never made is closed after two such look-ups
  (`src/executors/batchDrafts.ts`). Proof: `test/payout-never-sent.test.ts`; `test/batch-drafts-left.test.ts`; `test/approval-resilience-webhook-reconcile.test.ts` "D. …"; `test/cloud-engine-reconcile.test.ts`.
- **E. Closed on the runner (2 December).** The reconciliation that finds a payout `PAID` in the ledger and `FAILED`
  or `CANCELLED` at Airwallex writes the same `transfer.recheck_requested` row the webhook writes, once
  (`src/finance/reconcile.ts`); the next follow-up records the return without a person. Nothing is sent again. Purser
  Cloud's engine runs the same comparison hourly for payouts at Airwallex `PAID` within 7 days, on its object's alarm, and
  writes the row once (`src/payouts/reconcileOpen.ts`). Proof: `test/approval-resilience-webhook-reconcile.test.ts` "E. …"; `test/cloud-engine-reconcile.test.ts` "E: …".
- **F. Closed in Purser Cloud (22 December): the company closes while a signed payment waits.** The cancel window's alarm
  would have paid it after the close when the approval keys were not dropped yet (the engine was away, or a legal hold
  came right after). Whether the company is open is now asked in the cloud's database on every call of its engine, in
  the object's alarm (before a window is paid and before anything is resumed) and at the rail right before each create
  (`cloud/src/engine/closedCompany.ts`). A closed company's engine only drops the approval keys, wipes, and looks up
  payouts already at Airwallex; a company whose row cannot be read is not open. Proof: `test/cloud-engine-reconcile.test.ts`
  "a closed company's Durable Object" and `test/company-closed-engine.test.ts`.
- **G. Closed in Purser Cloud (22 December): one failed read could end a signed payment without a word.** The alarm
  dropped a payment whose cancel window was over before the engine had taken it in. The row now stays until the engine
  answers and could begin (the bank's balance was read): moved on by a minute, doubling, at most hourly, until the terms
  expire, and each failure is logged (`engine_window_not_handed_over`). One a check refused is not asked again: it is
  shown as blocked, for a person.
  And a read of the company's row that fails is asked again at once, up to twice, before the payment is refused at the
  rail (`askedAgain` in `cloud/src/engine/closedCompany.ts`). Still not readable: nothing is sent, and what is said later
  is that Purser held it, not that Airwallex refused it. Proof: `test/cloud-engine-object.test.ts` "a payment whose
  cancel window ended …" and `test/company-closed-engine.test.ts` "one read of the company's row that fails …".

## Run it

```bash
npx vitest run test/approval-resilience.test.ts test/approval-resilience-webhook-reconcile.test.ts test/cloud-engine-resume.test.ts test/cloud-engine-reconcile.test.ts test/approval-lost-answer.test.ts
npm run test:d1   # includes the resume in a real Durable Object (local workerd)
```

13 tests, offline: the real engine and assertion path, the stand-in bank and a software passkey. No network, no keys,
no real money.
