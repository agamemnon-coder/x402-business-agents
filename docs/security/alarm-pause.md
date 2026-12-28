# The alarm pause

A critical alarm pauses every payment automatically, for at most one hour. The owner is told at once. Lifting the pause
before the hour is up takes the owner's passkey. The full emergency stop stays a proposal that the owner confirms with
the passkey, so a false alarm can never freeze payments for longer than the hour. (Master checklist X-PLAN-053, the
owner's decision of 10 December 2026.)

Test money only, as everything in Purser: the Airwallex sandbox and the Alta testnet.

Since 22 December there is a third: a person's own stop, set at once with their session and lifted only with an approval
passkey ([person-stop.md](person-stop.md)). `halt()` answers all three, in this order: the CFO's stop, a person's stop,
the pause. None of them sets, lifts or shortens another.

## The pause is not the emergency stop

| | The emergency stop | The alarm pause |
| --- | --- | --- |
| Set by | the CFO, a policy change of `freeze` to `on` signed with the passkey | code, on a critical alarm (below) |
| Stored as | the CFO policy setting `freeze` (`src/policy/rules.ts` `frozen`) | rows in the audit log: `alarm_pause.armed` and the rows after it (`src/policy/alarmPause.ts`) |
| Lasts | until the CFO lifts it with the passkey | one hour from when it was armed, at most |
| Lifted early by | a policy change of `freeze` to `off`, signed with the passkey | the owner's passkey only (below) |
| Asked by | every way money leaves, through `halt()` | the same places, through the same `halt()` |

The pause never writes, lifts or reads the `freeze` setting. Arming it, its end and its lift leave the CFO's stop exactly
as it was, on or off (`test/alarm-pause.test.ts`, "the pause never sets or clears the CFO's emergency stop").

## What arms it, and why these

The pause is armed by the critical findings that also make [Sentinel Guard](sentinel-guard.md) propose the emergency
stop (`STOP_SUPPORT` in `src/guard/plan.ts`; `ALARM_PAUSE_TRIGGERS` in `src/policy/alarmPause.ts`; the test holds the two
lists equal):

| Finding (critical) | Why it pauses payments |
| --- | --- |
| `pq-verify-disagreement` | the two post-quantum verifiers disagreed or failed a self-test, so a passkey signature check may not be trusted |
| `csprng-failure` | the operating system's random generator failed its health check, so keys, nonces and request ids may not be secret |
| `code-transparency-mismatch` | a served script is not the one in the transparency log, so the approval page may show the CFO other terms than it signs |
| `key-log-event` (the alarm) | the approval key log raised its alarm: an approval key may have been added or replaced outside the ceremony |
| `injection-campaign` (critical only when a canary account was found) | someone holds data no supplier should have, and is trying to be paid with it |
| `signed-terms-tamper` (critical at three refusals; 21 Dec) | three or more payments refused because what the CFO signed was changed after the signature: someone is rewriting approved terms, approvals or payees |

Each of these says that the checks a payment relies on may be broken. That is when pausing everything for an hour,
while a person looks, is worth the cost.

On the runner, the CSPRNG and post-quantum verifier alarms arm the pause **at once**, in the process that raised them
(`wireGuardSignals` in `src/guard/runner.ts`). The others arm it at Sentinel Guard's next pass, within five minutes.

Deliberately **not** triggers:

- **Signature bursts, API abuse, anomaly scores and a payee's changed bank details.** Each names a target, and the
  guard's narrow actions already hold it: a payment held, a payee frozen, an agent paused, a step-up. Several of these
  are also easy for an outsider to cause (failed passkey attempts, API requests). They must not become a way to stop a
  company's payments.
- **An audit chain that no longer verifies, or a ledger that no longer matches its signed checkpoint.** These already
  refuse every payment, for as long as they last (`ledgerRefusal` in `src/audit/checkpointer.ts`, asked by
  `reserveSpend` and `beginExecution`). That is longer than an hour, and only a verifying chain lifts it.
- **Purser Sentinel's drift alarms** (`src/sentinel/alarms.ts`). They are high or medium, about posture records, not a
  live attack.

## How long, and how often

- **One hour, never longer.** The end is the armed audit row's own time plus `ALARM_PAUSE_MS` (60 minutes). Nothing
  stored can lengthen it: the `expires_at` in the row is only informative, and a row that claims a later end still ends
  an hour after it was armed. A new alarm while a pause stands extends nothing; it is recorded against the standing
  pause (`alarm_pause.not_extended`), and it does not arm another one after this one ends.
- **Armed mid-operation, it still holds.** A pause armed after the clock an asker holds (an agent's wake, or a
  payment, that started before it) counts as standing for that asker. It fails closed, and still ends one hour after
  its own time (`armedStands` in `src/lib/alarmPauseCore.ts`).
- **Each alarm is handled once.** Only an alarm newer than the last one handled can arm a pause. The guard reads a
  24-hour window, so the same finding is seen many times; it arms nothing the second time (`seen`).
  - The alarm's time is that of the event that makes the finding critical. For an injection campaign that is the
    canary trip, not the cheap injection flags beside it (`alarm_at`, `src/guard/detectors.ts`), so more flags neither
    re-arm the pause nor page the owner again.
  - An alarm dated in the future is taken as now.
- **The pause's id** is `ap-` and the armed row's place in the audit chain, unique whatever the clock says.
- **At most three pauses in 24 hours** (`ALARM_PAUSES_PER_DAY`). Past that, a critical alarm pauses nothing. It writes
  `alarm_pause.limited`, alerts the owner, and the guard proposes the emergency stop as before. So an attacker who can
  raise alarms gets at most three hours of pause in a day without the owner deciding, with the passkey, to stop the
  company's payments. Three is enough to cover a real incident that recurs while a person looks, and few enough that a
  false alarm cannot keep a company from paying for a working day.

## Where it is asked

Wherever the emergency stop is asked, through one function: `halt(db, now)` in `src/policy/rules.ts`. It answers the
CFO's stop first, then the pause. Each asker keeps its own words for the stop and says `alarm_paused: ...` for the pause.

- **The agents.** Before signing on Alta: `capRefusal`, `purserRefusal`, `stopRefusal`. Before a card purchase:
  `reserveSpend` and `policyAllowsCard` (no window opens, and the card sync keeps the card frozen). Also the invoice
  check, the Airi rail's offer, task cards (Ask Purser) and the ICC and Airi purchases.
- **The executors.** Each asks when its execution begins and again immediately before every create at the bank (the
  `holdReason` of `src/executors/invoicePayment.ts` and `supplierPayment.ts`, the FX conversion, the bank file, the
  payee micro-verification). Then the rail asks once more, right before the create (`railStop`, audited as
  `transfer.held_before_create`).
- **Also:** what the agent pays alone (`src/ap/pay.ts`), the payout plan, the MCP firewall, the treasury's FX proposal,
  the hub's check, quarantine returns, and the autonomous agents' wake-up.
- **Purser Cloud's engine.** The rail is handed `railStop`, and the Airwallex sandbox mirror is handed `halted()`.
- **Purser Cloud's card desk** (`POST /v1/cards/actions` and its `/sign`, `stopRefusesCard` in `cloud/src/app.ts`).
  - With an engine, it asks the engine's `alarm_pause`.
  - For a company whose runner keeps the books, it asks the runner's synced pause: an `alarm_pause.armed` row of the
    last hour that no `alarm_pause.lifted` row names. A row it cannot read refuses.

The test `every asker of the emergency stop asks the alarm pause too` in `test/alarm-pause.test.ts` holds this list
complete. No file in `src/` or `cloud/src/` may ask `frozen()` alone, except those that only show the CFO's stop or
propose it (the list is in the test, each with its reason). The same holds for every other read of the stop: the
engine status's `emergency_stop.on`, `stopState` and a synced `freeze` row. Every way money leaves that asked the stop
before 10 December asks `halt()` now.

## Lifting it before the hour is up

Only the owner's passkey lifts it.

- **On the runner.** Run `npm run policy -- set alarm_pause off`, then approve it with the passkey. It is a policy
  change whose `from` is the standing pause's id, so the signature covers exactly that pause.
  - A typed hash prefix never lifts it, even on a ledger with no passkey enrolled: `alarmLiftRefusal`, asked by
    `executePolicyChange` and `executePauseChange`.
  - Code, an agent or a model cannot propose it as anything but `off`.
  - A signed lift of a pause that has ended is refused, and never lifts a newer one.
  - The lift is always a loosening (`loosens()`), so the phone cannot approve it as a tightening.
- **In Purser Cloud.** The pause is an active row under Security, Sentinel Guard. Undoing it is
  `POST /v1/security/guard/{id}/undo`, the existing owner confirmation: a signed-in owner with a **fresh passkey
  assertion** (`src/guard/undo.ts` refuses without one). The Worker passes that proof down to the company's engine
  (`alarmPause` "lift"). The engine checks it again (`liftAlarmPauseByOwner`, `ownerProofRefusal`) and lifts nothing
  unless all of these hold:
  - the proof is this company's;
  - it is an owner's;
  - it is fresh: the step-up token behind it was issued under five minutes ago (its signed issue time, never the
    Worker's now);
  - it names the pause that stands now.

  An engine that cannot be reached lifts nothing: the undo is refused and the row stays active. Only the engine says
  whether a pause still stands, never the Worker's clock. A row is marked undone, or closed at the guard's next pass,
  only once the engine no longer holds that pause.

Lifting the pause never lifts the CFO's emergency stop, nor a person's stop.

## The owner is told at once

- **On the runner,** through the owner's existing alert channels, the ones the uptime monitor uses: `UPTIME_NTFY_URL`
  (ntfy, urgent priority), `UPTIME_EMAIL_WEBHOOK_URL` and `UPTIME_SLACK_WEBHOOK_URL` (`src/ops/alarmNotice.ts`). The
  owner is told when it is armed, when it is not armed because of the daily limit, and when it ends by itself.
  - Each notice goes out once per key. The limit's alert is keyed by its window (when the oldest of those pauses leaves
    the 24 hours), so it pages once per window, however many alarms come in it.
  - Each notice is audited as `alarm_pause.notified`, with each channel's outcome and never a URL or a token.
  - With no channel set, nothing is sent and the row says so. `/health` still raises `alarm_pause` (critical, so 503),
    and the uptime probe pages on that.
- **In Purser Cloud,** through the company's live alert targets: e-mail, Slack, Teams and WhatsApp
  (`dispatchGuardAlert`).
  - Since 24 December it also goes to every owner's own e-mail address (`tellEveryOwner`), so a company without an alert
    target hears it too. The guard records how many people or channels took it; when nobody did, it tries again,
    and when one owner's mail failed, it tries that owner again. An owner who was deactivated gets none of it.
  - The alert's key is idempotent per pause, and per limit window.
  - The words are English or Dutch and say what happened, how sure Purser is, what is stopped and what to do
    (`cloud/src/guardWords.ts`). What was approved or sent since the alarm began is counted from the audit rows, never
    promised.
  - It is sent before the guard's own row is written, so a failed write never keeps the owners from being told.

## What the audit log shows

| Event | Written when |
| --- | --- |
| `alarm_pause.armed` | a pause is armed: its id, trigger, finding, the alarm's time, the reason and the end |
| `alarm_pause.not_extended` | an alarm while a pause stands |
| `alarm_pause.limited` | a critical alarm past the daily limit: nothing paused |
| `alarm_pause.lifted` | the owner lifted it with the passkey: the proposal or the Cloud undo, and the approver |
| `alarm_pause.expired` | it ended by itself (written at the guard's next pass; the state never depends on it) |
| `alarm_pause.notified` | a notice went to the owner's channels, and what each answered |
| `transfer.held_before_create` | the rail refused a create while it stood (as for the emergency stop) |

## Tests

`test/alarm-pause.test.ts` runs without the network; the owner's channel is a fake fetch.

- **Refusals.** While paused, a payment is refused at every asker it can reach: the agents' Metal and card paths, a
  resumed reservation, the invoice, supplier, FX and bank-file executors, the rail and the card policy. A lift without a
  passkey is refused, and so is a lift of a pause that has ended. Code cannot switch the pause on through the policy.
- **Ends and lift.** Every asker is clear 60 minutes after the pause was armed, and none is a second before. A stored
  expiry cannot lengthen it. A lift with the owner's passkey is accepted.
- **Limits and the stop.** The re-arm limit is three a day. The pause never sets or clears the stop.
- **Wiring.** Sentinel Guard's pass and the CSPRNG alarm arm it, and the owner is told on ntfy. The list of askers is
  held complete.
- **Mid-operation.** A pause armed during an agent's wake blocks its next tool call. An approved payment during the
  pause makes no create at the bank, and is paid once the hour is over. A lift riding along a pause of an agent
  without a passkey is refused (`executePauseChange`).
- **Dedupe and the limit path.** A canary trip's alarm is not renewed by later injection flags, and an alarm dated in
  the future is taken as now. Past the limit, the emergency stop is proposed and the owner is alerted once per window.

`test/alarm-pause-cloud.test.ts` covers Purser Cloud:

- **Arming.** The guard arms the pause in the engine and alerts once. Another company is untouched. The engine refuses
  an unknown trigger.
- **The card desk.** It answers 409 on `/v1/cards/actions` and on `/sign` while the pause stands.
- **Lifting.** The engine refuses a lift with no proof, a stale proof, another company's, an admin's, or a pause id
  that does not stand. The route refuses one without a fresh assertion or with an API key. An unreachable engine
  lifts nothing. The owner's undo with a fresh assertion lifts it.
- **Alerts.** `cloudPort.pausePayments` alerts even when its own row cannot be written.

`test/agent-cards.test.ts` covers the runner's synced pause at the card desk.
