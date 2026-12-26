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
   name becomes a key made of letters, digits and dashes. Since 24 December a filed payment (`proposal.created`) names
   every supplier it pays, a batch's lines included, and becomes one event per supplier
   (`src/policy/proposalParties.ts`). Before that it named none, so the guard could not see that a payment followed a
   supplier's new bank account.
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
| `key-log-event` | the approval key log's alarm, or approval or log keys changed | alarm: critical; one change: medium, more: high (medium when all are first keys of the first week) |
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
| `injection-campaign` | documents flagged for prompt injection, suspected invoice fraud, canary trips | 1: medium, 3: high; any canary trip: critical |
| `account-takeover` | an owner recovery, or an approval key added or removed, then within a day a payee whose bank details changed or a new payee (11 Dec); the finding names every such payee (24 Dec) | alone: low; with the payee change: high; with payments to that payee: critical |
| `alert-silencing` | an alert target or chat hook removed, then within a day a payee change (11 Dec) | alone: medium; with the payee change: high; with payments to it: critical |
| `tamper-alarm` | the audit chain's tamper alarm; the engine's audit checkpoints started afresh (11 Dec); an integrity alarm about the record itself: an anchor, the key log or a revocation (24 Dec) | tamper: critical; the others: high; a new company's first checkpoints: none |
| `signed-terms-tamper` | a payment refused because what the CFO signed was changed after the signature: `execution.blocked` for changed terms, no signature or a rewritten ledger, `execution.refused_unsigned`, and the submit seal at the create (`transfer.held_before_create`, code `submit_seal`; 21 Dec). Counted by payment (distinct proposals), never by log row; notaries that did not co-sign (check `notary_unsigned`: an outage looks the same, and so does a co-signature under an earlier verified version of the notary policy or from a since revoked partner) are not counted; a forged or unpinned co-signature or a broken policy chain (`notary_tampered`) is critical at once, and `/health` shows it critical | 1 payment: high, 3 payments: critical |
| `impossible-travel` | one passkey (credential) used from two countries within an hour: Purser Cloud records the country of each `passkey.success`, never more (21 Dec) | two countries that touch: medium (24 Dec); two others: high; three or more: critical |
| `off-hours-control-change` | who can do what changed (passkeys, keys, people, roles, alert targets) outside the company's working hours or on a weekend; runs only where the company's hours are given, never on a guessed time zone: on the runner its setting `sentinel.work_hours` ("60,7,19": offset in minutes, start and end hour); dormant in Purser Cloud, which keeps no company hours yet (21 Dec) | 1: medium, 3: high |
| `control-change` | who controls the money changed (24 Dec): a person's role or access, a safeguard switched off or taken away, or a payment rule. One finding for each of the three. A rule that only got tighter is none, signed or not (`src/policy/loosens.ts` says which); one that does not say what changed counts as loosened | alone: medium; with a new payee, or a payment above the old limit, within a day: high |
| `bank-outage` | the bank did not answer (24 Dec). Never counted as a refusal | 1: low, 3: medium |
| `unusual-behaviour` | a person, an API key or an agent acting far outside their own usual way (25 Dec; [below](#how-each-one-normally-acts-25-december)) | two differences: medium, or high with an act that moves money or says who may; three: high |
| `agent-overreach` | an agent that keeps trying what it may not (25 Dec): refused card charges, tools and calls the firewall stopped, per agent; an outside agent's requests in an hour | refused: 1 low, 3 medium, 10 high; requests: 5 medium, 20 high |
| `connector-trouble` | a connected tool whose description gives orders, or that changed since a person looked at it (25 Dec) | 1: medium |
| `reading-refused` | the model read a document otherwise than it says, and code did not use the reading (25 Dec) | 1: low, 3: medium |
| `strange-money` | payments from unknown senders held in quarantine (25 Dec) | 1: low, 10: medium |

**The first week (24 December).** What starting looks like is medium: told, nothing stopped. That holds for a finding made
only of first approval keys, first suppliers and the payments to them, in the company's first seven days
(`FIRST_WEEK_MS`). A changed bank account, a recovery, a replaced or removed key and every other finding alarm as on any
other day.

**Every kind has a writer.** `test/sentinel-signals.test.ts` looks for the code that writes each event kind the detectors
name. Ten had none and are gone, and with them the `supply-chain-alert` detector: supply-chain findings live in Purser
Sentinel's records and in CI, not in a company's events.

The thresholds live in `src/guard/detectors.ts` and `src/guard/behaviour.ts` only. They change in a reviewed pull request.

### How each one normally acts (25 December)

For each person, API key and agent of a company the guard keeps one short baseline (`src/guard/behaviour.ts`): on how many
days in which hour (UTC), how many days of each kind of act, how many days from which country, and the class of the
highest amount. Counts only: no single act, time, address, supplier or amount is in it. It covers 56 days without the
newest one, so today does not teach itself, and is made anew once a day over the old one (`cloud/src/guardBaselines.ts`,
table `guard_baselines`; on the runner in memory only). What a person reads is not counted. It never goes to a model:
the triage does not see these findings.

- **Who is judged.** Only who was active on at least 8 days, spread over at least 21. A new company, a new colleague and
  somebody who comes once a month are never judged. That is a gap, said here rather than guessed at.
- **What is far outside.** An hour with fewer than 2 days within two hours of it, a country seen on fewer than 2 days, a
  kind of act never done, an amount two classes above the highest. One difference alone is nothing. Two within an hour are
  told. With an approval, a payment, a supplier, a key or a rule among them, or with three differences, it is high.
- **What it does.** A person or key: each approval asks one more passkey check, until an owner lets it go. A person's own
  signature is never held. An agent: its own payment is held until an owner or the CFO lets it go with the passkey.
- **How often it is wrong.** Measured on made-up companies only ([behaviour-eval.json](behaviour-eval.json),
  `npm run guard:behaviour`): on 120 firms over 26 weeks 24 false alarms, about one for each firm in two years; none on
  the five pilot firms, whose one month leaves only 8 or 9 days on which anybody is judged. The firms and their habits are
  our own guesses. No real company's history was used, and the numbers must be measured again on real use.
- **What it finds there.** A stolen session at night from another country: 120 of 120. The same by day with a very large
  amount: 95. An agent misled into a very large payment at night: 76; by day: none. A careful insider at an ordinary hour
  with an ordinary amount: none. A company with a very large bill in the last weeks is blind to the next large one.

### An agent that drifts from its task, or keeps trying after it was stopped

Plain rules over what an agent did (`src/guard/detectors.ts`, 26 December). Nothing of what it wrote is read.

- **It tries on after its access was taken back.** `noteRefusedTry` (`src/guard/refusedTries.ts`) counts each refused try, of an
  outside agent over MCP and of an agent's token, and writes the 1st, 10th, 100th and 1,000th of an hour to the audit log, so nobody can fill the log with them. One is
  told, ten pause the agent. One of Purser's own agents that tries on after it was revoked is written down once a day
  (`src/policy/principals.ts` `authorize`) and told. Tries with a key nobody knows are one count together, told at a hundred.
- **One tool after another.** Four different tools refused within an hour are told, seven pause it.
- **Amounts that climb.** Five or more payments in a day, each larger than the one before, from at most half the CFO's
  limit to pay alone to at least eight tenths of it, and at least half of all its payments that day: told. Among many
  ordinary bills some always climb by chance, so a climb hidden among twice as many other payments is not seen. It
  runs on the runner and only tells. Looked at after every payment, ordinary bills look like such a climb on 0.2 of a hundred
  days with six bills, 3.5 with ten and 13.7 with thirty (`climbs_on_busy_days` in [behaviour-eval.json](behaviour-eval.json));
  a rule joins Purser Cloud's guard only when it is quiet on busy days too, so this one is not among its rules.
- **Outside its task.** Two payments in a day refused as outside its task mandate or task token are told, six pause it.

**How often each rule is wrong** stands per rule in [behaviour-eval.json](behaviour-eval.json) (`every_rule`), on the same
120 made-up firms (at most six payments a day each), with the small things that go wrong in an ordinary firm as we guess them: an agent that drifts 1.59
times for each firm in a year, an agent that keeps trying 0.74 times. Rules that nothing ordinary was made up for are named
there as not measured. The planted drifts were found in 120 of 120 firms, the climbing amounts in 119.

### Which attacks of the red team it sees

[guard-redteam.json](guard-redteam.json) (`npm run guard:redteam`) runs every attack of the
[red team](../redteam/coverage.md) and lets the detectors read what it left in the runner's log: 17 of 53 leave something
a rule sees, 10 of them only since 25 December. For each of the others it says why not. All 53 are stopped by another
control before money moves; this is only about whether the owners also hear of it. Two gaps were closed at the source: an
invoice with a false account or hidden text is now seen when it comes in (`ap.received`; orders to the AI in its plain text
were seen before), and an approval refused in Purser Cloud is a failed passkey check in the log, where before it was logged as one that verified.

**Still without a rule:** an agent that goes on after the emergency stop is refused before anything is written, so the
guard cannot see that it keeps trying.

## What it may do, and what each action needs

| Action | Supported only by | At least | Target |
| --- | --- | --- | --- |
| `hold_payment` | signature-burst, new-payee, bank-details-change, anomaly-score, injection-campaign, payment-refusals, account-takeover, alert-silencing, signed-terms-tamper, unusual-behaviour (an agent's) | high | a payment the finding names |
| `pause_agent` | velocity-spike, injection-campaign, anomaly-score, agent-overreach | high | the agent the finding names |
| `freeze_payee` | new-payee, bank-details-change, account-takeover, alert-silencing | high | each payee the finding names |
| `require_step_up` | signature-burst, api-abuse, key-log-event, account-takeover, signed-terms-tamper, impossible-travel, off-hours-control-change, control-change, unusual-behaviour (a person's or a key's) | high | the company |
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

A "no" answers the alarms the proposal was made on, and no others (24 December). Each proposal keeps the ids of its
alarms (`guard_proposals.alarms`) and names up to three of them, with how many more there are. A new alarm, or an older one that arrived after the
answer, makes a new proposal. While a possible takeover stands behind the alarm, the person it is about cannot give that
"no": the rule for letting go applies ("After a takeover", below). One finding keeps the ids of its newest 500 alarms.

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
  an hour. A company that turned Claude off (`POST /v1/pilot/program/claude`) is never triaged, nor one whose choice
  cannot be read: nothing of its findings goes to Claude, and the detectors and code's playbook run as always.

## Self-protection

- **The cap.** A company gets at most 10 holds, freezes and agent pauses an hour (`GUARD_ACTIONS_PER_HOUR`). Past it,
  the guard only alerts, and every capped action is logged. A restriction that still stands is never taken twice.
  - **What comes first (24 December, `src/guard/plan.ts`):** the step-up for the whole company, which the cap never
    leaves out; then paused agents; then the money that waits, a freeze of a supplier with a payment and a hold in turns;
    then the freezes of suppliers without a payment.
  - **Decoys do not use it up.** Freezes of suppliers without a payment run only while more than half of the hour is
    left. An attacker who adds ten made-up suppliers first does not leave the eleventh, the one that is paid, free.
  - Incidents have an hour of their own, also of 10, and take nothing from the stops.
  - The cap still is a cap: an attack on more suppliers and payments at once than ten stops cover leaves the rest
    unstopped for that hour. The owners are told, the step-up stands, and every payment above the limit still needs the
    CFO's passkey.
- **An undo stands.** What a person undid is not done again on the same evidence (`src/guard/guard.ts afterUndo`). A
  freeze or a hold comes back only when something new happens to that payee or that payment after the undo, or when
  another finding has evidence the undone action did not answer.
- **One company's error ends one company's turn (24 December).** It is logged, the others go on, and it comes back at the
  next pass. With more companies than one pass looks at (`GUARD_TENANTS_MAX`), each pass goes on where the last one
  stopped (`nextTurn`), also after a pass that was cut off.
- **A sign of life (24 December).** A pass writes the time when it finished without an error for more than half of its
  companies; a company with nothing to report counts as finished. `/v1/health` says `guard_ok: false` when no pass did
  for twenty minutes (`cloud/src/monitor.ts cloudHealth`), or for eighty where the deployment's configuration says that its
  only cron is hourly (`GUARD_EVERY=hourly`, the demo's; unset is twenty, and production always is). Beside it, `guard_failed` says for how many companies the last
  pass failed: a count, never a name (the log has the company). One company the guard fails for every time shows there,
  while `guard_ok` stays true for the others: watch both. It does not turn the answer into a 503: payments go on. The
  uptime monitor reads the field and tells the platform owner once when three looks in a row say so, and once when it is over
  (`src/ops/uptime.ts`, `GUARD_LOOKS`).
- **Before the long jobs (26 December).** In the hourly or daily run the guard passes before the jobs that open
  every company's engine or read a whole store, and again after the nightly autopilot on the run in which it fetched a
  company's books: those rows can be a day old. Only the wipe of the demo's visitor companies and what starts by itself
  that hour go before it, each for at most a minute: one that takes longer goes on beside the guard
  (`cloud/src/worker.ts scheduled`). It passes there during the platform freeze too.
- **An incident lasts as long as it goes on (24 December).** It takes over a higher severity. After a quiet day the same
  finding opens a new one.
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
- **After a takeover, not by the person in it (24 December, `cloud/src/guard.ts mayLift`).** What an `account-takeover` or
  `alert-silencing` finding stopped is let go by an owner who is not in the finding: somebody who
  neither did it nor got the access, an owner with a passkey since before it began. The answer is one of these:

  | The other owners since the alarm began | Who may let it go |
  | --- | --- |
  | one still has the same access | that owner, at once |
  | each one got a new way in since (a passkey, an approval key, a recovery, another e-mail address, a linked account), or is in a later finding about the same thing | one of them, 72 hours after the stop (`LIFT_WAIT_HOURS`) |
  | each one lost their access, and not by each other or themselves | that owner once they have it back; the CFO, at once; else an owner after 30 days (below) |
  | there never was another owner who could sign in, or they left by themselves | the owner in the finding, 72 hours after the stop |

  So whoever holds the account gains nothing by changing something small about the other owner, or by deactivating them.
  A corrected name is no change of access. The refusal says which it is, is logged, and leaves everything as it was. If
  the rule cannot be checked, nothing is let go. The same rule holds for the "no" to a proposed emergency stop.
  - **Who is in the finding** is read from the first event behind the stop that is about an owner, however long ago it was.
    So when another owner adds a key later and the same supplier changes again, that owner is still another owner and may
    let go after the wait; the first person may not, also not then. The same goes when both events came before the stop.
  - **Two owners who are both in it.** The guard only knows which came first, not who is honest. When the other owner's
    own key change came before the thief's, that owner is the first person: they may not let go, and the thief may after
    72 hours. Deactivate a person you do not trust within that time: then only the CFO can let go what was stopped, or
    an owner after 30 days.
  - **A thief who waits a day.** A supplier change belongs to a takeover only within 24 hours of it (`FOLLOW_MS`). Somebody
    who took over an account and changes a supplier 25 hours later is in no takeover finding, so that account may let the
    freeze go at once. And when another owner added a key less than a day before that change, that owner is the first
    person in it and the thief is "another owner". The CFO's signature above the limit is asked in all these cases.
  - **What is read.** Only the kinds of event that make or follow a takeover, from a day before the stop until now, so a
    busy company's other rows do not hide one. When there are more than 2,000 of one sort (`GUARD_ROWS_MAX`), Purser cannot
    know who may, and nobody may at once: only the 30 days below are left.
  - **An owner who never had a passkey** (invited, never signed in) could not look, so they are nobody to wait for. One
    whose passkey was removed since the alarm did have one, and counts; so does everybody when the record does not say
    whose passkey was removed.
  - **The first key.** Only the very first approval key of a company in its first week, while it has no other owner, does
    not count, or its only owner would be locked out on the first day. Each further key does.
  - **The alarm pause** keeps its own rule, because it ends by itself within the hour.
  - **When A deactivates B.** B may let it go once they have their access back. Until then the CFO may, at once: a CFO
    since before the alarm, with a passkey from before it, whose access did not change since and who is not in the finding.
    A CFO lets go nothing else of the guard, and sees the guard's part of the Security page and no other part of it.
  - **The 30 days** (`LIFT_LONG_WAIT_HOURS`) are for when nobody does. They begin when an owner first asks, and only once
    Purser has mailed every owner, the CFO and the owners who lost their access. When one who lost their access has an
    address and the mail to it fails, they do not begin; the next try mails again. An owner without an address (an erased
    one has none) is not waited for. Taking somebody's access away again starts the 30 days afresh.
  - **What is left.** The mail goes to the address Purser has: whoever changed another owner's address gets that mail (the
    change itself was told to the owners when it was made). A company with neither another owner nor a CFO has nobody to tell.
    Without outgoing mail the 30 days never begin. And only what happened since the alarm began is seen: an owner
    deactivated before that does not count as another owner.
- **What the owners are told (24 December).** One message for each company and pass lists every finding they do not know
  yet, and a finding that became more severe is told again. Each finding is four lines, in English or Dutch
  (`cloud/src/guardWords.ts`): what happened, how sure Purser is, what is stopped, and the one thing to do. What was
  approved or sent since it began is counted from the company's own audit rows. A supplier's name is shown as data.
  - A medium finding goes to the company's alert targets. A high or critical one, and the alarm pause, also go to every
    owner's own e-mail address (`tellEveryOwner`). Somebody who left (deactivated or erased) gets none of it, also not
    where their address is still an alert target, and never counts as told.
  - The record is written after the sending, with how many people or channels took it. When nobody did, it says so, on
    the Security page too, and the guard tries again at the next pass and then at growing intervals.
  - When a high or critical one did reach somebody but an owner's own mail failed, the record keeps who was missed, and
    only those owners are tried again, at the same intervals (`guard_actions.missed`). That holds for this one message, for
    a day from when it first reached somebody (`first_at`). After that, or when it became more severe, or when the hourly
    cap was reached and nobody has read that yet, it is a new message to everybody with a count of its own. So one owner
    whose mail always fails takes no alarm away from the others. The message that says how many things the hourly cap left
    undone always lists the finding behind them, so it reaches the owners' own addresses too, and only a message with that
    number counts as having told it. A failed alert target (Slack, a
    chat hook) is not tried again once somebody was reached, and a mail server that takes a message and drops it later
    counts as reached.
- **See it:** the command centre `#/security` shows a **Sentinel Guard** section first: one card for each finding, in the
  words of the message, with the buttons to let something go again and a line when its message reached nobody. Below
  that the proposals waiting for the owner, the canary, and whether the log chains. Everything else on it is read-only.
  The top of the page counts the findings that have something stopped.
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
  - A planted record that was read (`honeytoken.used`) is not tied to any one company: a company's guard does not see it. The
    platform's own alarm does.
  - **The Cloud guard does not see** the deploy's records file, or the CSPRNG and PQ alarms of the Worker's own
    process. Only the runner wires those. A CSPRNG failure in the Worker still refuses every secret it would have drawn.
  - `notary.bad_answer`, `velocity.tripped`, `payment.anomaly_held`, the payee events, `keylog.*`,
    `document.injection_flagged`, canary trips and the security log's kinds were already emitted.
- **It is after the fact.** It runs every five minutes, not in the request path. A payment already approved and paid
  inside those minutes is not stopped by it. The money path's own checks are what stop a payment in real time: the
  CFO's signature, the hash re-check, the canary tripwire and the velocity stop.
- **A normal new supplier can be stopped once.** After the first week, a new supplier that is paid within a day of being
  added is a high finding: the payment is held and the supplier frozen until an owner lets it go. The guard cannot tell
  it from a made-up supplier. A company that adds and pays suppliers on the same day will meet this.
- **A company with one owner who is the victim waits.** Nobody else can say that all is well, so what a takeover stopped
  stays stopped for 72 hours. An attacker who keeps the account that long can then let it go. The CFO cannot lift it
  yet: the undo route takes an owner.
- **Some of the Cloud's enforcement is at the routes only.** A held payment, a frozen payee and the alarm pause are
  enforced inside the engine, also for a payment already approved. The rest is not:
  - A payee whose name has no Latin letter or digit gets no freeze: the guard's key for a payee keeps only those.
    When a freeze was due, the owners get an alert of its own that says so; the payments behind it are still held.
  - Pausing an agent other than `payer` or `treasury` is recorded and alerted, but gates nothing in the Cloud.
  - A paused agent is refused at the pay and batch routes, not in the engine: the Cloud guard writes no pause there.
- **`require_step_up` is enforced in the Cloud only.** The runner has no session to step up. There it is recorded and
  alerted.
- **The runner's guard alert** is an audit row (`guard.alert`) plus an optional callback. The runner sends no e-mail or
  chat message itself. It knows channels, not owners: one channel that takes the message is enough there, and the others
  are not tried again.
- **The Cloud triage's cost is not counted.** Ask Purser's client prices calls at Haiku's rates, so the guard records no
  cost. It limits itself by the hourly triage cap and the token limit instead.
- **No live run is recorded.** The cron, the triage on a real key and the alert delivery are tested against stand-ins
  only. No committed record shows the guard running on a deployed Worker yet.
- **The model can be wrong.** It can mis-group or mis-explain an incident. Its words are shown as advice, and nothing
  it says is executed. A finding it fails to rank is still acted on by code's playbook.
