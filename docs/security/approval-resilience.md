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
- **Where it is not finished:** Purser Cloud's engine does not resume a payment by itself if the server dies between
  storing the approval and finishing the payment. When that happens, the payment is stuck and nothing is paid. No money
  is paid twice. This is open item A.

## Every case

Labels:

- **stand-in:** an offline test with the stand-in bank and a software passkey, running the real engine or executor.
- **live sandbox:** a committed run record against `api.sandbox.airwallex.com`.

"Money" means how many times the supplier is paid.

| # | Scenario | What Purser does (file:line) | Money | Proof | Status |
|---|---|---|---|---|---|
| 1 | The connection drops **before** the signed assertion reaches the server | Nothing reaches the engine, so the proposal stays `PENDING_APPROVAL`. The Cloud console shows the fetch error and enables the button again (`cloud/src/console.ts:1104-1106`). The CFO signs again and the payment is approved once. If the first signature turns up later, it gets the answer `already EXECUTED` (`src/passkey/process.ts:131`). | 1 | stand-in: `test/approval-resilience.test.ts` "1. the connection drops before the signature reaches the server" | holds |
| 2 | The connection drops **after** the server accepted, so the CFO does not know it went through. The CFO taps Approve again or reloads. | The same body sent again matches a stored signature hash and gets the answer "this signature was already handled: P-… is EXECUTED" (`src/passkey/process.ts:117-125`). A new Face ID finds the proposal decided and gets the answer `already` (`process.ts:87,131`). The engine pays only on `approved` (`src/engine/host.ts:1006,1023`). If the payment failed at the bank, tapping again pays nothing, and `POST …/retry` pays once. In Purser Cloud the confirmation of what was signed also goes to the company's alert targets (`cloud/src/engine/routes.ts:348`), so the CFO hears of it on a second channel when one is set. | 1 | stand-in: `test/approval-resilience.test.ts` "2. …" (both tests), `test/engine-host.test.ts` "two approvals at once run one after the other and make one transfer", `test/passkey-resend-and-rejection.test.ts` | holds; the pages say where it stands (`test/approval-lost-answer.test.ts`, `test/approve-client-pages.test.ts`) |
| 3 | The CFO closes the tab **during** signing, or **right after** it | During signing, the WebAuthn ceremony is aborted and no assertion exists, so nothing happens. Right after signing, the request either never left (case 1) or left (case 2). On the phone and relay path the relay queues the signature (202) and the runner handles it whether or not the phone is still open (`src/approve/client.ts:1350`). In Purser Cloud, if the platform cancelled the engine call between storing the approval and paying, that is case 7 in the Cloud. We have not checked whether Cloudflare cancels an in-flight Durable Object call when the client disconnects. | 0 or 1 | the server states: tests for 1, 2 and 7. The browser itself is not tested here. | holds (Cloud: open A) |
| 4a | Page left open too long: **the proposal expired** | An invoice payment expires 20 minutes after it is filed (`src/config/policy.ts:49`), plus the CFO's cancel window when one is set. It never expires later than its FX quote's `valid_to` minus 30 s (`src/policy/treasury.ts:77-80`, `src/config/policy.ts:44`). A signature that arrives later is recorded as `approval.too_late` and approves nothing (`src/passkey/process.ts:185-188`, `src/policy/approvals.ts:197-202`). The phone page will not start a signature within 3 s of expiry (`src/approve/client.ts:1417`). | 0 | stand-in: `test/engine-host.test.ts` "an expired proposal answers in the engine's own words, as before"; `test/passkey.test.ts` "records a valid signature that arrives after expiry as too late, and approves nothing"; `test/invoice-proposal-ttl.test.ts` | holds |
| 4b | Approved in time, but **executed after expiry** (runner offline, cancel window) | The execution guard voids it (`src/policy/approvals.ts:432-439`). | 0 | stand-in: `test/resume-approved.test.ts` "lets the executor refuse it once the proposal has expired: nothing runs"; `test/adversarial.test.ts` | holds |
| 4c | **FX quote expired** at execution | The approval is voided before Airwallex is called. If Airwallex itself answers `expired_quote`, the proposal is closed as `NEEDS_REAPPROVAL` (`src/executors/invoicePayment.ts:196`). | 0 | stand-in: `test/euroBill.test.ts` "F1: an expired quote voids the approval before Airwallex is called" | holds |
| 4d | **Session expired** while the page was open (Cloud) | The approve route needs a signed-in session (`cloud/src/engine/routes.ts:331`). The answer is 401, the console signs out (`cloud/src/console.ts:498`), and nothing is stored. The CFO signs in and signs again. | 0 | stand-in: `test/cloud-engine-routes-unit.test.ts` "approve: a session only; …" | holds |
| 5 | **Double tap**, two tabs, two devices at once | The console disables the button while it works (`console.ts:1104`). The engine runs one action at a time (`src/engine/host.ts:382`), so the second approval finds `EXECUTED`. Without that queue, the guarded transition still allows only one: `UPDATE … WHERE status = 'PENDING_APPROVAL'` must change exactly one row (`src/policy/approvals.ts:71-75,187`), inside an IMMEDIATE transaction (`process.ts:179-216`). The second submission is refused with "P-… is APPROVED, not waiting for approval", and only one approval row and one stored signature exist. Two different people under four eyes is the designed second signature, not a race. | 1 | stand-in: `test/engine-host.test.ts` "two approvals at once …"; `test/approval-resilience.test.ts` "5 and 9 … two tabs or two devices …" and "the same signature twice at once …" | holds |
| 6 | **Replay** of a captured signed assertion | For the same proposal, the signature hash is already stored and the answer is `already`. For another proposal: the challenge is SHA-256("purser/approve/v1" ‖ terms hash) (`src/lib/challengeDomain.ts:77-79`), the terms carry the proposal id and expiry, and `terms_sha256` is `UNIQUE` (`src/db/schema.sql:141`). So the signature fails with "This signature is over other terms than the ones on screen". A sign-in signature never verifies as an approval (domain tags), and a counter that goes backwards is refused. A signature that was captured before it was ever submitted approves exactly the terms the CFO signed, which is what the CFO did. | 0 extra | stand-in: `test/approval-resilience.test.ts` "6. …"; `test/passkey.test.ts` "refuses a signature over another proposal's terms", "refuses a counter that goes backwards (a cloned key)"; `test/challenge-domain.test.ts` | holds |
| 7a | **Runner** crash after the approval, before or during execution | At start, `resumeInterrupted` runs every `EXECUTING` action again from its last `DONE` step. A `STARTED` step is first looked up at the outside service by its key. An `APPROVED` action that never started is run once, with every check (`src/policy/saga.ts:84-120`, called at `src/cli/relay.ts:288`). | 1 | stand-in: `test/chaos-kill.test.ts` (process SIGKILLed at 9 points of a euro invoice: "resumes, converts once, pays once, reconciles"); `test/resume-approved.test.ts` "runs the approved action once" | holds |
| 7b | **Purser Cloud engine** crash (deploy, eviction) after the approval, before or during execution | Nothing resumes it. Retry runs only `FAILED`, blocked or window-due proposals (`src/engine/host.ts:1073`). The Durable Object's alarm only pays cancel windows (`cloud/src/engine/object.ts:69-81`). The proposal stays `APPROVED` or `EXECUTING`, a new Face ID gets the answer `already`, and retry answers `nothing_to_retry`. Nothing is paid twice. If the crash came after the bank accepted the transfer, that is case 10. | 0 (stuck) | stand-in: `test/approval-resilience.test.ts` "7. …" (both). The same tests show that the runner's `resumeInterrupted` on the engine's rails pays it once. | **open A** |
| 7c | **The rail times out** (Airwallex accepted, the answer was lost) | Run live on 2 December (see proof). The payout row is written `SUBMITTING` before the call (`src/executors/invoicePayment.ts:294`). An ambiguous answer is looked up by request id and adopted only if it is exactly this payout (`invoicePayment.ts:266-278,355-361`). A repeat is never sent under a new id. The request id is derived from the company key and the bill (`src/payouts/requestId.ts`). | 1 | stand-in: [docs/zero-trust.md](../zero-trust.md) row `rail-fails-after-accepting` (answer lost, request never arrived, runner died after acceptance). Live sandbox: [2026-12-02-airwallex-lost-answer.md](../runs/2026-12-02-airwallex-lost-answer.md), Airwallex accepted a EUR 1.00 transfer whose answer was kept from Purser; the retry adopted it by request id, sent no second create, and one transfer was paid. And [2026-11-20-airwallex-replay.md](../runs/2026-11-20-airwallex-replay.md), 9 of 9 repeats refused by Airwallex | holds |
| 8 | The terms changed by **one cent** in between | If the request names other terms than the stored ones, it gets `REFUSED_TERMS_NOT_ON_SCREEN` (`src/engine/host.ts:985`). If the stored terms no longer hash to their hash, it gets `terms_tampered` (`process.ts:134-140`). If the old signature is sent with the new hash, it does not verify. If the terms change after approval, the executor hashes the terms again and checks the stored passkey signature again before anything moves (`src/policy/approvals.ts:510-524`), and the proposal is blocked with the tamper alarm. | 0 | stand-in: `test/approval-resilience.test.ts` "8. …" (both); `test/engine-host.test.ts` "reads and checks the upload, …, refuses a signature over other terms, and pays on the right one"; `test/approved-blocked.test.ts` "when its terms were changed after the passkey signed them …"; `test/execution-signature.test.ts` "refuses a genuine signature over other terms …" | holds |
| 9 | Is the approval **single-use**? | Yes. See the next section. | 1 | stand-in: `test/approval-resilience.test.ts` "5 and 9 …" (three tests) and the tests for 2 | holds |
| 10 | **The bank debited the money but Purser's record missed it** (a crash between Airwallex accepting and the row being written, a lost webhook, a misread status) | **The bill cannot be paid a second time meanwhile.** The `SUBMITTING` row counts as a live payout: the planner's duplicate guard refuses the bill (`src/agents/euroBill.ts:205-207`), the unique index `one_live_transfer_per_invoice` and the trigger `one_live_transfer_per_bill` refuse a second row (`src/db/schema.sql:404,411`), and the invoice is never offered for payment again while that payout may be live (`src/ap/pay.ts:327`). A re-plan from a restored ledger gets the same derived request id, and Airwallex refuses it. **How Purser finds out:** (a) the runner's restart or a retry looks the request id up and adopts the transfer (`invoicePayment.ts:271-278`); (b) the hourly reconciliation (first run a minute after start, `src/cli/relay.ts:225-228`) looks up every `SUBMITTING` row by request id and raises a difference (`src/finance/reconcile.ts:82-104`); (c) Airwallex's webhook for that transfer is matched by transfer id, so it is flagged "a payout Purser did not make", which is an alarm on /health for a day (`src/policy/airwallexEvents.ts:101`). It does not adopt. The CFO's `--close-unsent` refuses while Airwallex holds a transfer under the id. **Lost webhook:** webhooks only prompt. Every unfinished payout is read again at Airwallex on each sync (`src/payouts/follow.ts:70-72`). **Misread status:** status always comes from reading Airwallex's object, never from the webhook body. The opt-in replacement re-reads the first transfer and sends only if it is `CANCELLED` with a failure type and is exactly this payout (`src/executors/replaceFailed.ts:169-177`). **How long:** runner, at its next start or within the hour. Purser Cloud has no reconciliation or resume in the engine, so the proposal reads `EXECUTING` until a person acts (open A). | 1. A second payment could only happen if a person closes the row with `--close-unsent` (30 quiet minutes, then Airwallex's lookup finds nothing) while Airwallex holds a transfer it does not yet list. The reconciliation then looks that closed row up for 7 days and raises a difference. | stand-in: `test/approval-resilience.test.ts` "10. …" (crash right after the bank made the transfer: re-plan refused, second row refused, webhook flagged, reconciliation difference, close refused, resume adopts, one transfer); `test/close-unsent.test.ts` "refuses when Airwallex holds a transfer under the request_id …", "a row it closed stays in the reconciliation …"; `test/airwallex-events.test.ts` "confirms a payout and a conversion Purser made, and flags ones it did not make"; `test/chaos-kill.test.ts` at `transfer:after-create` | holds on the runner; Cloud: **open A**, **open D** |
| 11 | **Purser has it PAID, but the bank returned it later** (FAILED or CANCELLED after PAID) | A `payout.transfer.failed` or `.cancelled` webhook only asks for the payout to be read again (`src/policy/airwallexEvents.ts:106`). The next follow-up reads Airwallex and records `transfer.returned_after_paid`. The invoice goes back to a person, the books take the payment back, and nothing is sent again under that approval (`src/payouts/follow.ts:76-87`; `replaceFailed.ts:173`). A failure before PAID can be replaced once, only with `KIT11_REPLACE_FAILED_PAYOUT=on`, under a derived request id, within 7 days. That is not available in the Cloud. **If that webhook is lost**, a `PAID` payout is not read again, so the ledger stays `PAID`. The hourly reconciliation compares every transfer's status and raises a difference (`reconcile.ts:72-80`), but it does not ask for the re-read, so a person acts (open E). | 0 (the money came back, less Airwallex's fee); never sent twice | stand-in: `test/approval-resilience.test.ts` "11. …"; `test/payout-returned.test.ts` (e.g. "a payout.transfer.failed webhook only asks; …", "nothing is sent again under the old approval …"); `test/replace-failed-payout.test.ts`. Live sandbox: `docs/runs/2026-11-17-airwallex-late-failure.json` (failures made with the sandbox's simulation endpoint; a GET stood in for the webhook) | holds for money; **open E** for speed |

## How the approval is spent once (case 9)

In order, for a passkey approval (`src/passkey/process.ts processAssertion`, `src/policy/approvals.ts decide`):

1. **The signature is looked up by its own hash first.** `assertion_sha256` is SHA-256 over the client data,
   authenticator data and signature (`src/passkey/storedSignature.ts:75-77`). If it is already stored, the answer
   reports what came of it, and nothing runs (`process.ts:117-125`).
2. **A decided proposal is not decided again.** `APPROVED`, `EXECUTING`, `EXECUTED` and `FAILED` answer `already`
   (`process.ts:87,131`).
3. **The signature is verified** over the challenge of the stored terms' hash, with user verification, the pinned
   origin and RP id, and a counter that may not go backwards (`src/passkey/webauthn.ts:59-90`).
4. **One IMMEDIATE transaction** (`process.ts:179-216`) does all of the following:
   - the guarded status change: `UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'`,
     which must change exactly one row (`approvals.ts:71-75`);
   - `INSERT INTO approvals`, where `approvals.proposal_id` is `UNIQUE` (`src/db/schema.sql:188-190`);
   - `INSERT INTO passkey_assertions`, where `assertion_sha256` is the `PRIMARY KEY` (`schema.sql:245-246`).

   If any step fails, nothing is stored and the submission is refused.
5. **Execution has its own compare-and-set.** `APPROVED` → `EXECUTING` happens inside the execution guard's transaction,
   after the terms are hashed again and the stored signature is checked again (`approvals.ts:503-536`). Each outside call
   is a step in `money_steps`: `STARTED` with its idempotency key before the call, `DONE` after it (`src/policy/saga.ts:50-63`).
6. **The payout is idempotent at the bank too.** `transfers.request_id` is the `PRIMARY KEY`, and one live payout is
   allowed per invoice and per bill (`schema.sql:387-389,404,411`). The request id is derived from the company key and
   the bill (`src/payouts/requestId.ts`). Airwallex refused every repeat under a known request id in the live sandbox
   run.

## Open items (proposed, not changed this week)

The site is being judged this week, so these are written up rather than changed. Each one fails safe: nothing is paid
twice. The worst outcome is a payment that is stuck or late.

- **A. Purser Cloud's engine resumes nothing after a crash** (cases 3, 7b, 10). *Proposed fix:* when the company's
  object starts (and from its alarm), run `resumeInterrupted(db, (d, id) => execute(d, id, undefined, undefined, rails))`
  inside the engine's action queue, as the runner does at its start. The test for case 7 already shows that this call
  pays a stuck `APPROVED` and a stuck `EXECUTING` proposal once on the engine's rails. Not done today for three reasons:
  it changes when money moves in the live Cloud; a `/try` approval held on purpose for its Pay step (`hold: true`, also
  `APPROVED`) must be excluded; and every payment path in the object must run inside `act()`, so that `EXECUTING` really
  means "died".
- **B. Fixed (2 December): the approval pages say where a payment stands when the answer is lost** (case 2).
  - **Purser Cloud's console.** When no answer arrives, or a gateway answers 5xx, it says "The answer to your approval did not arrive." It then reads the proposal again up to four times (1, 2 and 4 s apart) and says where the payment stands: still waiting (approving again is safe), approved, being paid, paid, stopped at the bank, expired or rejected. It never shows the browser's "Failed to fetch".
  - **A second tap.** Its `already` answer shows as a calm status with the same check, not a red refusal (`cloud/src/approvalAnswer.ts`, `cloud/src/console.ts` approve()).
  - **The phone pages.** They no longer say "Nothing was approved" on a network error. They read what the runner last synced (`/api/approvals`, `/api/snapshot`) up to five times and say the same (`src/approve/client.ts` afterNoTicket). The phone cannot see the relay's queue, so "still waiting" says that a queued signature is handled at the runner's next sync.
  - **Integrity record.** Both pages are pinned by `docs/evidence/approval-page.json`, regenerated with `npm run approval-page-record`. The live pages match it from the next deploy.
  - **Proof.** `test/approval-lost-answer.test.ts` runs the real cloud and engine: the answer lost after payment, a second tap, the request never arriving, and Purser unreachable. `test/approve-client-pages.test.ts` covers the phone pages.
- **D. A webhook for a transfer whose id Purser did not record is only flagged** (case 10). Airwallex's event carries
  the transfer's `request_id`. *Proposed fix:* match a `payout.transfer.*` event on `request_id` as well. When it finds
  a `SUBMITTING` row, record that a lookup is due, so the next resume or retry adopts it. It would still never adopt
  from the webhook body.
- **E. A late failure whose webhook was lost waits for a person** (case 11). *Proposed fix:* when the reconciliation
  finds a payout the ledger has as `PAID` that Airwallex has as `FAILED` or `CANCELLED`, it writes the same
  `transfer.recheck_requested` row that the webhook writes, so the next follow-up records the return.

## Run it

```bash
npx vitest run test/approval-resilience.test.ts
```

13 tests, offline: the real engine and assertion path, the stand-in bank and a software passkey. No network, no keys,
no real money.
