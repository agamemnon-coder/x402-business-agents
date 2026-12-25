<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Formal models of the payment and approval state machines (TLA+, TLC)

**TLA+ models of paying an invoice over Airwallex and of approving and executing it under hybrid passkeys, notaries and key transparency, checked by TLC in every interleaving within stated bounds, and what they leave out.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![TLA+ model: 3,725,769 distinct states, 0 errors](https://img.shields.io/badge/TLA%2B_model-3%2C725%2C769_states%2C_0_errors-007f78?style=flat-square&labelColor=0b1c2c)](#result)&nbsp;[![4 invariants and 3 temporal properties hold](https://img.shields.io/badge/checked-4_invariants_%C2%B7_3_properties-007f78?style=flat-square&labelColor=0b1c2c)](#the-properties)&nbsp;[![Planted bugs: 4 of 4 caught](https://img.shields.io/badge/planted_bugs-4_of_4_caught-007f78?style=flat-square&labelColor=0b1c2c)](#planted-bugs-the-model-can-fail)&nbsp;[![Approval model: 9 properties hold; 13 of 13 controls removed are caught](https://img.shields.io/badge/approval_model-13_of_13_controls_removed_caught-007f78?style=flat-square&labelColor=0b1c2c)](#the-approval-model-4-december-2026)&nbsp;[![TLC 2.19 from tlaplus v1.7.4, its SHA-256 pinned in scripts/formal.sh](https://img.shields.io/badge/TLC-2.19_%C2%B7_tlaplus_v1.7.4%2C_SHA--256_pinned-007f78?style=flat-square&labelColor=0b1c2c)](../../scripts/formal.sh)

[Result](#result) · [Properties](#the-properties) · [Actions and code](#each-action-and-the-code-it-models) · [What it leaves out](#what-the-model-leaves-out-and-its-assumptions) · [Planted bugs](#planted-bugs-the-model-can-fail) · [Approval model](#the-approval-model-4-december-2026) · [Run it](#run-it)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/evidence-formal-model-dark.svg"><img src="../assets/pages/evidence-formal-model-light.svg" alt="The formal models: the spec formal/PurserPayment.tla and its bound; TLC walks every state, 3,725,769 distinct states, no error; four invariants and three properties must hold; four planted bugs must be caught; and the approval model formal/PurserApproval.tla: 9 properties hold, 13 of 13 controls removed are caught, 376 vectors replayed against the real guard (animated)" width="100%"></picture>

A model of how Purser pays an invoice over Airwallex, checked exhaustively by TLC for a stated bound. Run on
19 November 2026 on a Linux machine, offline after the download of the model checker; run again on 4 December 2026 on
commit `282975a1` (the figures below; [the run's log](../runs/2026-12-04-formal/formal.log), each TLC log beside it).
`npm run formal` runs it again.

**The model is an abstraction of the code, not the code.**

- TLC checks the model. It does not read TypeScript. A bug in the code that the model leaves out is not found here.
- [The table below](#each-action-and-the-code-it-models) names the function each action stands for, so a reader can
  check the model against the code line by line.
- The chaos tests ([chaos-money.md](chaos-money.md)) run the real executor against the same five invariants: the model
  covers every interleaving within its bound, the chaos tests the real code on 317 sampled runs.

## Result

| | |
|---|---|
| Spec | [`formal/PurserPayment.tla`](../../formal/PurserPayment.tla), config [`formal/PurserPayment.cfg`](../../formal/PurserPayment.cfg) |
| Bound | 2 proposals, both for the same invoice; 2 crashes; 1 edit of the stored terms; 2 lost requests or answers; 2 executor runs per proposal; 1 hold or cancellation by the CFO (`MaxCfo`, P19-002); webhooks **unbounded** (any number, any order, duplicated, forged) |
| States | **3,725,769 distinct states**, 47,634,375 generated, graph depth 34, 0 left on the queue: the whole reachable state space (11 Dec 2026: with the CFO's cancellation and a policy hold, P19-002) |
| Time | 424 s for the bound (TLC: 7 min 3 s), 2 TLC workers as `scripts/formal.sh` runs it, on a shared machine |
| Result | **No error.** All four invariants and all three temporal properties hold |
| Tool | TLC2 Version 2.19 of 08 August 2024 (rev: 5a47802), from `tla2tools.jar` of the tlaplus release v1.7.4, SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88` (computed on download; pinned in `scripts/formal.sh`); OpenJDK 21.0.13.1 |
| Planted bugs | 4 of 4 caught (below) |

TLC's own estimate of the chance that two states shared a fingerprint (and one was skipped): 5.7E-7.

## The properties

| Property | Kind | In words |
|---|---|---|
| `NeverPaidTwice` | invariant | At most one transfer at Airwallex for the invoice, so also at most one per proposal |
| `OnlySignedTermsPaid` | invariant | Every transfer at Airwallex carries terms the CFO's passkey signed, for that proposal |
| `RecordedIsReal` | invariant | The ledger never records a payout Airwallex does not hold |
| `TypeOK` | invariant | Every variable stays in its domain |
| `WebhooksMoveNoMoney` | action property | A webhook step changes no proposal, payout row, Airwallex transfer, request, answer or executor |
| `NothingSentWhenHeldOrCancelled` | action property | No create request leaves Purser for a payment the CFO's policy holds (a payee blocked, a corridor narrowed, the emergency stop), or that the CFO cancelled; a request sent before may still land, and the reconciliation finds it |
| `EveryPaymentEndsKnownOrWithAPerson` | liveness, under fairness | Each proposal ends EXECUTED with its one transfer recorded, or EXPIRED or CANCELLED with nothing at Airwallex and no open row, or with an alarm for a person |

Fairness: Purser's own steps, Airwallex's processing, expiry, the reconciliation and the CFO's close-unsent command
eventually happen when they stay possible. The CFO's approval, the attacker, crashes, losses and webhooks have no
fairness: they may happen or not. Nor do the CFO's cancellation and a policy hold (P19-002): either may come at any
time, also after the approval; a hold, once set, stays (lifting it is a loosening, the passkey again, not modelled).

## Each action and the code it models

| Action | Code |
|---|---|
| `Approve` | `decide` in `src/policy/approvals.ts`, method passkey: the passkey signs the stored terms hash; a signature over other terms records nothing (so a forged approval is not a step) |
| `Edit` | an attacker who can write `proposals.terms_json`, with or without `terms_sha256` (what the tamper matrix and the red team do) |
| `ExecStart` | `executeInvoicePayment` → `hashFirst` (`src/policy/hashFirst.ts`) → `beginExecution` (`src/policy/approvals.ts`), including "another payout for the same invoice"; for EXECUTING, `resumeInterrupted` (`src/policy/saga.ts`); a refused resume stays EXECUTING and raises `action_stuck` (`src/ops/health.ts`) |
| `Submit` | `submitTransfer` in `src/executors/invoicePayment.ts`, by the payout row: recorded, closed, SUBMITTING (look up first), or none (insert; the unique index `one_live_transfer_per_invoice` in `src/db/schema.sql`) |
| `SendFirst` | the first `createWithFeeRetry` → `createOrAdopt` → `AirwallexRest.createTransfer` (`src/airwallex/adapter.ts`), with `request_id` = the signed `transfer_request_id` |
| `Receive` | the answer: `recordTransfer` (a row that changed meanwhile is an alarm), `duplicate_request_id` adopted only if `sameTransfer`, a documented 400 closes the row only on the first send (`REFUSED_AT_CREATE`) |
| `Timeout` | `AirwallexAmbiguous` (`src/airwallex/client.ts`): no answer in time |
| `Lookup` | `findTransferByRequestId`, `sameTransfer`, then one resend under the same `request_id` (`createOrAdopt`) |
| `Done` | `finishStep` (saga, step DONE) and `finishExecution(…, "EXECUTED")`, merged into one step |
| `AirwallexStep` | Airwallex's `POST /transfers/create`: one transfer per `request_id` (a repeat is `duplicate_request_id`), or a refusal that makes nothing |
| `RequestLost`, `LoseAnswer` | the network |
| `Crash` | the process dies at any step: what is in memory is gone, the SQLite ledger stays, requests already sent may still land (stronger than the chaos stand-in, which refuses a dead process's calls) |
| `Expire` | `expireIfDue` and the expiry check in `beginExecution` |
| `Reconcile` | `reconcile` in `src/finance/reconcile.ts`: a row with no transfer id is looked up by `request_id`; a transfer there is a difference, an alarm |
| `CloseUnsent` | `closeUnsent` in `src/finance/closeUnsent.ts`, the CFO's command |
| `PolicyHold` | a CFO policy change that holds this payment: `counterparty:<name>` blocked, `payout.countries` / `.currencies` / `.methods` narrowed (P13-024), the emergency stop, a pause; read by `holdReason` (`src/executors/*.ts`) when an execution begins and by `refuseIfHeld` immediately before every create (the first send and the resend after a look-up). A resume is not held: a payout already made is finished, a create it would still send meets `refuseIfHeld` |
| `Cancel` | the CFO's rejection after the approval of a payment that is not running (`closeBlocked`, the cancel window in `src/policy/cooldown.ts`); a cancelled row is closed by `CloseUnsent` like an expired one |
| `Webhook` | `handleAirwallexHook` (`src/policy/cardHooks.ts`, the HMAC check) and `checkEvent` / `recordEvent` (`src/policy/airwallexEvents.ts`) |

## What the model leaves out, and its assumptions

- **Only the payout.** The conversion step (FX, step 1 of the saga) follows the same pattern under its own `request_id` and is not modelled. Nor are fees, the fee retry's waits, balances and floors, the platform fee, Airwallex's own approval workflow, settlement, late failures after PAID, batches, cards or Alta.
- **Hashes are identities.** Terms are one of two values: as proposed, or edited. SHA-256 collisions are assumed not to happen.
- **The passkey is unforgeable, and the approvals table is written only by `decide`.** An attacker who can write that table directly is out of scope here; the offline re-verification of stored signatures (`reverifyPasskeyApprovals`) and the audit chain cover it.
- **A valid webhook HMAC needs the secret.** Forged events have no valid HMAC.
- **Timing assumption for close-unsent.** The CFO's command waits 30 minutes (`CLOSE_UNSENT_MIN_AGE_MINUTES`); the model assumes no request is still on the wire by then. Without that assumption a request delayed for longer could land after the close; the reconciliation keeps looking such rows up for 7 days, so it would still reach a person.
- **Requests on the wire are a set.** Two identical requests merge into one. With the idempotency key a second identical request changes nothing, so this hides nothing in the correct model.
- **Steps merged.** Step DONE and EXECUTED are one step; a crash between them resumes into the same end.
- **Small bound.** 2 proposals, 2 crashes, 1 edit, 2 losses, 2 runs. A bug that needs more is not excluded by this run.

## Planted bugs: the model can fail

Each planted bug is a constant in the spec (`Bug`), one config each (`formal/Bug_*.cfg`). `npm run formal` fails unless
TLC reports the named violation for each. Traces below are TLC's, shortened to the variables that change.

### 1. No idempotency key → TLC finds a double payment

`Bug = "no_idem_key"`: every create goes out under a fresh id, so Airwallex cannot match a resend to the first send.
TLC: `Invariant NeverPaidTwice is violated` after 5,960 distinct states (1 s).

```
1. Initial        both proposals PENDING, no row, nothing at Airwallex
2. Approve        p1 APPROVED; the CFO signed <<p1, terms as proposed>>
3. ExecStart      p1 EXECUTING
4. Submit         p1's payout row SUBMITTING (written before the call)
5. SendFirst      create request for p1 on the wire
6. Timeout        no answer in time: nobody waits for that answer any more
7. Lookup         look-up by id finds nothing (the first request has not landed); resend
8. AirwallexStep  the first request lands: transfer 1 for p1
9. AirwallexStep  the resend lands: transfer 2 for p1          <- paid twice
```

With the key (the real code), step 9 is answered `duplicate_request_id` naming transfer 1, which is adopted.

### 2. No hash check → TLC finds a payment of edited terms

`Bug = "no_hash_check"`: the executor checks that an approval exists, but not that the stored terms still hash to it.
TLC: `Invariant OnlySignedTermsPaid is violated` after 1,261 distinct states (2 s).

```
1. Initial        both PENDING
2. Approve        p1 APPROVED; signed <<p1, as proposed>>
3. Edit           p1's stored terms edited after the approval (hash column left as signed)
4. ExecStart      p1 EXECUTING, holding the edited terms
5. Submit         row SUBMITTING
6. SendFirst      create with the edited terms
7. AirwallexStep  transfer 1 for p1 with the edited terms     <- terms nobody signed
```

### 3. Webhook trusted → TLC finds a webhook that moves money

`Bug = "webhook_trusted"`: the handler believes a payout.transfer.failed body without the HMAC and closes the payout
row. TLC: `Action property WebhooksMoveNoMoney is violated` after 3,297 distinct states (1 s).

```
1-6.              p1 approved, executed, transfer 1 created at Airwallex
7. Receive        the answer: row RECORDED with transfer 1
8. WebhookStep    a forged "FAILED" event closes p1's row      <- a webhook changed a payout row
```

Left running, the closed row frees the invoice for p2, a duplicate proposal for the same invoice, which then pays it again.

### 4. No hold check → TLC finds a create sent for a held payment

`Bug = "no_hold_check"`: the executor never asks `holdReason` (11 Dec 2026, P19-002). TLC: `Action property
NothingSentWhenHeldOrCancelled is violated` after 684 distinct states (1 s): the CFO holds the payment after approving
it, and the executor still sends its create.

### A check of the liveness property

By hand, not in `npm run formal`: with `CloseUnsent` switched off in a copy of the spec and a smaller bound (1 crash,
1 loss), TLC reported `Temporal properties were violated` (a proposal EXPIRED with a SUBMITTING row and nothing at
Airwallex, which nobody closes). So the liveness property is not vacuous.

## The approval model (4 December 2026)

A second model, [`formal/PurserApproval.tla`](../../formal/PurserApproval.tla), with its guard as a pure operator in
[`formal/ApprovalGuard.tla`](../../formal/ApprovalGuard.tla): how one supplier payment is **approved and executed**
under the money-path rules of 4 December, against an attacker who controls Purser Cloud's Cloudflare account. Run on
4 December 2026 on a shared Linux machine (4 cores), TLC heap at most 1.5 GB per run; run again that evening on commit
`282975a1` ([the mutations' log](../runs/2026-12-04-formal/formal.log), [the bounds' log](../runs/2026-12-04-formal/approval-bounds.log),
each TLC log in [tlc/](../runs/2026-12-04-formal/tlc/)), the figures below. Every
figure here is in the record [`formal-approval-model.json`](formal-approval-model.json), written from TLC's logs by
`scripts/formal-record.ts`.

### What it models

- **Hybrid approvals.** The CFO's passkey signs an ES256 leg; once a hybrid key is enrolled, an ML-DSA leg too. The
  legs a key must show come from its type **in the key log**, never from the approval row: both legs once the tenant
  went hybrid, and a classical key of a hybrid tenant approves nothing (no downgrade). The CFO may enrol a hybrid key
  (which replaces the classical one) at any point before approving.
- **The notary quorum.** At or below the solo limit (tier A) the CFO alone; tier B the CFO and any 1 of N1, N2; tier C
  the CFO and 2 distinct of N1, N2, N3. A notary co-signs only terms the CFO key **it** pinned signed (both legs for a
  hybrid key), only the payee the CFO enrolled with it, and never two different terms for one payment. The guard
  counts distinct notaries whose co-signature verifies over exactly the stored terms; a row in the database is not a
  co-signature.
- **Key transparency.** The approval key must be active in the tenant's approver-key log as the witness and the CFO's
  devices hold it (append-only); the guard refuses a log it is served that is not consistent with that head. A key an
  operator enrols (a recovery) cools off first; the CFO can revoke it meanwhile.
- **New-payee cooling-off.** A payee added recently (or vetoed) is not paid.
- **The execution guard**, run when the payment starts (`beginExecution`) and again before the bank call (`hashFirst`),
  and on a restart's resume.
- **Invariant 3.** The payout row is written SUBMITTING before the call; one request id per bill; after an ambiguous
  answer, look the request id up and adopt only exactly this payout, else send again under the **same** id; crashes at
  any step, lost requests and answers.
- **The attacker** writes any row of the database (terms, the hash column, approval rows, status, co-signature rows,
  payees), signs heads of the key log (it holds the Worker's secrets) and so appends to the log or serves a forked one,
  asks the notaries anything, and, with `Quantum`, forges any classical signature (the ES256 leg of any CFO key). It
  does **not** hold the CFO's device, the notaries' keys, or the **TPM** of the node that holds the bank credentials and
  runs the measured guard: the bank is called only through the guard. Each attacker step is a whole database write, a
  forgery, a log append, a fork or a payee; the bounds give it 2 such steps (every attack the mutations below find
  needs at most 2).

Signatures are facts, not bits: a leg verifies exactly when it is in the set of signatures that exist, and the threat
model says who can add which. Hashes are identities (the Dafny proofs, [formal-proofs.md](formal-proofs.md), cover the
encoding under SHA-256).

### Result

| Run (config) | What varies | Distinct states | Depth | Time | Result |
|---|---|---|---|---|---|
| [`Approval`](../../formal/Approval.cfg) | classical signatures unforgeable; the CFO starts classical and may go hybrid; N1, N2 online, N3 offline; tiers A, B, C for each terms; attacker 2 steps; 1 crash | **4,049,100** | 21 | 82 s | **No error** |
| [`ApprovalExec`](../../formal/ApprovalExec.cfg) | 2 crashes, 2 lost requests or answers, timeouts at any time; attacker 1 step | **815,760** | 25 | 18 s | **No error** |
| [`ApprovalQuantum`](../../formal/ApprovalQuantum.cfg) | `Quantum`: every ES256 leg forgeable; the CFO's hybrid key enrolled from the start | **2,539,878** | 20 | 65 s | **No error** |
| [`ApprovalQuantumUpgrade`](../../formal/ApprovalQuantumUpgrade.cfg) | `Quantum`; the tenant starts classical and may go hybrid; S1 not claimed (below) | **5,914,543** | 21 | 127 s | **No error** |
| [`ApprovalUnwatched`](../../formal/ApprovalUnwatched.cfg) | the CFO never vetoes (every cooling-off passes); tiers B and C only | **2,498,832** | 21 | 64 s | **No error** |
| [`ApprovalLiveness`](../../formal/ApprovalLiveness.cfg) | no attacker; N1 up, N2 down, N3 offline; a tier B payment; 2 crashes, 1 loss | **382** | 19 | 1 s | **No error**: `Completes` holds |

Times are TLC's own (its "Finished in" line, in the record as `seconds`) on the shared machine, every run on 2 TLC
workers with at most 1.5 GB of heap (1333MB as TLC reports it). Tool: TLC2 Version 2.19 of 08 August 2024 (rev: 5a47802),
`tla2tools.jar` v1.7.4 (SHA-256 pinned in `scripts/formal.sh`), OpenJDK 21.0.13.1.

### The properties

| Property | Kind | In words | Checked in |
|---|---|---|---|
| `S1_OnlyCfoApprovedTermsPaid` | invariant | every transfer at the bank has terms the CFO's device approved | all but QuantumUpgrade |
| `S2_NeverPaidTwice` | invariant | at most one transfer for the bill | all |
| `S3_QuorumBehindEveryPayment` | invariant | a tier B transfer has a real co-signature of N1 or N2 over its terms, a tier C one of 2 distinct notaries | all |
| `S4_OnlyLoggedKeysAuthorise` | invariant (ghost) | no guard pass ever used a key that is not active in the **witnessed** log | all safety runs |
| `S5_QuantumSafeForHybrid` | invariant | with classical forgery possible, a transfer authorised while the tenant was hybrid has CFO-approved terms | all safety runs; it is the point of the Quantum runs |
| `S6_NoDowngrade` | invariant (ghost) | after the tenant went hybrid, every guard pass carried a verified ML-DSA leg of a hybrid key in the witnessed log | all safety runs |
| `S7_NewPayeeCoolsOff` | invariant | no request to a new payee left inside its cooling-off or after the CFO vetoed it | all safety runs |
| `LedgerKnowsEverySend` | invariant | every request that left, and every transfer, has a payout row written before it (invariant 3's ledger half) | all safety runs |
| `Completes` | liveness | the payment ends EXECUTED | Liveness |

**Liveness assumptions**, stated in the spec's `Fairness`: the CFO approves; the online notaries answer; Purser's
steps and the bank's processing happen; a request that is not lost is answered before the timeout (`TimelyBank`). The
attacker, crashes, losses, the upgrade, vetoes and cooling-off have no fairness. Liveness is not claimed with the
attacker on: one who writes the database can always stop a payment (a refusal is the safe outcome).

### Each property fails without its control

Each mutation removes exactly one control from the guard or the executor (`Mut` in `ApprovalGuard.tla`); everything
else is the bound's. `npm run formal` fails unless TLC reports the named violation for each. Each counterexample is 3 to
8 states long, found after 18 to 361,272 distinct states; the record has each run's figures.

| Config | Control removed | TLC reports | Counterexample (shortened) |
|---|---|---|---|
| `ApprovalMut_no_recheck` | the guard at execution trusts status APPROVED, re-checks nothing | S1 violated | the attacker writes an approval row and status APPROVED, with no signature at all; the executor pays terms the CFO never approved |
| `ApprovalMut_trust_hash_column` | the signature is checked over the stored hash column, not the hash of the stored terms | S1 violated | the attacker edits terms to t1 and leaves the hash column; t1 is paid on the CFO's signature of t0 |
| `ApprovalMut_resend_new_id` | after a timeout, send again under a new request id (no look-up, no adopt) | S2 violated | the first request lands late; the resend under id 2 lands too: two transfers |
| `ApprovalMut_row_after_call` | the payout row is written after the call | LedgerKnowsEverySend violated | a request is on the wire with no row; a crash there leaves a send nobody can reconcile |
| `ApprovalMut_no_notary` | no quorum check | S3 violated | a tier B payment with the CFO's signature alone is paid |
| `ApprovalMut_count_rows` | co-signature rows counted instead of distinct notary keys | S3 violated | tier C: N1 co-signs; the attacker copies N1's row; "2" co-signatures pass |
| `ApprovalMut_no_cosig_verify` | a co-signature row counts without verifying its signature | S3 violated | tier B: the attacker writes a co-signature row for N1 that N1 never signed |
| `ApprovalMut_no_kt` | keys read from the passkeys table, not the log | S4 violated | the attacker writes its key into the table and an approval row signed with it |
| `ApprovalMut_no_consistency` | the served log is used without the consistency check | S6 violated | Quantum: the attacker forges the ES256 leg of the CFO's hybrid key and serves a fork where that key is classical |
| `ApprovalMut_no_downgrade_check` | the legs required are the legs the row claims | S6 violated | Quantum: a row claiming ES256 only, with a forged ES256 leg, passes |
| `ApprovalMut_no_downgrade_check_s5` | the same, checked against S5 | S5 violated | the forged ES256-only approval is paid: terms the CFO never approved |
| `ApprovalMut_no_payee_cooling` | no new-payee cooling-off | S7 violated | the attacker edits the stored terms to its own payee before the CFO approves (what a swapped page shows); the CFO signs, and it is paid at once |
| `ApprovalMut_tierB_needs_two` | (liveness) tier B asks 2 notaries | `Completes` violated | with N2 down, tier B never completes: the quorum rule, not the code, decides availability |

### What the assumptions carry

Each drops one assumption the results rest on; TLC must find the violation, so the assumption is shown to matter.

| Config | Assumption dropped | TLC reports | What it means |
|---|---|---|---|
| `ApprovalExp_no_tpm` | the bank call goes through the measured guard (TPM) | S1 violated | an attacker whose code holds the bank credentials pays anything: no control in this model helps. The TPM-bound executor is load-bearing |
| `ApprovalExp_quantum_classical` | the tenant enrolled a hybrid key | S1 violated | with classical forgery, a classical-only tenant's approvals are forgeable. S5 is the claim, and it is about hybrid tenants only |
| `ApprovalExp_cfo_not_watching` | the CFO vetoes an operator-enrolled key within its cooling-off | S1 violated, at tier A | key transparency makes a rogue key **visible**, it does not stop it: unvetoed, it approves payments the CFO alone may approve. Above the solo limit the notaries still refuse it (`ApprovalUnwatched` holds) |
| `ApprovalExp_notaries_down` | N1 or N2 is up | `Completes` violated | tier B needs one of them; with both down it waits (safely) |

One more found while bounding liveness: with 2 lost messages and 2 executor runs, a payment can end FAILED with its
transfer made at the bank (the second resend's answer lost). That is the case the payment model's reconciliation and
alarm cover (`EveryPaymentEndsKnownOrWithAPerson` above); the liveness run therefore allows 1 loss.

### Each action and the code it models

| Action | Code | On this branch? |
|---|---|---|
| `Approve`, `Upgrade` | `decide` (`src/policy/approvals.ts`), the passkey ceremony (`src/passkey/process.ts`); the hybrid legs `src/passkey/pqLeg.ts`; the enrolment's log entry `logEnrolment` (`src/keylog/hooks.ts`) | yes (the hybrid legs and the key log merged 4 Dec) |
| `VetoKey`, `CoolKey`, `ALogEnrol`, `AFork` | `logRevocation`, an entry's `not_before`, signed tree heads and consistency (`src/keylog/`) | yes |
| `Cosign` | `notarize` (`notary/src/notarize.ts`), `askNotaries` (`src/notary/client.ts`) | yes |
| `APayee`, `CoolPayee`, `VetoPayee` | `src/policy/payeeCooling.ts` | yes |
| `Guard`: `HashOk` | `signedHashRefusal`, `hashFirst` (`src/policy/hashFirst.ts`) | yes |
| `Guard`: `KeyOk`, `LegsOk` | `approvalSignatureRefusal` (`src/policy/signedApproval.ts`), the enrolment seal (`src/passkey/seal.ts`); the key log (`keyLogRefusal`, `src/keylog/log.ts`) and the second leg (`pqLegRefusal`, `src/passkey/pqLegGuard.ts`) | yes |
| `Guard`: `QuorumOk` | `notaryRefusal` (`src/notary/guard.ts`) | yes |
| `ExecStart`, `Resume` | `beginExecution`, `resumeInterrupted` (`src/policy/saga.ts`) | yes |
| `Submit`, `Send`, `Receive`, `Timeout`, `Lookup` | `submitTransfer`, `createOrAdopt` (`src/executors/invoicePayment.ts`, `src/airwallex/adapter.ts`), the request id (`src/payouts/requestId.ts`) | yes |

### Linked to the code: conformance vectors

The guard is one TLA+ operator (`Guard` in `ApprovalGuard.tla`), used by the state machine and by
[`formal/ApprovalVectors.tla`](../../formal/ApprovalVectors.tla), which has TLC print its verdict on **376 inputs** in
five groups. `scripts/formal-vectors.ts` turns TLC's output into
[`formal/vectors/approval-guard.json`](../../formal/vectors/approval-guard.json), and `npm run formal` fails while the
committed file differs from what TLC prints. [`test/formal-approval-conformance.test.ts`](../../test/formal-approval-conformance.test.ts)
(in the normal suite) replays them against the **real** guard:

- **base, 72 vectors, replayed**: a test ledger is built to each vector (stored terms and hash column, an approval row,
  the stored passkey signature over the approved terms or over other terms, the CFO's key revoked, the attacker's key
  written into the passkeys table without the enrolment seal), and `beginExecution` and `hashFirst` must decide as the
  model decides; where they pass, the terms they return must be the stored terms the model pays. Last run: 72 of 72
  agree (2 pass, 70 refuse, in both).
- **notary, 256 vectors, replayed**: a notary policy adopted the real way (its genesis pin, the three notaries'
  receipts) with the invoice in tier B or C, and each vector's co-signature rows filed: a notary's genuine co-signature
  over exactly the terms where the vector says it verifies, its genuine co-signature over other terms where it does not.
  Last run: 256 of 256 agree (94 pass, 162 refuse for the quorum, in both).
- **payee, 8 vectors, replayed**: t0 pays a payee on file from before; t2 a new payee, added with the CFO's passkey an
  hour ago (cooling off) or 73 hours ago (over), blocked by the CFO (the veto: the policy's counterparty block), or never
  added. `beginExecution` decides with the invoice executor's own payee checks inside its lock (`payeeReason`,
  `holdReason`); `hashFirst` makes none of these checks and passes all eight. Last run: 8 of 8 agree (5 pass, 3 refuse).
- **hybrid, 16 vectors, replayed**: the CFO's classical key replaced by a hybrid one (revoked when the new one is
  confirmed) and its post-quantum leg bound; each leg's stored signature over the approved terms or over other terms.
  Last run: 16 of 16 agree (2 pass, 14 refuse).
- **keylog, 24 vectors, replayed**: the company's key log on, the CFO's key its first key, another key enrolled on an
  operator's word with its cooling-off (over or not), classical or hybrid, revoked in the log alone, and a forked log.
  Last run: 24 of 24 agree (8 pass, 16 refuse). The first replay found 2 that did not: an operator-enrolled key's leg
  made the code require the post-quantum leg of the CFO's classical key, where the model makes a tenant hybrid only
  with a hybrid key the CFO endorsed. Fixed in the code: with the key log on, a leg the verified log shows bound to a
  key enrolled on an operator's word does not turn hybrid on (`countingLegs`, `keyLogLegNotCfos`; fail closed: any leg
  the log does not positively show so counts), and only a key the log holds as the CFO's, active, binds a leg
  (`legPartnerRefusal`, `keyLogLegBindRefusal`); refusals in
  [`test/pq-leg-keylog.test.ts`](../../test/pq-leg-keylog.test.ts).

The executor half (invariant 3) is not replayed from the model: the chaos tests ([chaos-money.md](chaos-money.md)) run
the real executor through crashes, lost answers and timeouts against the same invariants.

### What the approval model does not prove

- **The code.** TLC checks the model; the vectors tie the guard's decision to the code in all five groups (376 of 376
  replayed by `test/formal-approval-conformance.test.ts`), not the rest of the state machine.
- **Small bounds.** One payment and one bill; 3 terms (as proposed, another amount, another payee); 3 keys; 2 attacker
  steps; at most 2 crashes and 2 losses (1 in the liveness run). A bug that needs more is not excluded.
- **Cryptography.** Signatures are facts; ML-DSA is assumed unbroken; hashes are identities; ES256 is assumed broken
  only in the Quantum runs. The notaries' own co-signatures are hybrid and modelled as unforgeable.
- **Time.** Cooling-off and expiry are steps, not clocks: `CfoWatches` says the CFO acts within the window, and
  `ApprovalExp_cfo_not_watching` shows what that assumption carries. The approval window's expiry is in the payment
  model, not here.
- **What the CFO sees.** The CFO's device signs the terms it is shown (the stored ones), so a swapped page can get
  terms the CFO did not mean signed: S1 counts them as approved. The new-payee cooling-off and the notaries' payee
  allow-list are what stop such terms reaching a new payee (S7, and the notaries' check).
- **The TPM.** That the bank call can only go through the measured guard is an assumption (`ApprovalExp_no_tpm` shows
  it is load-bearing), not modelled hardware.
- **Four eyes, batches, cards, FX, refunds**: not in this model.

### CI job to add (not added from here)

Workflows are not edited from this branch. The job `formal` already runs `bash scripts/formal.sh`, which now also runs
the approval model's mutations, its liveness bound and the vectors check (on 4 December, by `scripts/formal.sh`'s timer: the 17 runs that must fail took 102 s together).
The safety bounds take longer (`Approval`: 82 s on 2 workers by TLC's clock, 4 December); a nightly job `formal-approval-bounds`
running `bash scripts/formal.sh --approval-bounds` with `TLC_WORKERS=4`, Java 21 and the jar cached on its checksum
would keep them checked without slowing pull requests.

## The key lifecycle model (11 December 2026; recovery, cooling-off and vectors 12 December)

[formal/PurserKeyRotation.tla](../../formal/PurserKeyRotation.tla) models how hybrid approval keys are enrolled, rotated,
revoked, recovered and cooled off (P19-006). Each key signs with a classical leg and an ML-DSA leg. The adversary is a
quantum one: it forges the classical leg of any signature, and never the ML-DSA leg of a key it does not hold.

Its rules:

- the first key comes only through the owner's out-of-band enrolment window;
- a new key becomes active only on a signature of an active key with both legs, and a signer signs only the key its own
  device shows;
- a revocation is signed the same way and never leaves the company without an active key;
- a revoked key, or one still cooling off, approves nothing;
- a lost key (its device gone) signs nothing for the owner. It is replaced through a recovery
  (`src/passkey/pqLegRecovery.ts`): anyone asks, two different people confirm (one account or one name is one person),
  a cooling-off follows that the owners are told of and may cancel, then one new key replaces the lost one, once;
- a key enrolled on an operator's word cools off before it is active (`src/keylog/log.ts`); the owners may veto it.

The recovery's rules are one module, [formal/KeyRecoveryGuard.tla](../../formal/KeyRecoveryGuard.tla): the state
machine runs its operators, and [formal/KeyVectors.tla](../../formal/KeyVectors.tla) prints what they decide on 378
inputs (confirmations by the same key, another key of the same name, two keys of one account, another account under a
name already taken; cancelled or not; before the cooling-off ends, in the use window, after it).
`scripts/formal.sh` fails while [formal/vectors/key-recovery.json](../../formal/vectors/key-recovery.json) differs from
TLC's output, and [test/formal-key-conformance.test.ts](../../test/formal-key-conformance.test.ts) replays every vector
against the real `requestLegRecovery`, `confirmLegRecovery`, `cancelLegRecovery` and `usableLegRecovery`: each
confirmation is taken or refused, and the recovery usable, exactly as the model says (48 of the 378 are usable).

Properties: `NoAttackerKey` (every active key is the owner's), `NoRevokedApproval`, `OwnerKeepsControl`,
`RevokedStaysRevoked`.

Two bounds, because the recovery has two controls against two adversaries. A recovery's confirmations are signed by the
people's approval passkeys, which are classical: the quantum adversary forges them (`QuantumConfirms`), so against it
the cooling-off the owners watch is what holds. Against a classical insider holding one person's passkey
(`Compromised = {"pa"}`), with nobody watching, the two different people are what holds.

| Run | Result |
| --- | --- |
| `PurserKeyRotation.cfg` (3 key slots, 2 people, every control on; forged confirmations, an operator enrolling the adversary's key, the owners watching) | holds: 885,593 distinct states (7,940,680 generated), depth 23, 33 s |
| `PurserKeyRotationUnwatched.cfg` (every control on; nobody watching, one person's passkey held by the adversary) | holds: 364,889 distinct states (3,079,576 generated), depth 23, 21 s |
| `KeyBug_classical_only` (a rotation or revocation on the classical leg alone) | caught: `NoAttackerKey` violated |
| `KeyBug_no_revoke_check` (an approval from a revoked key) | caught: `NoRevokedApproval` violated |
| `KeyBug_no_owner_confirm` (the first key without the out-of-band window) | caught: `NoAttackerKey` violated |
| `KeyBug_revoke_last` (the last active key revoked) | caught: `OwnerKeepsControl` violated |
| `KeyBug_recovery_one_person` (one person's confirmation is enough; unwatched bound) | caught: `NoAttackerKey` violated |
| `KeyBug_recovery_no_cooling` (a recovery usable at its second confirmation) | caught: `NoAttackerKey` violated |
| `KeyBug_operator_no_cooling` (an operator's key active at once) | caught: `NoAttackerKey` violated |
| `KeyExp_owners_not_watching` (assumption dropped: nobody reads the notices while confirmations are forged) | caught: `NoAttackerKey` violated |
| `KeyExp_recovery_race` (assumption dropped: the adversary binds in the owners' own recovery's use window) | caught: `NoAttackerKey` violated |

Measured with TLC v1.7.4 on 2 workers on 12 December; `scripts/formal.sh` runs them all and checks the key vectors, so
CI's `formal` job checks them.

**What the dropped assumptions say.** `KeyExp_owners_not_watching`: a recovery's two confirmations are classical
passkey signatures, so a quantum adversary that forges them and that nobody watches gets a recovery of its own. The
cooling-off and the notices are the control there, not the two people. `KeyExp_recovery_race`: a recovery does not name
the new key; whoever binds first in the use window (with the passkey's classical signature and a leg of their own) gets
it. Binding the recovery to the new leg's SPKI hash at the request, so the two people confirm that very key, and
requiring the confirmers' own post-quantum legs where they have them, would remove both; neither is in the code yet.

**What it is not:** a model of the protocol. The recovery's rules are tied to the code by the vectors above; the
enrolment, rotation and revocation rules are not yet (`passkeyFinish`, `cloud/src/engine/routes.ts`,
`src/engine/host.ts`), beyond what the approval vectors' `hybrid` and `keylog` groups bind.

## The key's whole life: theft, cooling-off, emergency recovery (12 December 2026)

[formal/PurserKeyLifecycle.tla](../../formal/PurserKeyLifecycle.tla) is the key lifecycle as its own state machine
(P19-015): none, cooling, active, revoked; a thief who steals a live key (the device itself, both legs); the owner told
of every new key; the cooling-off before a new key approves; revocation; and the emergency recovery by platform admins
(a quorum of 2 of 3, the attacker controls one), which revokes every key and adds one fresh key that cools off too.
Assumption `OwnerWatching`: an owner who still holds an active key revokes a key it did not make within its cooling-off.

Properties: `NoRevokedApproval` (a stolen key stops at its revocation), `NoAttackerKeyApproves` (a thief never mints a
key of its own that approves, by endorsing one or by recovery), `RevokedStaysRevoked`.

| Run | Result |
| --- | --- |
| `PurserKeyLifecycle.cfg` (3 key slots, 3 admins, quorum 2, every rule on) | holds: 381 distinct states (2,536 generated), depth 9 |
| `KeyLifeBug_no_cooling` (a new key approves at once) | caught: `NoAttackerKeyApproves` violated, trace of 5 states |
| `KeyLifeBug_no_revoke_check` (an approval from a revoked key) | caught: `NoRevokedApproval` violated, trace of 4 states |
| `KeyLifeBug_unrevoke` (a revoked key made active again) | caught: `RevokedStaysRevoked` violated, trace of 4 states |
| `KeyLifeBug_one_admin` (a recovery by one admin) | caught: `NoAttackerKeyApproves` violated, trace of 5 states |
| `KeyLifeExp_owner_not_watching` (the owner does not act on the notice) | caught: `NoAttackerKeyApproves` violated, trace of 6 states |

## Three more adversaries: a malicious agent, a compromised browser, a ledger rollback (12 December 2026)

[formal/PurserAdversaries.tla](../../formal/PurserAdversaries.tla) (P19-004) adds the adversaries the approval model
does not have. A malicious agent proposes any terms and claims they were approved: the guard pays above the limit only
terms the CFO signed, and below it only to a payee past its cooling-off. A compromised browser shows the CFO one set of
terms and hands the passkey another: a passkey signs a hash it cannot show, so the rule rests on a display the browser
does not control (`TrustedDisplay`: the phone's approval page pinned by the runner's display key, the Purser Key's
screen); dropping it is the residual risk, and TLC shows it. A ledger rollback restores an older copy of the database: a
key revoked since is live again in it and the payout row is gone; the guard reads keys from the witnessed key log, and
the request id comes from the company key and the bill, so the resend is the same request.

| Run | Result |
| --- | --- |
| `PurserAdversaries.cfg` (every rule on, 3 sends) | holds: 1,323 distinct states (10,837 generated), depth 16 |
| `AdvBug_agent_word` (an agent's "approved" taken for a signature) | caught: `OnlyIntendedAboveLimit` violated |
| `AdvBug_no_cooling` (a cooling payee paid below the limit) | caught: `NoCoolingPayee` violated |
| `AdvBug_db_keys` (the guard reads keys from the database) | caught: `NoRevokedKeyAfterRollback` violated |
| `AdvBug_fresh_rid` (a new request id per send) | caught: `NeverPaidTwice` violated |
| `AdvExp_no_trusted_display` (no display the browser does not control) | caught: `SignedOnlyIntended` violated |

Measured with TLC v1.7.4 on 2 workers on 12 December; `scripts/formal.sh` runs all twelve. Both are models of the
rules, not of the code: no conformance vectors tie them to it yet. `test/formal-models.test.ts` holds every committed
configuration to `scripts/formal.sh`, and runs these two models when Java and the pinned tla2tools.jar are present.

## The budgets: several payments at once (25 December 2026)

[formal/PurserBudget.tla](../../formal/PurserBudget.tla) (P19-003) asks one question: can the money that really left ever
pass a limit, whatever the order, a lost answer or a crash? Three pulls on Alta's chain by two agents, each on its
agent's own mandate and on what all agents may pull together, and two payouts on the balance above its floor
(`reserveSpend`, `settleHold`, `releaseHold` and `recoverHolds` in `src/policy/holds.ts`; `src/policy/payoutLock.ts`).
The bank here is honest about what it did, and may do it late.

| Configuration | TLC |
|---|---|
| `Budget.cfg` (every rule on, 5 payments, 1 crash) | holds: 91,608 distinct states (398,465 generated), depth 25; every hold ends |
| `BudgetBug_own_agent_only` (the shared total counts one agent alone) | caught: `NeverOverALimit` violated |
| `BudgetBug_check_then_hold` (the check and the hold in two transactions) | caught: `NeverOverALimit` violated |
| `BudgetBug_release_on_lost_answer` (a lost answer lets the money go) | caught: `NothingUncounted` violated |
| `BudgetBug_believe_empty_look_up` (an empty look-up taken for "not paid") | caught: `NothingUncounted` violated |
| `BudgetBug_settle_before_booking` (the hold ends before the payment is booked) | caught: `NothingUncounted` violated |
| `BudgetBug_recover_releases_all` (a restart lets every hold go) | caught: `NothingUncounted` violated |

What it does not prove: that the code is this model (test/holds-concurrency.test.ts and test/property-available.test.ts
check the code itself), and nothing about more than five payments. A card's limit sits on the card at Airwallex, whose
issuer refuses a purchase over it. Purser has no single limit over all rails together, so none is modelled.

## Run it

```sh
npm run formal                      # the payment model's bound and planted bugs; the approval model's mutations,
                                    # liveness and conformance vectors
npm run formal -- --bugs            # the planted bugs and the approval mutations only
npm run formal -- --approval-bounds # the approval model's safety bounds (long: see the Result table above)
npm run formal -- --write-vectors   # write formal/vectors/approval-guard.json after changing the guard or the vectors
FORMAL_LOGS=/tmp/f npm run formal && npm run formal:record -- /tmp/f   # write the record from TLC's logs
```

It downloads `tla2tools.jar` v1.7.4 from the official tlaplus GitHub release once, checks its SHA-256, and caches it
in `~/.cache/purser-tla` (or `TLA_CACHE`). The jar is never committed. CI job `formal` runs the same, with Java 21 and
the jar cached on its checksum. Each run is bounded: `TLC_HEAP` (default 1500m) and `TLC_TIMEOUT` seconds (default 3600).

## One step closer to the code: Dafny proofs

This model takes hashes as identities ("Terms are one of two values"). [formal-proofs.md](formal-proofs.md) closes part
of that gap with machine-checked Dafny proofs about the TypeScript itself (`formal/dafny/`, `npm run formal:dafny`, CI
job `formal-dafny`): the canonical encoding of the terms is injective down to the bytes SHA-256 reads, so a forged
invoice with the signed hash needs a real SHA-256 collision; `toCents`/`fromCents` are exact and refuse everything else;
and the pay-alone limit and the agent's cap compare integer cents correctly. A differential test runs the verified
functions against the production code on every test run. What those proofs assume and leave out is listed there.
