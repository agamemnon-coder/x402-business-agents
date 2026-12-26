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

**What it is not:** a model of the protocol. The recovery's rules are tied to the code by the vectors above; how
a key is enrolled, stopped and approves in the engine by those of the next section and the approval vectors' `hybrid`
and `keylog` groups; the binding of a post-quantum leg by those of [the two hybrids](#the-two-hybrids-a-sealed-files-key-and-a-post-quantum-leg-bound-to-a-passkey-25-december-2026); its rotation only by the code's own tests.

## The key's whole life: theft, cooling-off, emergency recovery (12 December 2026; people and vectors 25 December)

[formal/PurserKeyLifecycle.tla](../../formal/PurserKeyLifecycle.tla) is the approval keys' life as its own state machine
(P19-015): none, cooling, active, revoked. A thief takes a device: both legs of its key, and the owner has it no more. The
thief can sign with it and vouch for a new key in the name of the person it robbed. Every owner is told of a new key;
while it cools off another person stops it, or its own person does with another key; a key past its cooling-off is
stopped only by its own person, who keeps another one. The emergency recovery (2 of 3 platform admins, the attacker
controls one) revokes every key of one person and lets one new key in, which cools off too.

Properties: `NoRevokedApproval` (a stolen key stops at its revocation), `NoThiefKeyApproves` (a thief never mints a key
of its own that approves, by vouching for one or by a recovery), `RecoveryEndsTheft` (after a person's recovery, what was
stolen from them approves nothing), `RevokedStaysRevoked`, `NobodyLocksThemselvesOut` (removing a key leaves its person
one that approves).

| Run | Result |
| --- | --- |
| `PurserKeyLifecycle.cfg` (4 key slots, 2 people, 3 admins, one device stolen, every rule on) | holds: 16,225 distinct states (97,849 generated), depth 10 |
| `KeyLifeBug_no_cooling` (a new key approves at once) | caught: `NoThiefKeyApproves` violated |
| `KeyLifeBug_no_revoke_check` (an approval from a revoked key) | caught: `NoRevokedApproval` violated |
| `KeyLifeBug_unrevoke` (a revoked key made active again) | caught: `RevokedStaysRevoked` violated |
| `KeyLifeBug_one_admin` (a recovery by one admin, of a person alone) | caught: `NoThiefKeyApproves` violated |
| `KeyLifeBug_recovery_keeps_old` (a recovery leaves the earlier keys) | caught: `RecoveryEndsTheft` violated |
| `KeyLifeBug_remove_last` (a person removes their last key) | caught: `NobodyLocksThemselvesOut` violated |
| `KeyLifeExp_owner_not_watching` (assumption dropped: nobody acts on the notice) | caught: `NoThiefKeyApproves` violated |
| `KeyLifeExp_sole_owner` (assumption dropped: a second person holds a key) | caught: `NoThiefKeyApproves` violated |

**Tied to the code.** The rules are operators of their own ([formal/KeyLifeGuard.tla](../../formal/KeyLifeGuard.tla)). TLC
prints what they decide on all 43 cases ([formal/vectors/key-life.json](../../formal/vectors/key-life.json)): 16 ways a key
gets in, 24 ways to stop one, 3 states of a key that signs. [test/formal-key-life-conformance.test.ts](../../test/formal-key-life-conformance.test.ts)
replays each against the engine (`passkeyFinish`, `revokeKey`, `approve`). All 43 agree.

**What the dropped assumptions say.** `KeyLifeExp_sole_owner`: where one person holds the only key and loses that device,
nobody in the company can stop the key the thief makes; the emergency recovery must come within the 72 hours. A second
person with a key, or a second key in the safe, closes that. In every case a stolen key itself approves until it is
revoked: that is the stop button's and the notaries' part, not this model's.

**What it is not:** who may confirm a new key by role (`cloud/src/keyVouch.ts`) and the steps of the recovery itself
(`cloud/src/recovery.ts`) are not in it; the quorum of admins is an assumption checked by that code's own tests.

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

Measured with TLC v1.7.4 on 2 workers on 12 December; `scripts/formal.sh` runs them. It is a model of
the rules, not of the code: no conformance vectors tie it to it yet. `test/formal-models.test.ts` holds every committed
configuration to `scripts/formal.sh`, and runs the small models when Java and the pinned tla2tools.jar are present.

## The budgets: several payments at once (25 December 2026)

[formal/PurserBudget.tla](../../formal/PurserBudget.tla) (P19-003) asks one question: can the money that really left ever
pass a limit, whatever the order, a lost answer or a crash? Three pulls on Alta's chain by two agents, each on its
agent's own mandate and on what all agents may pull together, and two payouts on the balance above its floor
(`reserveSpend`, `settleHold`, `releaseHold` and `recoverHolds` in `src/policy/holds.ts`; `src/policy/payoutLock.ts`).
The bank here is honest about what it did, and may do it late.

| Configuration | TLC |
|---|---|
| `Budget.cfg` (every rule on, 5 payments, 1 crash; since 26 December with one limit over all rails together) | holds: 78,339 distinct states (321,014 generated), depth 25; every hold ends |
| `BudgetBug_own_rail_only` (each rail counts on the shared limit only what went over that rail) | caught: `NeverOverALimit` violated |
| `BudgetBug_own_agent_only` (the shared total counts one agent alone) | caught: `NeverOverALimit` violated |
| `BudgetBug_check_then_hold` (the check and the hold in two transactions) | caught: `NeverOverALimit` violated |
| `BudgetBug_release_on_lost_answer` (a lost answer lets the money go) | caught: `NothingUncounted` violated |
| `BudgetBug_believe_empty_look_up` (an empty look-up taken for "not paid") | caught: `NothingUncounted` violated |
| `BudgetBug_settle_before_booking` (the hold ends before the payment is booked) | caught: `NothingUncounted` violated |
| `BudgetBug_recover_releases_all` (a restart lets every hold go) | caught: `NothingUncounted` violated |

What it does not prove: that the code is this model (test/holds-concurrency.test.ts and test/property-available.test.ts
check the code itself), and nothing about more than five payments. A card's limit sits on the card at Airwallex, whose
issuer refuses a purchase over it. The one limit over all rails together (`limits.all_rails_day`, `src/policy/allRails.ts`) is the
pot `all`: every payment draws on it, and a card is a payment like the others here.

## A co-signer stolen, revoked, or contradicting another (25 December 2026)

Two kinds of co-signer stand outside Purser Cloud: the notaries, who co-sign a payment above the CFO's limit, and the
witnesses, who cosign the heads of Purser's logs. Two models (P19-005) ask what happens when the key of one is stolen,
when the owner revokes it, and when two of them say different things. What is counted is one set of operators,
[formal/WitnessGuard.tla](../../formal/WitnessGuard.tla), which both models run.

[formal/PurserNotaryQuorum.tla](../../formal/PurserNotaryQuorum.tla), the notaries. One bill, one request id, two
versions of its terms that the CFO may each sign; three notaries, two needed; a thief with one notary's key; the owner's
lost-laptop report; and a ledger brought back to a point before that report. `NoRevokedNotaryCounts`: from the report
on, no payment leans on that key, also not after the ledger was brought back. `HonestNotaryBehindPayment`: every payment
has a notary whose key was not stolen that co-signed exactly its terms. `HonestNeverContradicts`: an honest notary signs
one version per request id. `OnlyTermsTheCfoSigned`.

[formal/PurserHeadWitnesses.tla](../../formal/PurserHeadWitnesses.tla), the log's witnesses. Whoever runs the log is the
adversary: it makes two heads for the same number and shows each witness the one it likes. A stolen witness key writes
any time into its cosignature. `TheftVouchesForNothingNew`: once revoked, it vouches for nothing that first existed at
the theft or later. `HonestPastStands`: what it honestly vouched for before still stands. `NoTwoHeadsVouched`: two
different heads for one number never both have a quorum. `ContradictionIsConflict`: a verifier that holds receipts for
both calls it a conflict and accepts neither.

| Configuration | TLC |
|---|---|
| `NotaryQuorum.cfg` (2 of 3, one key stolen, every rule on) | holds: 17,010 distinct states (197,181 generated), depth 13 |
| `NotaryBug_count_revoked` (a revoked key still counts) | caught: `NoRevokedNotaryCounts` violated |
| `NotaryBug_restore_forgets` (a restored ledger acts without the kept reports) | caught: `NoRevokedNotaryCounts` violated |
| `NotaryBug_any_terms` (a co-signature over other terms counts) | caught: `HonestNotaryBehindPayment` violated |
| `NotaryBug_signs_twice` (a notary co-signs two versions under one request id) | caught: `HonestNeverContradicts` violated |
| `NotaryExp_two_stolen` (assumption dropped: as many keys stolen as the tier needs) | caught: `HonestNotaryBehindPayment` violated |
| `HeadWitnesses.cfg` (2 witnesses, both needed, one stolen, every rule on, 3 points in time) | holds: 167,221 distinct states (562,742 generated), depth 11 |
| `HeadBug_own_clock` (a revoked key's own time is believed alone) | caught: `TheftVouchesForNothingNew` violated |
| `HeadBug_revoked_counts` (a revocation changes nothing) | caught: `TheftVouchesForNothingNew` violated |
| `HeadBug_witness_forgets` (a witness cosigns two heads for one number) | caught: `NoTwoHeadsVouched` violated |
| `HeadBug_revoke_drops_past` (a revocation undoes honest cosignatures) | caught: `HonestPastStands` violated |
| `HeadBug_twin_ignored` (a receipt for the other head is not looked at) | caught: `ContradictionIsConflict` violated |
| `HeadExp_revoked_too_late` (assumption dropped: the revocation is dated after the theft) | caught: `TheftVouchesForNothingNew` violated |
| `HeadExp_quorum_one` (assumption dropped: one witness of two is enough) | caught: `NoTwoHeadsVouched` violated |
| `HeadExp_quorum_two_of_three` (assumption dropped: two of three, one stolen) | caught: `NoTwoHeadsVouched` violated |

**Tied to the code.** TLC prints what the operators decide on 424 inputs ([formal/WitnessVectors.tla](../../formal/WitnessVectors.tla),
[formal/vectors/witness-guard.json](../../formal/vectors/witness-guard.json)), and
[test/formal-witness-conformance.test.ts](../../test/formal-witness-conformance.test.ts) replays each against the real
`notaryRefusalDetail` (168: genuine co-signatures over these or other terms; keys revoked, on a lost laptop, or on one
not attested), `verifyBatch` (224: a witness revoked before, at or after each time) and `verifyTreeHead` (32: receipts
for this head, the other one, or both). All 424 agree.

**What the model changed.** The code lacked the rule `NotaryBug_restore_forgets` removes: the engine was told of a
lost laptop once. It now records every report kept for the company again each time it opens, before it acts, and does
not open when they cannot be read (`cloud/src/keylog/revocations.ts`, `test/cloud-device-revocations-kept.test.ts`).

**What the dropped assumptions say.** The quorum of log witnesses is the owner's to choose. With a quorum of one, or two
of three with one stolen, two heads for one number can each find their witnesses: that is then seen only where the two
receipts meet, not prevented. The quorum prevents it when it is more than half of the witnesses and the stolen keys
counted together: two of two with one stolen, three of three with two. And a
revocation dated after the theft lets the thief vouch for what was made in between: date it from the last moment the
key was surely the owner's.

**What it is not.** The state machines are models of the protocol; the vectors tie what is counted to the code, not the
order of the steps. The bank making one transfer per request id is assumed here (the payment model has it). A notary the
owner drops by a new version of the notary policy is not in this model.

## One policy, enforced twice and asked four ways (25 December 2026)

May this payment go out without the CFO's signature? Four parts of Purser answer that: the engine that decides it, the
OPA policy a company may load beside it ([policy-opa.md](../policy-opa.md)), the API that tells it to a caller, and the
bank gateway, which holds the bank key and checks each call again with its own code (`worker/src/awxProof.ts`). The rule is
one set of operators ([formal/PolicyGuard.tla](../../formal/PolicyGuard.tla), P19-016).

[formal/PurserPolicyLayers.tla](../../formal/PurserPolicyLayers.tla) models the two that enforce it. The engine approves
alone within the CFO's limit; the gateway holds every call against the terms it is shown, and lets one without a
signature through only under its own ceiling for one payment and for one company's day. Two bounds: an honest engine whose
company set a limit above that ceiling, and an engine that was taken over and sends anything it likes.

Properties: `SignedIsWhatTheCfoSigned` (what leaves as signed is this payee, this amount, this bill),
`UnsignedStaysUnderTheCeiling` (whoever sends), `OneApprovalPerBill`, and with an honest engine
`UnsignedIsWithinTheLimit` and `NothingApprovedIsStuck` (nothing the engine approved alone is then refused at the gateway).

| Run | Result |
| --- | --- |
| `PolicyLayers.cfg` (an honest engine, 3 bills, the limit above the ceiling) | holds: 3,131 distinct states (13,096 generated), depth 7 |
| `PolicyLayersTaken.cfg` (an engine taken over, 2 bills) | holds: 1,219 distinct states (354,775 generated), depth 6 |
| `PolicyBug_engine_no_ceiling` (the engine approves by the company's limit only) | caught: `NothingApprovedIsStuck` violated |
| `PolicyBug_gateway_trusts` (the gateway takes the engine's word) | caught: `UnsignedStaysUnderTheCeiling` violated |
| `PolicyBug_not_the_terms` (the gateway does not hold the call against the signed terms) | caught: `SignedIsWhatTheCfoSigned` violated |
| `PolicyBug_request_reused` (a request id is taken for a second approval) | caught: `OneApprovalPerBill` violated |
| `PolicyExp_engine_taken` (assumption dropped: the engine is honest) | caught: `UnsignedIsWithinTheLimit` violated |

**Tied to the code.** TLC prints the answer for 104 payments ([formal/vectors/policy.json](../../formal/vectors/policy.json)):
no limit, and limits below, at and above the ceiling; amounts at each edge and a cent beside it; two currencies; a day
partly used. [test/formal-policy-conformance.test.ts](../../test/formal-policy-conformance.test.ts) asks
`approveWithinLimit` on a ledger (all 104), `opa eval` on `policy/purser.rego` (all 104, for the CFO's rule; where the opa
binary is installed, as in CI), `POST /v1/engine/invoices/{id}/pay` on a company of its own (the 36 that are a first euro
bill of some size) and the gateway's `proofRefusal` (all 104, without a signature and with the CFO's).

**What the model changed.** The engine had no knowledge of the gateway's ceiling: with a limit above it, a payment would be
approved alone and then refused at the bank, waiting for nobody. The ceiling is now one constant both read
(`src/policy/withinLimit.ts`), and above it the engine leaves the payment for the CFO (`gatewayAloneRefusal`,
`src/policy/aloneCap.ts`).

**Every rule, every rail (26 December).** [test/policy-every-rail.test.ts](../../test/policy-every-rail.test.ts) has a line for
every key of the CFO's policy: the test that shows Purser's code refuses, and for the bank gateway, the cards and Alta's
mandate either that they hold the same limit or why they need not. A new key without a line fails the tests. Where a rail has
the limit too, it is asked the same payment: a card at the bank declines a cent over the limit the CFO lowered, and Purser
never says yes to what the mandate on chain refuses. The one rail that can be wider is Alta's: above a lowered cap Purser
refuses before the chain is asked.

**What it is not.** When an engine is taken over, the gateway caps what leaves without a signature; it does not know the
company's own, lower limit (`PolicyExp_engine_taken`). The CFO's key is taken as known to the gateway here; in the code it
is the first one a company shows. The engine's other holds (four eyes, anomalies, sanctions, the payee's cooling-off) are
not asked of the gateway. A replacement of a failed payout, batches and conversions are only in the gateway's own tests.
Airwallex's own controls on its side, and Alta's, are not modelled.

## The two hybrids: a sealed file's key, and a post-quantum leg bound to a passkey (25 December 2026)

Purser joins a classical and a post-quantum algorithm in two places (P03-034). Both have a model here; the rules are
operators of [formal/HybridGuard.tla](../../formal/HybridGuard.tla).

**The combiner.** A file sealed to its owner ([pq-encryption.md](../security/pq-encryption.md)) has a key derived from
ML-KEM-768 and X25519 (X-Wing), and in a two-family suite from a second KEM as well.
[formal/PurserHybridSeal.tla](../../formal/PurserHybridSeal.tla) is symbolic: the adversary breaks one leg after another and
then knows that leg's secret, writes X25519 ciphertexts in other bytes for the same secret, and has the owner's program open
any envelope but the sealed one and tell what key came out. `SecretWhileOneLegStands`: the key is known only when every
leg has fallen. `KeyBindsTheEnvelope`: two different envelopes never give the same key. `OpenWhenAllFall`: with every leg
broken it is known, so the first property is not empty.

**The enrolment.** [formal/PurserLegBinding.tla](../../formal/PurserLegBinding.tla): from some day on the adversary signs as
any passkey (ES256), and has ML-DSA keys of its own. The passkey and the new leg both sign the binding; after the
company's first leg a passkey's leg is replaced only on its own signature, a passkey without one gets it only on another
active leg's, and with none left only after a recovery that cooled off. `NoThiefLeg`: the adversary's key is never bound
beside anyone's passkey; `NoThiefApproval`: so it approves nothing.

| Run | Result |
| --- | --- |
| `HybridSeal.cfg` (X-Wing; both legs may fall) | holds: 24 distinct states (57 generated), depth 4 |
| `HybridSealTwoFamilies.cfg` (X-Wing and a second family; all three may fall) | holds: 144 distinct states (515 generated), depth 5 |
| `SealBug_first_leg_only` (the key from ML-KEM alone) | caught: `SecretWhileOneLegStands` violated |
| `SealBug_or_combiner` (either leg opens the file) | caught: `SecretWhileOneLegStands` violated |
| `SealBug_x_not_bound` (X25519's ciphertext left out of the hash) | caught: `KeyBindsTheEnvelope` violated |
| `SealBug_second_not_bound` (the second family's ciphertext left out) | caught: `SecretWhileOneLegStands` violated |
| `SealExp_mlkem_twin` (assumption dropped: ML-KEM never gives one secret for two ciphertexts) | caught: `KeyBindsTheEnvelope` violated |
| `LegBinding.cfg` (3 passkeys, nobody inside, every rule on) | holds: 129 distinct states (1,316 generated), depth 8 |
| `BindBug_passkey_alone` (a leg binds on the passkey alone) | caught: `NoThiefApproval` violated |
| `BindBug_any_vouch` (any leg replaces any other) | caught: `NoThiefLeg` violated |
| `BindBug_open_when_gone` (with every leg gone the next binds as the first) | caught: `NoThiefLeg` violated |
| `BindExp_first_leg_late` (assumption dropped: the first leg is bound before the quantum computer) | caught: `NoThiefLeg` violated |
| `BindExp_owners_not_watching` (assumption dropped: the owners watch the recoveries) | caught: `NoThiefLeg` violated |
| `BindExp_insider` (assumption dropped: nobody inside holds a leg for the adversary) | caught: `NoThiefLeg` violated |

**Tied to the code.** TLC prints what the operators decide on 83 inputs ([formal/vectors/hybrid.json](../../formal/vectors/hybrid.json)),
and [test/formal-hybrid-conformance.test.ts](../../test/formal-hybrid-conformance.test.ts) replays them. 12 on the key: it is
recomputed with Node's own hashes from the legs' secrets, some unknown, and is the real key only when all are known. 12 on a
changed envelope, for X-Wing and for X-Wing with FrodoKEM: among them X25519's ciphertext with the bit that RFC 7748 ignores
turned over, the same shared secret in other bytes, which does not open. 59 on a binding, against `finishPqLeg`. All 83 agree.

**What it is not: a proof of the cryptography.** The model says what follows when a hash gives one output per input and a
leg that stands gives nothing away. That ML-KEM, X25519 and SHA-3 are so, and with what margin, is the X-Wing draft's
argument, not checked here. `SealExp_mlkem_twin` shows what X-Wing leans on: it leaves ML-KEM's ciphertext out of its hash
because ML-KEM binds it itself; the two-family combiner puts everything in and leans on nothing. And
`BindExp_first_leg_late` says why the first post-quantum leg is bound now: a passkey's signature is all that vouches for it.
The signature of the terms with both legs, and that no one drops one, are in the approval model above and in
`formal/tamarin/pap1.spthy`.

## Run it

```sh
npm run formal                      # the payment model's bound and planted bugs; the approval model's mutations,
                                    # liveness and conformance vectors
npm run formal -- --bugs            # the planted bugs and the approval mutations only
npm run formal -- --approval-bounds # the approval model's safety bounds (long: see the Result table above)
npm run formal -- --write-vectors   # write formal/vectors/*.json after changing a guard or its vectors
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
