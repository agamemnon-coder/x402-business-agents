# Sentinel Guard

Sentinel Guard is the always-on security agent of Purser. It watches what has already happened, every few minutes, and
when it sees an attack it **tightens**: it holds a payment, pauses an agent, freezes a payee, asks for a fresh passkey
check before the next approval, alerts the owners, or opens an incident. It never approves, pays, releases, lifts or
loosens anything, and it never changes a limit. Every action is logged, and only a person with a passkey can undo it.

Purser Sentinel ([sentinel.md](sentinel.md)) measures the posture of the repository from committed records. The guard
watches a running company. They share the severity words and the drift alarms. The guard's missed canary is one of
Sentinel's drift alarms (`guard-canary-missed`).

Test money only, as everything in Purser: the Airwallex sandbox and the Alta testnet.

## What it does, in order

Each pass does these five steps.

1. **Read.** It reads each active company's own rows for the last 24 hours: in Purser Cloud, the security log, the
   company's security events and the audit rows its engine synced; on the runner, the audit log. Every query carries
   the company's id (invariant 4). Each row becomes a typed event and is parsed with zod
   (`src/guard/types.ts` `toGuardEvent`, `src/guard/events.ts`). Only ids, kinds, short codes and a score are kept.
   Free text is dropped before anything reads it: an invoice's words, a memo, a reason sentence, a payload. A payee
   name becomes a key made of letters, digits and dashes.
2. **Detect.** Deterministic detectors run with no model and no clock except the one handed in
   (`src/guard/detectors.ts`). The events are split by company first, so a finding never mixes two companies'
   evidence. Each finding is typed: its kind, company, severity, the event ids behind it and a one-line summary
   written by code.
3. **Triage (optional).** Claude reads one company's findings and groups them into incidents. It ranks the incidents,
   explains each one in plain words and suggests actions from the fixed list (`src/guard/triage.ts`). It never decides
   anything.
4. **Plan through the gate.** Code's playbook (`src/guard/plan.ts`) names the action each finding supports. A model
   suggestion is kept only when a detector finding of this company, of a matching kind and severity, names the same
   target. The executor asks the gate again right before each action. Then the hourly cap applies.
5. **Act and log.** The guard acts through a port that can only tighten (`src/guard/guard.ts` `GuardPort`). Every
   action, refusal, cap and proposal goes into the audit chain and is written as a security event.

## The detectors

| Kind | Reads | Severity |
| --- | --- | --- |
| `signature-burst` | failed or refused passkey and signature attempts, per credential and per company, in 15 minutes | 3 / 5 / 20 on one credential: medium / high / critical; 5 / 10 / 25 across the company |
| `payment-refusals` | refused or blocked payments, grouped by reason code | 3: medium, 10: high |
| `new-payee` | a payee added | low; high with a payment to it within a day; critical if its bank details changed too |
| `bank-details-change` | a payee's bank details changed | medium; high with a payment to it within a day; critical if changed more than once |
| `velocity-spike` | an agent stopped by its velocity limit, or proposing 20 / 50 payments in an hour | high; medium / high |
| `anomaly-score` | a payment held as an anomaly, or scored 0.7 and above | high; critical at 0.9 |
| `key-log-event` | the approval key log's alarm, or approval or log keys changed | alarm: critical; one change: medium, more: high |
| `notary-trouble` | notary bad answers, partner bad answers, disagreement, unavailability | 1: medium, 3: high |
| `device-attestation-failed` | a Purser OS laptop quote that failed its policy (`notary.device_attestation_failed`) | 1: medium, 3: high |
| `device-boot-changed` | its measured boot is not the one the policy allows: changed or rolled back (`notary.device_boot_changed`) | 1: high |
| `witness-trouble` | a key-log head a cosigning witness did not take (`witness.unavailable`) | 1: medium, 3: high |
| `witness-split-view` | a head a witness refused as not extending what it saw (`witness.disagreement`) | 1: critical |
| `code-transparency-mismatch` | served code that does not match the transparency log | critical |
| `pq-verify-disagreement` | the two ML-DSA verifiers disagreed, or a self-test failed (`pq.verify_disagreement`) | critical |
| `csprng-failure` | the CSPRNG health check failed | critical |
| `api-abuse` | rate-limit hits, auth failures and access refusals | 50 / 200 / 1000: medium / high / critical |
| `webhook-signature-failure` | inbound webhooks whose HMAC did not check | 1 / 10 / 50: low / medium / high |
| `sentinel-drift` | Sentinel drift alarms, including the guard's own missed canary | the alarm's own (high) |
| `supply-chain-alert` | supply-chain advisories present in records (`supply_chain.alert`, `advisory.open`) | the record's own, medium if none |
| `injection-campaign` | documents flagged for prompt injection, suspected invoice fraud, canary trips | 1: medium, 3: high; any canary trip: critical |
| `account-takeover` | an owner recovery, or an approval key added or removed, then within a day a payee whose bank details changed or a new payee (11 Dec) | alone: low; with the payee change: high; with payments to that payee: critical |
| `alert-silencing` | an alert target or chat hook removed, then within a day a payee change (11 Dec) | alone: medium; with the payee change: high; with payments to it: critical |
| `tamper-alarm` | the audit chain's tamper alarm; the engine's audit checkpoints started afresh (11 Dec) | tamper: critical; checkpoints afresh: high |
| `signed-terms-tamper` | a payment refused because what the CFO signed was changed after the signature: `execution.blocked` for changed terms, no signature or a rewritten ledger, `execution.refused_unsigned`, and the submit seal at the create (`transfer.held_before_create`, code `submit_seal`; 21 Dec). Counted by payment (distinct proposals), never by log row; notaries that did not co-sign (check `notary_unsigned`: an outage looks the same, and so does a co-signature under an earlier verified version of the notary policy or from a since revoked partner) are not counted; a forged or unpinned co-signature or a broken policy chain (`notary_tampered`) is critical at once, and `/health` shows it critical | 1 payment: high, 3 payments: critical |
| `impossible-travel` | one passkey (credential) used from two countries within an hour: Purser Cloud records the country of each `passkey.success`, never more (21 Dec) | two countries: high; three or more: critical |
| `off-hours-control-change` | who can do what changed (passkeys, keys, people, roles, alert targets) outside the company's working hours or on a weekend; runs only where the company's hours are given, never on a guessed time zone: on the runner its setting `sentinel.work_hours` ("60,7,19": offset in minutes, start and end hour); dormant in Purser Cloud, which keeps no company hours yet (21 Dec) | 1: medium, 3: high |

The thresholds live in `src/guard/detectors.ts` only. They change in a reviewed pull request.

## What it may do, and what each action needs

| Action | Supported only by | At least | Target |
| --- | --- | --- | --- |
| `hold_payment` | signature-burst, new-payee, bank-details-change, anomaly-score, injection-campaign, payment-refusals, account-takeover, alert-silencing, signed-terms-tamper | high | a payment the finding names |
| `pause_agent` | velocity-spike, injection-campaign, anomaly-score | high | the agent the finding names |
| `freeze_payee` | new-payee, bank-details-change, account-takeover, alert-silencing | high | the payee the finding names |
| `require_step_up` | signature-burst, api-abuse, key-log-event, account-takeover, signed-terms-tamper, impossible-travel, off-hours-control-change | high | the company |
| `alert_owners` | any | medium | the company |
| `open_incident` | any | medium | the finding |

Code runs an action only when a deterministic finding of **this company, of a matching kind and severity, naming that
target** supports it. A finding made by the daily canary supports nothing.

**The emergency stop is not an action.** The guard can only propose it, when a critical finding of the kinds
`pq-verify-disagreement`, `csprng-failure`, `code-transparency-mismatch`, `key-log-event`, `injection-campaign`, `tamper-alarm` or `signed-terms-tamper` calls
for it.

- **In Purser Cloud,** the proposal is a row the owner sees under Security. "Review and confirm with your passkey"
  opens the existing stop card. Since 22 December that card stops every payment at once with the person's session
  (`POST /v1/engine/payment-stop`), and starting again takes an approval passkey. The CFO's signed stop
  (`POST /v1/engine/emergency-stop`) stays for whoever calls it.
- **On the runner,** the proposal is an ordinary pending policy change (`freeze` to `on`, created by `purser-guard`).
  Nothing stops until the CFO approves it with the passkey.

This keeps the guard from being turned against the company. An attacker who can make findings cannot use the guard to
stop the company's payments.

A **person** can stop them at once since 22 December: a signed-in owner, or whoever may approve, with no signature
([person-stop.md](person-stop.md)). The guard, an agent or an API key cannot use that route.

**The alarm pause (10 December, X-PLAN-053).** Before it proposes the stop, the same critical finding pauses every
payment automatically, for at most one hour, and the owner is told at once ([alarm-pause.md](alarm-pause.md)). The port
does this through `pausePayments`. The pause is not the stop. It never writes the CFO's `freeze` setting. It ends by
itself after an hour, and an alarm while it stands extends nothing. Lifting it early takes the owner's passkey: on the
runner a policy change of `alarm_pause` to `off`, in Purser Cloud the guard's undo (below). Past three pauses in 24 hours a
critical finding pauses nothing; only the alert and the proposal remain. So the guard can hold a company's payments for
at most three hours a day without the owner deciding, with the passkey, to stop them.

## What the model sees and does

- **The model.** The model is `claude-opus-5-5` (`GUARD_MODEL_DEFAULT`), the strongest evaluated model, pinned. The
  owner may set another evaluated model:
  - on the runner, with the `GUARD_MODEL` environment variable;
  - in Purser Cloud, with the `GUARD_MODEL` var.

  A model off the evaluated list is refused. The pinned default is used instead, and the pass's note says so.
- **The connection.** The model is reached through the repository's existing access. On the runner, that is the agent
  loop (`src/agents/loop.ts`, agent `purser-guard`), whose one tool is `submit_triage` and changes nothing. In the Cloud,
  it is the Worker's Messages client (`cloud/src/ask/model.ts`), which now takes the model asked. The guard adds no new
  client.
- **Its input.** It sees one company at a time, built from the typed fields only: kind, severity, count, subject
  tokens, evidence ids and code's summary. Each string is scrubbed of key material and token shapes. If anything still
  looks secret, the call is not made (invariant 7).
- **Its answer.** The answer is parsed with zod in strict mode. An action off the list (`approve`, `pay`, `lift`, ...),
  an extra field or a wrong shape refuses the whole answer, and the pass goes on with the detectors alone
  (invariant 6). Each dropped suggestion is logged.
- **With no key,** there is no triage, the pass says so, and the detectors' playbook still runs.
- **In the Cloud,** a company's findings are triaged only when they changed since its last triage, and at most 4 times
  an hour.

## Self-protection

- **The cap.** A company gets at most 10 tightening actions an hour (`GUARD_ACTIONS_PER_HOUR`). Past it, the guard only
  alerts, and every capped action is logged. A restriction that still stands is never taken twice.
- **An undo stands.** What a person undid is not done again on the same evidence (`src/guard/guard.ts afterUndo`). A
  freeze or a hold comes back only when something new happens to that payee or that payment after the undo, or when
  another finding has evidence the undone action did not answer. An ordinary first day (an approval key added, the
  first supplier asked for) can freeze that supplier once; the owner's undo then ends it.
- **The daily canary.** Once a day the guard injects a synthetic signature burst and a canary trip into a company that
  does not exist (`t_guard_canary`; `src/guard/canary.ts`). The detectors must find both, and the playbook must still
  plan an alert. No action is ever taken on it. A canary that goes unseen, or no canary seen for more than 26 hours, is
  Sentinel's drift alarm `guard-canary-missed`:
  - in the Cloud, it is also an `integrity.alarm` in the platform's security log, recorded once a day;
  - on the runner, it is a `sentinel.drift_alarm` row, which the next pass's `sentinel-drift` detector reads.
- **No credential, no approval power.** `src/guard/` imports no rail, no payment executor and no signer, and calls no
  approval (held by `test/sentinel-guard.test.ts`). Of the company's engine, the Cloud adapter (`cloud/src/guard.ts`)
  reaches five methods only: the hold, the freeze, which payees are frozen, the alarm pause and the status (`GuardEngine`). The port has no method that undoes, releases, lifts, approves or pays.
- **A chained log.** In the Cloud, each company's guard log is a SHA-256 chain (`guard_log`; `guardLogIntact`). On the
  runner, the guard writes into the audit chain itself, as actor `purser-guard`.

## Where a restriction holds, and how a person undoes it

### Purser Cloud

A restriction is an active row of `guard_actions`. `guardGate` reads it on four engine routes:

| Route | What the gate refuses |
| --- | --- |
| `POST /v1/engine/proposals/{id}/approve` | a held payment or a frozen payee (423), whether it is one payment, a file for the company's own bank or a batch with one such line; with a guard step-up, an approval without a fresh passkey assertion (403 `step_up_required`) |
| `POST /v1/engine/proposals/{id}/release` | the same as approve |
| `POST /v1/engine/invoices/{id}/pay` | everything, while the `payer` or `treasury` agent is paused (423) |
| `POST /v1/engine/batch` | everything, while the `payer` or `treasury` agent is paused (423) |

A **policy change that only tightens is never gated**, so the CFO's own stop and pause work in an incident. One that
loosens the policy (src/policy/loosens.ts; unknown counts as loosening) meets an active `require_step_up` like an
approval; the payment restrictions (a hold, a frozen payee, a paused agent) do not apply to it (`cloud/src/guard.ts guardGate`).

A held payment is also held **inside the company's engine** (the engine method `guardHold`, which sets the same
`guard.hold.<proposal>` setting the runner reads). A payment the CFO approved before the hold, waiting out its cancel
window, therefore does not run when the window ends, nor on a retry or a release: the engine's `beginExecution`
refuses it. The owner's undo lifts the hold in the engine first, and the payment then runs when its window ends, with
every check asked again (`test/sentinel-guard-cloud-window.test.ts`).

A **frozen payee** is frozen inside the engine too, before the row is written (the engine method `guardFreeze`, which
sets `guard.freeze.<payee>`). `beginExecution` then refuses every payment to it, on every route: after a signature, at a
retry, when a cancel window ends, for a proposal of an outside agent. An agent never pays it alone. It is asked again
right before the create at the bank, and before every later create for the same payment: the resend after a lost answer,
the retry after a refused fee and the replacement of a failed payout (`src/executors/replaceFailed.ts`). It is asked
before a bank file is handed out, before the one cent that verifies an account, and before an agent's own card or
testnet purchase, by the merchant's name; within the limit on the Airi rail when it is asked for and again before the
checkout pays. After a restart a payout the bank already has is looked up and adopted, which moves no money; one it does
not have is not sent and stays SUBMITTING (`test/guard-freeze-payee.test.ts`, `test/submit-seal.test.ts`,
`test/replace-failed-payout.test.ts`, `test/airi-purchase.test.ts`, `test/icc-purchase.test.ts`,
`test/open-banking-pis.test.ts`, `test/payee-cooling.test.ts`, `test/engine-agents.test.ts`).

- **Who counts as the payee** (`src/policy/guardHold.ts frozenPayee`): every payee name in the signed terms, a batch's
  lines included, never the facts on screen. Names are compared without their legal form, accents, dots and spaces, so
  another spelling is the same payee. Two companies that differ in the legal form only are one payee here: the freeze
  then holds too much, never too little.
- **By account as well.** A payment to any account on file under the frozen name, a replaced one too, is refused under
  whatever name it carries. A supplier renamed after the freeze does not slip out. A new name at a new account is a new
  supplier, which the checks for a new supplier handle.
- **Not done is not reported.** When the engine cannot be reached or refuses, no freeze is recorded, the guard's log says
  why, and the next pass tries again.
- **When the engine opens** it freezes every payee whose row is active before it does anything else
  (`cloud/src/engine/freezesKept.ts`): freezes made before 22 December 2026, and all of them after a restore. A database
  that cannot be read keeps the engine shut.
- **A freeze always has a row an owner can undo.** When the engine opens and in every pass of the guard, each payee the
  engine holds frozen without an active row gets one (`cloud/src/guard.ts rowsForFrozen`): after a restore to before an
  undo, after a restart halfway an undo, or when the row could not be written. Nothing is ever freed by that.
- **The undo** closes its row, looks whether another freeze of the payee is left, and if none is, frees the payee in the
  engine. When the engine does not do that, the row is put back and the undo answers that it failed. A payment refused in the meantime stays approved, and a person tries
  it again. A batch refused after its signature is not run again: it is cancelled, and its invoices are signed anew.

- **Undo:** `POST /v1/security/guard/{id}/undo`. It takes a signed-in owner with a fresh passkey assertion. The sign-in
  alone does not count, and a key cannot call it (`ASSERTION_ROUTES`, `SESSION_ONLY_ROUTES`). Every owner is told.
- **See it:** the command centre `#/security` shows a **Sentinel Guard** section first: live incidents, the actions
  taken (with undo), the proposals waiting for the owner, the canary, and whether the log chains. Everything else on it
  is read-only.
- **Schedule:** the guard runs on its own cron, `*/5 * * * *` (`cloud/wrangler.jsonc`), and after the daily jobs.

### The runner

A restriction is a CFO policy setting (`src/policy/guardHold.ts`):

| Setting | Effect |
| --- | --- |
| `guard.hold.<proposal>` | the payment never begins: `beginExecution` refuses and records `execution.guard_held` |
| `guard.freeze.<payee>` | no payment to that payee begins |
| `guard.pause.<agent>` | `paused()` is true, so the agent's payments are refused before signing |

- **The guard** switches a restriction on. It never writes "off".
- **Undo:** a policy change to `off`, which the CFO approves with the passkey over its exact terms. `loosens()` counts
  it as loosening.
- **Never held:** a policy change, and a restart's resume of a payout already under way. That payout settles by lookup,
  so it is never paid twice (invariant 3).
- **Schedule:** `runnerGuardPass(db, ...)` (`src/guard/runner.ts`) is the pass. The runner's loop
  (`npm run autopilot`) calls it every five minutes; `PURSER_GUARD=off` leaves it out. It triages only when
  `KIT11_ANTHROPIC_API_KEY` is set.

## The weekly drill

`.github/workflows/guard-drill.yml` runs every Monday. It runs `npx tsx scripts/guard-drill.ts`, which replays the
recorded attack scenarios in `test/fixtures/guard-drill/` against the guard offline, on stand-ins and with no model:

- signature-burst brute force;
- injection campaign;
- payee-swap fraud;
- notary outage;
- PQ verifier disagreement.

It fails if any scenario goes undetected or misses an expected action. It also runs the guard's tests. The job holds no
secret and has `contents: read` only. Harden-Runner blocks all egress except GitHub and npm, and every action is pinned
to a SHA.

## What it cannot do (honestly)

- **It sees only what was recorded.** A signal with no event behind it, in the window it reads, is invisible to it.
  These are written at their sources, each with ids and codes only (`test/sentinel-guard-sources.test.ts`):

  | Event | Source | Where it is read |
  | --- | --- | --- |
  | `csprng.health_failed` (`code`: `no_webcrypto`, `all_zero`, `repeated_byte`, `equal_draws`) | `src/crypto/random.ts` (`onRandomnessFailure`) | the runner's audit log, in the `npm run autopilot` process (`wireGuardSignals`) |
  | `pq.verify_disagreement`, `pq.self_test_failed` | `src/crypto/pqVerify.ts` (`onPqDisagreement`) | the same |
  | `code_transparency.refused`, `transparency.mismatch` | the deploy gate and the post-deploy code check (`src/codeTransparency/gate.ts` `transparencyGuardEvents`, `scripts/deploy.ts`) | a local file, `PURSER_GUARD_EVENTS` (default `data/guard/events.jsonl`, outside git), read by the runner's pass |
  | `notary.unavailable` (`unreachable`, `http_5xx`, `partner_unreachable`), `notary.disagreement` | `src/notary/client.ts` | the audit log (the runner's, or the engine's, synced to the Cloud) |
  | `anomaly.scored` (rule codes, a score) | the anomaly hold (`src/policy/approvals.ts`) | the same |

  The limits of this:
  - `anomaly.scored` carries the rules' score (0.8 for one rule, 0.9 for two or more, 0.95 for an amount that cannot be
    read). The fraud-defense model, when it is merged, can write its own score into the same event.
  - **`supply_chain.alert` stays silent:** nothing in the repository produces it at run time. Supply-chain findings live
    in Purser Sentinel's records and in CI, not in a company's events.
  - **The Cloud guard does not see** the deploy's records file, or the CSPRNG and PQ alarms of the Worker's own
    process. Only the runner wires those. A CSPRNG failure in the Worker still refuses every secret it would have drawn.
  - `notary.bad_answer`, `velocity.tripped`, `payment.anomaly_held`, the payee events, `keylog.*`,
    `document.injection_flagged`, canary trips and the security log's kinds were already emitted.
- **It is after the fact.** It runs every five minutes, not in the request path. A payment already approved and paid
  inside those minutes is not stopped by it. The money path's own checks are what stop a payment in real time: the
  CFO's signature, the hash re-check, the canary tripwire and the velocity stop.
- **Some of the Cloud's enforcement is at the routes only.** A held payment, a frozen payee and the alarm pause are
  enforced inside the engine, also for a payment already approved. The rest is not:
  - A payee whose name has no Latin letter or digit gets no freeze: the guard's key for a payee keeps only those.
    When a freeze was due, the owners get an alert of its own that says so; the payments behind it are still held.
  - Pausing an agent other than `payer` or `treasury` is recorded and alerted, but gates nothing in the Cloud.
  - A paused agent is refused at the pay and batch routes, not in the engine: the Cloud guard writes no pause there.
- **`require_step_up` is enforced in the Cloud only.** The runner has no session to step up. There it is recorded and
  alerted.
- **The runner's guard alert** is an audit row (`guard.alert`) plus an optional callback. The runner sends no e-mail or
  chat message itself.
- **The Cloud triage's cost is not counted.** Ask Purser's client prices calls at Haiku's rates, so the guard records no
  cost. It limits itself by the hourly triage cap and the token limit instead.
- **No live run is recorded.** The cron, the triage on a real key and the alert delivery are tested against stand-ins
  only. No committed record shows the guard running on a deployed Worker yet.
- **The model can be wrong.** It can mis-group or mis-explain an incident. Its words are shown as advice, and nothing
  it says is executed. A finding it fails to rank is still acted on by code's playbook.
