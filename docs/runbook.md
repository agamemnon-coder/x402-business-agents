# Runbook: incidents, the emergency stop, key rotation, recovery

What to do when something goes wrong with Purser: who acts, the commands, how to check it worked. Each procedure says
whether it was **exercised live** (Airwallex sandbox, Metal testnet), **tested** (automated tests against stand-ins)
or **not yet exercised**. The risks each control covers, and the evidence, are in
[controls-matrix.md](controls-matrix.md).

## Who and what

- **CFO.** Approves with Face ID (a passkey) on the phone. Only the CFO can loosen the policy or lift a stop.
- **Controller.** Has a second passkey when four eyes is on (`npm run passkey -- add <name>`). In the on-chain 2-of-2
  account, they hold the second owner key.
- **Operator.** Runs the runner (`npm run relay`) on a trusted machine. The runner holds the keys and the ledger; the
  relay Worker holds no keys and is not trusted by the runner.
- **Outside services.**
  - Airwallex (cards, FX, payouts, Global Accounts, webhooks).
  - Metal (mandates, x402, clearing, finality).
  - Anthropic (Claude: reading and advice only).

## Alarms

`/health/live` on the relay and `/health` on the local dashboard server answer 503 while any alarm stands, or (the
relay's) when the runner has not synced for two minutes (`runner_down`). An uptime monitor pointed at `/health/live`
pages a person: since 5 December the uptime monitor does ("Uptime and SLO alerts", below), once the owner has set its
alert channels. The relay's `/health` is what anyone sees: the same alarm while a live
run is expected (the runner synced in the last 30 minutes, or the Worker variable `LIVE_RUN=on` declares a run);
between live runs it answers 200 with "Recorded demo · the live runner runs during live runs" and the codes that stood
at the runner's last sync (`src/ops/publicHealth.ts`).

**No runner expected** (21 Dec 2026): the demo runner that synced to the hosted relay last synced on 14 Nov 2026 and is
retired, and its silence made `/health/live` answer 503 `runner_down` to every uptime probe. The runner is now an
optional component: the relay expects one only when the Worker's plain variable `RUNNER_EXPECTED` is `on` (or
`LIVE_RUN=on`). Off, the default, `/health` and `/health/live` say `runner: "retired"` with "Demo runner retired 14 Nov
2026", the codes that stood at its last sync as a dated record (`alerts_at_last_sync`, deciding nothing), and answer
200 unless a security alarm was raised in the last 24 hours (`security_alarm`, 503; `retiredHealth`). Set
`RUNNER_EXPECTED=on` before a runner syncs to the relay again, so its silence is an alarm once more.

**A honeytoken was used** (X-PLAN-051): the platform's security log (`GET /v1/admin/security-log`) shows a
`honeytoken.used` event with the caller's address and the token's id (`honeytoken_id`), and the `honeytoken` alarm.
It has its own alarm, so honeytokens can never use up the tamper alarm; the caller gets the same answer as for any
unknown key. Honeytokens are API-key-shaped tokens with an id that
starts `kHONEY`; they open nothing (`newHoneytoken()` in `cloud/src/auth.ts` makes one). Each is planted in one place
only (an old backup, a stale `.env`, a CI variable no job reads), and the place is written down next to its id outside
the repository, and its id goes on the Worker (`wrangler secret put HONEYTOKEN_IDS`: every planted id, separated by
commas; never in `wrangler.jsonc`). A listed one always has its own rows (`planted: true`) and its own alarm, which names
it; one that is not listed shares both with every made-up id of that shape. A use means that place was read by someone: treat it as a breach of that place, rotate what else it
held, and find who reached it. `test/cloud-honeytoken.test.ts`. List the ids you planted in the Worker secret
`PLANTED_HONEYTOKENS` (comma-separated), or none of them reaches your phone: only a listed one does.

**Decoys** (30 December; `src/decoys/door.ts`): off on every host unless its secret `PURSER_DECOY_KEY` is set, 32 characters or
more that are used for nothing else (`openssl rand -base64 32`; the same value on the site and on Purser Cloud, so that each
knows a login phrase the other gave out). A program that asks for a file a careless site leaves behind then gets made-up
pages that lead to more of them, at most 500 a day for one address and 20,000 for everybody. To switch it off at once:
`wrangler secret put PURSER_DECOYS_STOP`, with anything in it. On the Node host both are settings of the server, read when it
starts. The security log has one `decoy.followed` row for a network in an hour, once the hour is over: the path it asked first
and how many pages it got; no alarm. A phrase from a decoy that somebody tries is a
`decoy.tried` row beside the request's own, one for a network in an hour: no alarm, no push, and nothing on the health page, because anybody can fetch a decoy
and try what is in it. It means that a program read a decoy and tried what it found, not that anything real was read.

**Security alarms** (ASVS V8.1.4, V11.1.8): the cloud's `GET /v1/health` and the relay's `/health` and
`/health/live` carry `security.ok`, false when a security alarm was raised in the last 24 hours (bursts of failed
sign-ins, refusals or rate-limit hits, or a tamper alarm; `src/lib/securityEvents.ts`, thresholds in the
`SECURITY_ALARMS` variable). Since v1.7.0 that is all they say in public: how many and which rule told anyone how near
a threshold their own attempts were. Owner action: have the uptime monitor alert when `security.ok` is false, then
read the rows (`GET /v1/admin/security-log?kind=alarm.raised` with an admin key with `read`), or on the relay the
counts per rule (`GET /api/security` with the viewer link). The `log_suppressed` alarm: more refusals than the log keeps
rows for, so some have none. The `log.suppressed` rows say of which kind, since when and, once the day is over, how many
and the first few; every one of them is in Workers Logs (`security.<kind>`). Codes (`src/ops/health.ts`):

**On the owner's phone** (24 December; `cloud/src/alarmPush.ts`): tampering, a planted key, an integrity alarm, a new admin
passkey, an owner recovery or the freeze sends one push to the topic in `OPERATOR_NTFY_URL`, at most one per rule per hour,
with no company and no detail: read the log. Bursts of wrong keys, refusals and rate limits send none, and neither does a
standing finding's daily repeat, a canary in a mailed
invoice, a planted key that is not in `PLANTED_HONEYTOKENS`, or a new company's first checkpoints. An alarm from a company's engine goes out with the next scheduled run (every five minutes
on Purser Cloud, hourly on the demo). Without the topic nothing is sent and the log says `alarm_push_off`.

An alarm nobody has seen comes back every half hour, three times, also to the topic in `OPERATOR_SECOND_NTFY_URL` if there is
one (26 December). It stops when a named admin signs in, or confirms an act, with their passkey; the log says `alarm_seen`
with who and after how many minutes, and `alarm_watch` keeps it. A new admin passkey, an owner recovery or the freeze comes
back once, whoever signs in: the one who did it cannot quiet it.

| Code | Means | First action | Clears when |
|---|---|---|---|
| `emergency_stop` | The CFO pulled the stop | Find out why (the dashboard's red band says who, when, why) | The CFO lifts it: a proposal and Face ID |
| `person_stop` | A person of the company stopped all payments | Ask who and why (Settings shows the name and time); if nobody did, end their other sessions | A policy change of `person_stop` to `off`, and Face ID |
| `velocity_stop` | An agent paid too often or too much; it is stopped and its card frozen | Read the agent's recent payments on the dashboard; revoke it if it misbehaves (below) | The CFO lifts the stop: a proposal and Face ID |
| `reconciliation_difference` | The hourly reconciliation found a payment the ledger does not explain, or the reverse | Open the reconciliation's lines; check the payment at Airwallex or on the chain explorer; treat an unexplained outgoing payment as a compromise (below) | The next reconciliation is clean |
| `reconciliation_stale` | No reconciliation for three hours | Check the runner is running and the keys still work (`npm run health`) | A reconciliation runs |
| `recon_exception_unowned` | A reconciliation difference has had no owner for a day (P13-045, `src/finance/exceptions.ts`) | `npm run recon -- list`, then a person takes it: `PURSER_USER=<name> npm run recon -- assign <id> <name>`; another person signs it off with a note (`npm run recon -- resolve <id> "<note>"`). Each day closes with `npm run recon -- close <YYYY-MM-DD>` once it was reconciled and nothing is open (P13-051) | A person takes it |
| `agent_behaviour_drift` | An agent wrote at least 20 audit rows in 24 hours, three times its median day of the 14 before, or did a kind of thing it never did in those 14 days (X-PLAN-063, `src/ops/agentBaseline.ts`) | Read what it did (`npm run audit:report`, its rows by actor) and whether a person or a change explains it; pause the agent (CFO policy `pause.<agent>`) if not | Nothing: a warning tells, it never stops an agent; it clears when the day passes |
| `action_stuck` | An action has been executing for over 10 minutes | Restart the runner: it resumes each action from its last finished step (B2) | The action finishes or fails |
| `approved_terms_changed` (critical) | An approved payment's stored terms no longer hash to what the passkey signed; it is never paid | Pull the emergency stop, run `npm run verify`, find who wrote to the ledger | It expires; a new proposal needs a new approval |
| `approved_blocked` | An approved payment was refused by its executor before it began (the EUR floor, a hold, a changed payee; `execution.blocked` has the reason and time). Nothing was paid and a restart does not retry it; the dashboard and approval page show it BLOCKED_NEEDS_REVIEW. Critical if the refusal was an unsigned approval or a tampered ledger | Fix the cause if it was a mistake, then pay by a new proposal and Face ID; or close it: `npm run approve -- <id> <hash prefix> --reject` | It expires or is closed |
| `hold_stale` | A spend hold older than an hour | Usually a crashed payment: restart the runner; it settles or releases the hold | The hold is settled or released |
| `airwallex_disagrees` | An Airwallex webhook the ledger cannot explain (a payout or conversion Purser did not make, a card live while frozen), in the last day | Treat as a possible compromise of the Airwallex account: check it in the Airwallex web app; pull the emergency stop if a payout is unknown | A day passes with no new disagreement |
| `passkey_failures_spike` | 10 or more refused passkey submissions in the last hour, normal-use refusals not counted (a double tap, an option already decided, a looser change asked on the phone). Refusals are counted per hour and reason code in `passkey_failures`, never logged with the sender's text; `/metrics` shows `passkey_failures_1h`, `passkey_failures_24h` and one line per code | Nothing was approved by them. Check the codes: `bad_signature` / `unknown_passkey` in bulk means someone is trying | The last hour has fewer than 10 |
| `passkey_terms_tampered` (critical) | A passkey approval was refused because the proposal's stored terms no longer match their hash, in the last day: the ledger changed outside Purser | Pull the emergency stop, run `npm run verify`, find who wrote to the ledger | A day passes with no new one |
| `passkey_enrol_attempts` | 3 or more failed enrolments in the last hour (wrong code, a passkey that did not verify) | If no one is enrolling, close the window and issue a new code to the person in person | The last hour has fewer than 3 |
| `passkey_errors` | 3 or more passkey signatures that could not be verified or stored in the last hour | Check the runner's log and the passkeys table; a broken store is a bug, not an attack | The last hour has fewer than 3 |
| `passkey_enrol_closed` | An enrolment submission in the last day while no enrolment window was open | No one should be enrolling: someone is trying codes. Check who has the enrolment page; issue codes only in person | A day passes with none |
| `passkey_enrol_attempts_day` | 5 or more failed enrolments in a day, spread out under the hourly rule | As `passkey_enrol_attempts` | The last day has fewer than 5 |
| `passkey_failures_week` | 20 or more bad signatures, unknown or revoked passkeys (and similar) in 7 days: a slow, steady stream | Check the per-code lines in `/metrics`; revoke and re-enrol a passkey that keeps failing | The last 7 days have fewer than 20 |
| `passkey_failures_above_baseline` | One of those types in the last day is at least 5 and at least 3 times its own average day over the 29 days before (counts are kept 30 days) | The alert names the type and its usual level; a jump is new behaviour, look at it | The last day is back under 3 times the usual |
| `audit_checkpoint_mismatch` (critical) | With a checkpoint key configured: the audit log no longer matches its latest signed checkpoint (rows cut off, a row rewritten and rehashed, a money row no checkpoint covers, a checkpoint replayed or signed by an unknown or rotated-out key). Payments, loosening policy changes and key enrolments are refused | Pull the emergency stop (it still runs), stop the runner, run `npm run verify-audit` and read each `FAIL` line; see "The audit log does not match its checkpoint" below | The ledger matches again (restored, or a person accepted the tail) |
| `audit_checkpoint_refused` (critical) | A payment, policy change or key enrolment was refused for that, in the last day | As above | A day passes with no new refusal |
| `audit_checkpoint_config` (critical) | A checkpoint key is configured but cannot be used (missing file, readable by others, not Ed25519) | Fix the file (`chmod 600`) or the variable; nothing sensitive runs until then | The key loads |

Tested in the red team against stand-ins: `velocity_stop`; not yet triggered live. Tested: all codes (`test/health.test.ts`, `test/airwallex-events.test.ts`, `test/passkey-failures.test.ts`, `test/approved-blocked.test.ts`).

## The emergency stop

**When:** anything that might be a compromise (an unknown payout, an agent acting oddly, a leaked key) and you do not
yet know which part.

**How:**
1. Press **Emergency stop** on the dashboard.
2. It opens the CFO policy on the phone with `freeze` set; one Face ID approves.

**What it does:**
- Every agent payment is refused before anything is signed: supplier purchases, refunds, sweeps, invoice payments,
  prepaid clearing offers.
- Every agent card is set INACTIVE at Airwallex, so they decline with `CARD_INACTIVE`.
- Mandates stay bound on chain. A mandate key used outside Purser could still pull within its mandate's limits, so
  for a suspected mandate-key leak also revoke the mandate (below).

**Check:**
- `/health` shows `emergency_stop`.
- The dashboard shows the red band.
- `npm run cards` shows every card INACTIVE.

**Lifting it:** `npm run policy -- set freeze off --reason "…"`, then Face ID. Lifting loosens the policy, so it is
always a proposal.

Status: tested against stand-ins (`test/freeze.test.ts`, Lab scenario "Emergency stop"); `CARD_INACTIVE` checked live
on a single card. The full stop has not been pulled live end to end.

### Everything at once: the platform freeze (last resort)

**When:** the platform itself is in danger (somebody else is in it, or it pays what nobody signed), and stopping one
company is not enough. It stops every write of Purser Cloud and every bank call through kit11's gateways; reading and logging
in with a passkey go on (`cloud/src/platformFreeze.ts`). It does not stop a runner on a company's own computer: use the
emergency stop above for that.

**How:** with the wrangler login of the Cloudflare account, from the repository root, after `npm --prefix worker ci`. No admin session is needed. Run both:

```sh
node worker/node_modules/wrangler/bin/wrangler.js d1 execute purser-cloud --remote -c cloud/wrangler.jsonc --command "INSERT INTO platform_freeze (id, on_since, by, reason, updated_at) VALUES ('freeze', strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'owner, by hand', 'last resort', strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET on_since = excluded.on_since, by = excluded.by, reason = excluded.reason, updated_at = excluded.updated_at"
node worker/node_modules/wrangler/bin/wrangler.js secret put PLATFORM_FREEZE -c worker/wrangler.jsonc
```

The second one asks for a value: type `on`. For the demo, run the first one with `purser-try` and `cloud/wrangler.try.jsonc`.

**Check:** `node worker/node_modules/wrangler/bin/wrangler.js d1 execute purser-cloud --remote -c cloud/wrangler.jsonc --command "SELECT on_since, by, reason FROM platform_freeze"`
shows a time under `on_since`. A database restore puts the old state back: freeze again after one.

**Lifting it:** only when the cause is gone. First kit11 (the second command, type `off`), then the Cloud:
`node worker/node_modules/wrangler/bin/wrangler.js d1 execute purser-cloud --remote -c cloud/wrangler.jsonc --command "UPDATE platform_freeze SET on_since = NULL, reason = 'lifted by hand' WHERE id = 'freeze'"`.

Status: the two statements are run by `test/deploy-older.test.ts` on a test database. Not yet used on the account.

## Incidents

### A suspected fake invoice (business email compromise)

Purser blocks an invoice whose bank details differ from the supplier's on file, or whose supplier name is a lookalike
(`test/fraud.test.ts`).

1. Do not approve.
2. Call the supplier on a number already in your own records, not one from the invoice.
3. If the supplier really changed banks, use the three-step change: `npm run payee` (request, a person records the
   out-of-band confirmation, the CFO approves). The new account is paid only after that.

Exercised live: the recorded run blocked two fake invoices.

### An agent misbehaving

1. The speed limit stops it automatically (`velocity_stop`).
2. To take it out completely: `npm run principals -- revoke <agent> "<reason>"`.
   - It takes effect at once and freezes its card.
   - The other agents carry on.
   - Revoking is a restriction; only the CFO undoes it.

Tested: `test/principals.test.ts`, and in the red team against stand-ins (a revoked agent's key refused). Not yet
exercised live.

### A key leaked or lost

| Key | Where it lives | Rotate or replace | Status |
|---|---|---|---|
| An agent's API key (outside agents, MCP) | Keys dir | `npm run principals -- rotate <agent>` (the new key goes to a key file; the old one is refused) | Tested |
| An agent's mandate key | Keys dir | Revoke the mandate (owners' quorum), then bind a new one; with a 2-of-2 account both owners sign (`npm run four-eyes` shows the calls) | Revoke exercised live in the four-eyes test world |
| The CFO's passkey (lost phone) | The phone | `npm run relay -- --enrol --replace` prints a one-time code; the new phone enrols at `/enrol`; confirm its fingerprint with `npm run passkey -- confirm <fingerprint>`; the old passkey stops counting | Tested (`test/passkey-ledger.test.ts`); enrolment exercised live in every run |
| The runner's owner key for the Metal account | Keys dir | Move the account to new owners: `addSigners` and `setThreshold` by the current quorum (keeps address, funds, mandates) | Not yet exercised |
| The relay token (and the viewer link derived from it) | `.env`, the Worker's secrets | Set a new `KIT11_RELAY_TOKEN` in `.env` and in the GitHub environment `kit11`, check out the newest `main`, `npm run relay:deploy` (`npm run deploy -- --only kit11`: the same checks as every deploy, then the token is put; not with `--check-first`, which keeps the old one), restart the runner, open the new viewer link once on each device | Not yet exercised |
| The Airwallex API key | `.env` | Make a new scoped key in Airwallex ([airwallex.md](airwallex.md#the-scoped-key)), put it in `.env`, `npm run health`, delete the old key in Airwallex | Not yet exercised |
| The Airwallex webhook signing secret | Keys dir, the Worker's secrets | `npm run cards -- webhook --replace` (new subscription first, secret to relay and runner, then the old one deleted) | Exercised live (30 October) |
| The compliance key (send policy) | Keys dir; in production a signer of its own | Cancel every unused decision (`cancel`, signed by the old key), then deploy a new contract with the new key and move the funds by policy | Cancel exercised live; rotation not yet exercised |
| The audit checkpoint key (20 November) | Keys dir, named by `PURSER_CHECKPOINT_KEY_FILE`; never the ledger | `npm run verify-audit -- rotate --new-key <file> --new-pq-key <file>` ("The audit log does not match its checkpoint", below) | Tested (`test/audit-checkpoints.test.ts`); exercised in the checkpoint drill ([20 Nov](runs/2026-11-20-checkpoint-drill.md)), rotation not drilled; not on a standing runner |
| The Metal RPC credential | `.env` | Make a new one in the Metal console, put it in `.env`, restart | Not yet exercised |

Never put a key in chat, a log, an issue or git. The secret scan runs before every commit, and gitleaks runs in CI on
the whole history.

### The audit log does not match its checkpoint (added 20 November)

Signed audit checkpoints (outside audit 1.4, [security.md](security.md#signed-audit-checkpoints-20-november-outside-audit-14)).
**Tested** against the attacks in `test/audit-checkpoints.test.ts`, and **exercised** on 20 November on a runner's
ledger file with a key made by `keygen` below (`npm run audit:checkpoint-drill`,
[record](runs/2026-11-20-checkpoint-drill.md): the runner's flows with the gate on, then six attacks, each refused
before a payment, a loosening policy change and a key enrolment, with the critical alarm, and found by
`npm run verify-audit`). No standing runner has `PURSER_CHECKPOINT_KEY_FILE` set yet. Purser Cloud's hosted engine
(Durable Objects) runs them since 30 November once `PURSER_CLOUD_CHECKPOINT_KEY` is set (below, "In Purser Cloud");
no deployment has it set yet.

**Switching it on** (operator, runner stopped):

1. `npm run verify-audit -- keygen --out <keys dir>/audit-checkpoint.pem` makes two keys apart, mode 0600: an
   Ed25519 key in that file and an ML-DSA seed in `audit-checkpoint.pem.ml-dsa` (or where `--pq-out` says). It refuses
   a path inside this repository. Keep them with the runner's other keys, never in the ledger or in git. Write down the
   printed public keys and key ids where an auditor can read them (they pin it with `--trust`).
2. Set `PURSER_CHECKPOINT_KEY_FILE` and `PURSER_CHECKPOINT_PQ_KEY_FILE` to those files. Optional: `PURSER_CHECKPOINT_FILE` (default
   `<ledger>.checkpoints.jsonl`; put it on another disk, or copy it off the host regularly),
   `PURSER_CHECKPOINT_EVERY_MS` (default 300000), `PURSER_CHECKPOINT_TRUST` (more pinned public keys, comma-separated).
3. On a ledger that already has rows: `npm run verify` (the chain must verify), then `npm run verify-audit -- init`.
   The first checkpoint trusts the rows as they are. A ledger made fresh with the key set needs nothing.
4. Start the runner. It prints `audit    checkpoints signed with key <id> to <file>…`.

**When `audit_checkpoint_mismatch` is raised:**

1. Pull the emergency stop (a policy change that only tightens still runs). Stop the runner.
2. Copy the ledger, its `-wal` and the checkpoint file aside as evidence, before anything else.
3. `npm run verify-audit` (add `--known <copy>` with any older copy of the checkpoint file you kept). Each `FAIL`
   line names what was found:
   - `truncated`, `rewritten`, `replay`, `bad_signature`, `unknown_key`, `rotated_out_key`, `untrusted`: someone wrote
     to the ledger or the checkpoint file. Treat it as a compromise of the runner host: rotate every key on it
     ("A key leaked or lost", above), restore the ledger from a backup that verifies against the checkpoint file, and
     compare it with Airwallex and the chain (`npm run reconcile`) before paying from it.
   - `uncovered_money` only: a money row that no checkpoint covers and no signed intent announced. Either it was
     appended outside Purser's code, or the checkpoint file could not be written when it was recorded (a full disk)
     and its process died before its next checkpoint (a plain crash is vouched for by the intent and raises nothing).
     Read the rows after the latest checkpoint
     (`npm run verify-log` shows the chain; the dashboard's audit view the rows), compare them with Airwallex and the
     chain. Only if each one is a payment that really happened: `npm run verify-audit -- checkpoint --accept-tail`
     signs them, and the alarm clears.
   - `key_rotated`: this runner still has the old key after a rotation, or not its ML-DSA key; start it with the files
     of the current one.
4. A ledger restored from a backup older than the latest checkpoint is refused (`truncated`): keep the old checkpoint
   file as evidence, move it aside, and start a new one with `npm run verify-audit -- init` once the restored ledger
   has been checked.

**Rotating the checkpoint key** by hand, when it may have leaked (once a year the runner does it by itself:
[key-management.md](security/key-management.md#rotation)), runner stopped:

1. `npm run verify-audit -- keygen --out <keys dir>/audit-checkpoint-2.pem`.
2. `npm run verify-audit -- rotate --new-key <keys dir>/audit-checkpoint-2.pem --new-pq-key
   <keys dir>/audit-checkpoint-2.pem.ml-dsa`: a checkpoint signed with the old key
   that introduces the new one, then one signed with the new one. It is refused if the ledger does not match.
3. Set `PURSER_CHECKPOINT_KEY_FILE` and `PURSER_CHECKPOINT_PQ_KEY_FILE` to the new files, start the runner, destroy the old key. A checkpoint the old key
   signs after this is refused (`rotated_out_key`). Auditors who pinned the old key follow the rotation; give them the
   new public key too.

**In Purser Cloud** (the hosted engine, 30 November; `cloud/src/engine/checkpoints.ts`):

1. Switching it on, per deployment: `openssl rand -base64 32 | worker/node_modules/.bin/wrangler secret put
   PURSER_CLOUD_CHECKPOINT_KEY -c cloud/wrangler.jsonc` (and `-c cloud/wrangler.try.jsonc` for /try). Nothing to do
   per company: each company's engine signs its first checkpoint over its ledger as it stands at its next start, and
   `GET /v1/engine` shows `audit_checkpoints.state: "ok"` with the company's `key_id` and `public_key`.
2. When a company shows `audit_checkpoints.state: "mismatch"` (its payments, loosening changes and enrolments are
   refused): pull its emergency stop, read `audit_checkpoints.words` (the same codes as above), and treat `replay`,
   `rewritten`, `truncated`, `bad_signature`, `unknown_key` or `untrusted` as someone having written the company's
   Durable Object storage. `key_rotated` or `untrusted` right after the secret changed: the previous secret was not set
   (Rotating, next).
3. Rotating: set `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` to the current value and `PURSER_CLOUD_CHECKPOINT_KEY` to a new
   one; each company's engine hands its chain to its new key at its next start. Remove the previous secret once every
   company has started since (docs/security/key-management.md, Rotation).
4. `state: "broken"`: the secret is not one (under 43 characters, or not base64 or hex). Set it again.

### A leaked key: the first hour (added 2 November)

**Who rotates: Max.** Every secret above is held in an account in Max's name (Airwallex web app, Metal console,
Cloudflare, Anthropic console, the private keys repo), and only Max can make or delete it there. Claude (or the
operator) runs the commands in this repo, never sees a new secret in chat, and reports what each check said. Anything
that loosens the policy afterwards (lifting a stop, resuming an agent) is a proposal Max approves with Face ID.

1. **Name the key and what it can move.** Use the table above; the ones that can move money on their own are an
   agent's mandate key (up to its mandate's cap and budget), the runner's owner key (the account's whole balance) and
   the Airwallex API key (payouts, conversions, cards). The relay token and viewer link only read and queue; the
   webhook secret only lets someone fake events, which move no money; the Anthropic key costs money, moves none.
2. **If it can move money, stop first:** the emergency stop on the dashboard (one Face ID). For a mandate key also
   pause that agent (below), which revokes its mandate on chain; the stop alone does not, and a leaked mandate key could
   still pull within its mandate outside Purser.
3. **Max rotates it**, as the table says for that key, and deletes the old one at the provider. Claude puts nothing
   secret in chat; the new value goes into `.env` or the keys dir on the runner.
4. **Check:** `npm run health` (the new key works), `npm run reconcile` (no payment the ledger does not know, from
   the moment of the leak on), `npm run verify`, and `/health` shows no `reconciliation_difference` or
   `airwallex_disagrees`. Search the Airwallex web app and the chain explorer for anything after the leak.
5. **Record it** in a run log in `docs/runs/`: which key, when it leaked and how, when it was rotated, what the checks
   showed. Never the value.

Status: the steps are each tested or exercised as the table says; the sequence as a whole has not been drilled.

### A runaway agent (added 2 November)

An agent that pays too often, decides in a loop, or burns its Claude budget. In order, from the narrowest to the
widest:

1. **It stops itself.** The velocity limits stop it and freeze its card (`velocity_stop`); over its Claude cost cap it
   makes no call and code's labelled fallback decides (`agent.cost_warning` at 80%). System health
   (`/system-health` on the runner's dashboard) shows its runs, fallbacks and refused tool calls.
2. **Pause that agent.** `npm run policy -- set pause.<agent> on --reason "…"`, then Face ID. Purser refuses its
   payments at once, its next wake is idle, and its Metal mandate is revoked on chain. If the revoke failed (an RPC
   error, a restart), `/health` shows `pause_not_revoked`: run `npm run pause -- sync`. The other agents carry on.
   Resuming is `set pause.<agent> off` with Face ID. If the chain's answer to it was lost, the agent stays paused and
   `/health` shows `resume_unknown`: the same command reads the chain, records what was spent before and revokes what the
   resume had bound (none bound: run it again after half an hour). Tested: `test/agent-pause.test.ts`.
3. **The emergency stop** when it is not clear which agent, or a payment is unknown: every agent payment refused, every
   card frozen at Airwallex (above).
4. **The kill switch for the agents' own decisions:** restart the runner with `KIT11_AGENTS=off` (and
   `KIT11_AUTONOMY` off). No model decides anything; every flow runs code's fixed decisions, as in the recorded runs.
   It does not stop payments that code itself makes within the policy: for that, the emergency stop.
5. **Take it out:** `npm run principals -- revoke <agent> "<reason>"` (above).

Afterwards: read its trace for each run (System health links each run to it), `npm run origins` (each of its money
movements names the run and the request that caused it), and `npm run reconcile`.

Status: the pause and the velocity stop are tested; the kill switch is how every recorded run before D19 ran; none of
the steps has been pulled live against a runaway agent.

### Airwallex or Metal unavailable

- **Airwallex down.**
  - Card payments decline at Airwallex itself.
  - Proposals that need a payout wait; their quotes expire, and an expired one needs a new quote and approval.
  - A payout whose answer was lost is never resent blindly: it is looked up by its request id.
- **Metal RPC down.**
  - Payments fail closed; nothing is signed twice.
  - Finality certificates wait (`finality_pending`) and are fetched when it returns, as long as it is within about
    2 hours. After that they are marked NOT_KEPT.
- **Anthropic down.**
  - Documents fall back to code-only reading.
  - Advice is missing, and the phone says so.
  - No payment depends on Claude.

Tested: `test/chaos.test.ts`, `test/chaos-kill.test.ts` (a worker killed at 16 points; one conversion, one payout, one
pull each time).

#### An Airwallex outage: what to do (added 2 November)

How to tell: `npm run health` fails on Airwallex; calls answer 5xx or time out (a POST becomes "ambiguous", never
resent); `reconciliation_stale` after three hours.

1. **Do nothing to the payments in flight, and know what looks them up.**
   - Within the same execution, a payout whose answer was lost is looked up by its `request_id` at once; if Airwallex
     then answers `duplicate_request_id`, the transfer it names is adopted only if it is exactly this payout (amount,
     currency, payee), never a second one made (`test/contract/airwallex.test.ts`).
   - A proposal a crash left EXECUTING is resumed when the runner restarts (`npm run relay`), and its started payout is
     looked up by `request_id` before anything is sent.
   - **A proposal that ended FAILED is looked up by nothing automatic.** Its payout row stays SUBMITTING (under way, and
     blocking a second payout of the invoice). Run `npm run reconcile` once Airwallex is back: it looks up every payout
     row without a transfer id by its `request_id` and raises a `reconciliation_difference` if Airwallex holds a
     transfer. Then a person checks that transfer in the Airwallex web app before anything else is done. If Airwallex
     holds nothing, the row is closed with `npm run reconcile -- --close-unsent <request_id>` (below).
   - An approved proposal waits; its quote may expire, and an expired one needs a new quote and Face ID (never force it).
2. **Do not approve new invoice payments** until `npm run health` passes: a quote cannot be had, and planning escalates
   with nothing moved.
3. **Cards:** while Airwallex is down, Airwallex itself declines; Purser records nothing it did not see. When it is
   back, the poll and the webhooks record what happened, once each.
4. **When it is back:** `npm run reconcile`, `npm run verify` (with keys), `/health` clean. A payout that Airwallex
   refused on its very first create (`fee_unknown` after its retries, `balance_insufficient`, …) is closed in the
   ledger with its code (a resend never closes it). **Before the invoice is proposed again**, the plan itself asks
   Airwallex by that `request_id` (since 2 November): a transfer there stops the plan with an alarm
   (`transfer.found_after_close`), and no answer stops it too. The reconciliation looks closed rows up for 7 days after their close. A new
   proposal needs Face ID.

Known Airwallex answers that are not an outage: `unconfigured_client_fee` on FX in the first minutes after an account
is activated (wait a few minutes); `401 Insufficient permissions` names a permission the scoped key lacks (Max adds
it in the web app); `fee_unknown` on a payout (next section).

#### `fee_unknown` on a payout during a live run (added 2 November, after agent run 1)

Agent run 1, 11:01 UTC: Max approved P-0005 (the EUR 240.00 licence, EUR balance, no FX) and Airwallex answered
`400 fee_unknown` ("There is a problem with your transfer fee configuration…"). Nothing was made. The same payout had
been paid 5 times that day, so the cause is Airwallex's sandbox fee configuration, and it is transient. Airwallex staff
advise a retry with some backoff on `fee_unknown` and `unconfigured_client_fee` (they measured 33 s to 3.2 min).

**What code does by itself** (`src/executors/invoicePayment.ts`, `createWithFeeRetry`; `test/contract/airwallex.test.ts`):

- It sends the very same create again, under the **same `request_id`**, after 15, 30, 60, 90 and 120 s (5 min 15 s
  in all). Airwallex documents `duplicate_request_id` for a second create under a `request_id` that already made a
  transfer; that answer goes through the adoption checks (this payout's request_id, amount, currency, a payee that is
  ours, live). An adoption whose payee Airwallex did not state raises an alarm (`transfer.payee_unconfirmed`, red on
  the dashboard, a missed objective in System health): check the payee in the Airwallex web app.
- Each refused attempt is an audit row `transfer.retry` with Airwallex's code, **trace id** (`x-b3-traceid`), request id
  and message (Airwallex's free text is kept only for these two fee codes, redacted), and when the next attempt goes. The dashboard feed shows it: "Airwallex refused attempt 1 of the EUR
  240.00 payout (fee_unknown, trace …). Retried in 15 s under the same request_id; Airwallex refused each attempt so
  far".
- It stops at once on any other answer; never makes an attempt at or after the approved terms' expiry (a proposal
  lives 10 minutes); and after each wait stops if a hold is set (emergency stop, pause, velocity stop, blocked payee),
  the approved payee is no longer the supplier's active account, or EUR would now drop under its floor
  (`transfer.retry_stopped`).
- Attempts 2 to 6 are resends under the same `request_id`. After them, a refusal closes the row only when a strict
  look-up by `request_id` finds nothing; a transfer found is adopted if it is this payout. If the look-up fails, the
  row stays SUBMITTING (`transfer.left_open`, red): see step 3.
- If an attempt goes through, it is a normal payout: settled, the fee recorded and judged against the SWIFT ceiling.

**What a person does:**

1. **Nothing while it retries.** Max does not tap again and approves no second proposal for the invoice. The proposal
   shows as executing for up to about 5 minutes. The emergency stop is safe (nothing is paid by a refused attempt;
   the retries stop), but only pull it for another reason.
2. **If every attempt is refused:** the proposal ends FAILED with the code, trace id and Airwallex's message
   (`proposal.failed`), and the payout row is closed (`transfer.refused`, CANCELLED). Send Airwallex the trace ids from
   the `transfer.retry` and `transfer.refused` rows (and the time, UTC). Then the invoice can be planned again
   (Treasury's `plan_invoice`, or `npm run licence`): the plan first asks Airwallex by the closed `request_id`, and the
   new proposal needs a new Face ID.
3. **If the payout row stays SUBMITTING** with nothing behind it: a resend was refused (a resend never closes the row),
   or the process died between writing the row and the first send (re-review, 2 November), or the row predates
   78a761b (agent run 1's `bc1aca54-1629-401d-8693-e460d5a5c9ff` in `data/agent-1.sqlite`). It blocks the invoice
   until it is closed by the CFO's command:

   ```
   KIT11_DB=data/agent-1.sqlite npm run reconcile -- --close-unsent bc1aca54-1629-401d-8693-e460d5a5c9ff
   ```

   It reads Airwallex (with the sandbox keys) and never writes to it. It closes the row (CANCELLED, `closed_unsent`,
   audited as `transfer.closed_unsent` with the command as origin) only when: the row is SUBMITTING with no transfer
   id; its proposal is not approved or executing and is past its expiry; the row and proposal were quiet for 30
   minutes; a look-up by `request_id` finds no transfer (a list that was not filtered, or no answer, is a refusal); and
   nothing changed while Airwallex was asked. Any other case: `REFUSED` with the reason, nothing changed. After a close,
   `npm run reconcile` looks the row up for 7 more days; then the invoice is planned again as in step 2.

#### A Metal outage: what to do (added 2 November)

How to tell: `npm run health` fails on the RPC or the facilitator; the facilitator's `/readyz` answers 503 with
`rpc_unreachable` or `clearing_unavailable`; supplier purchases come back `rpc_unreachable` or `rate_limited`
(refused: nothing moved).

1. **Payments fail closed.** A purchase answered `settlement_in_doubt`, `payment_in_flight` or with no settlement is
   recorded IN_DOUBT and looked up by its nonce on the facilitator's `/settlements` when Metal is back, never paid a
   second time (`test/contract/metal-facilitator.test.ts`). Refunds and sweeps keep their payment id: a retry is "already
   paid, nothing sent" or a fresh pull, never both.
2. **Clearing:** around an epoch close the service refuses with `between_epochs` (send again in a few seconds); a lost
   clearing answer is held and the same request sent again.
3. **Do not pause or revoke mandates during an outage** unless an agent is misbehaving: the revoke itself needs the
   chain. A pause approved meanwhile stands as `pause_not_revoked` until `npm run pause -- sync` succeeds.
4. **Finality certificates** wait in `finality_pending` and are fetched when the RPC returns, if within about two hours;
   after that they are `NOT_KEPT` (a note in verify, not a failure).
5. **When it is back:** `npm run reconcile`, `npm run verify`, `npm run origins`; System health shows no double payment.

## Recovery

1. **Restart the runner** (`npm run relay`).
   - It resumes every action from its last finished step, and looks a started step up by its key.
   - It settles or releases open holds.
2. **Check the ledger:**
   - `npm run verify` re-checks the audit chain, every credential, pull and receipt, passkey approvals, policy
     versions, finality certificates and, with keys, Airwallex.
   - `npm run verify-log -- --anchor <seq:hash>` checks nothing was cut off since an anchor printed earlier (the
     audit report prints one).
   - `npm run verify-audit` checks the log against its signed checkpoints, when a checkpoint key is configured
     ("The audit log does not match its checkpoint", above).
3. **Reconcile:** `npm run reconcile` compares the ledger with Airwallex and the chain now, instead of waiting for
   the hourly round.
4. **Report:** `npm run audit:report` makes the PDF for the auditor: decisions, refusals, finality, and the anchor.
5. **Backups:**
   - The ledger is one SQLite file per world (`data/*.sqlite`, with its `-wal`). Copy both while the runner is
     stopped.
   - Sealed off-site (5 December): `npm run backup:offsite -- ledger --to <owner.pub>` checks the ledger, seals it with
     X-Wing to the owner's key and pushes it to the second location (`PURSER_BACKUP_DEST`), read back and compared;
     run it from the runner's scheduler (a systemd timer or cron, nightly and before any retention run). Restore:
     `npm run backup:offsite -- restore --kind ledger --name <backup> --key <owner.key> --scratch <new file>`, then
     point `KIT11_DB` at the scratch file only after the restart check below
     ([backup-and-restore.md](ops/backup-and-restore.md#off-site-sealed-backups)).
   - Rehearsed: `npm run drill:restore` ("Restore drill", below) and `npm run drill:backup` (the sealed off-site round
     trip, both stores, with its refusals: [evidence/backup-drill.md](evidence/backup-drill.md)).
6. **The restart check** (B2, 5 December): before the runner starts on a restored or a restarted ledger,
   `restartCheck` (`src/ops/restartCheck.ts`, run by the drill) must say ready: the audit chain whole, the sealed texts
   intact or erased on record. It names the last step (tell the CFO), the money steps that were STARTED (the runner
   resumes them by their keys, never by sending again) and the proposals that expired while it was down (propose them
   again; never force).

### An engine that came back with another key

**What you see** (24 December): a company's payments are refused with "this company's engine came back with another company
key", the log says `engine_key_changed`, and the security log holds an `integrity.alarm`. Nothing is planned, filed or sent for
that company, on either route; no bank file is handed out, and the company's pages and archive in Purser Cloud take nothing new
from this engine: also not the stop, the frozen suppliers and the revoked keys it held when it was first refused, nor its approval
keys and audit checkpoints (no owner is told of them, and no `keylog_anchors` or `engine_checkpoint_anchors` row is written). A
person can still read, stop and reject; a stop or a revoked key a person makes there is kept, and stands on the right engine too,
also when D1 refused it at first and the engine opened again in between. Every owner is told of such a stop.

**Why:** the ids that stop a second payment are made with a key in the engine. With another key Purser cannot see which bills
were already paid ([backup-and-restore.md](ops/backup-and-restore.md#before-real-money)).

1. Find out what happened to the engine first: a restore, an emptied object, a wrong object. The right engine put back ends
   this by itself. If a person stopped all payments in the meantime, that stop stands on it, also when it was lifted in the wrong
   engine: a lift made there is not kept, so lift it again with the passkey.
2. Only if the old engine is gone for good: with the company, lay its open bills beside what the bank and Airwallex paid, and
   take every bill that was paid out of the payments to make.
3. Then, and only then, accept the new key, once, from `worker/`:

   ```sh
   npx wrangler d1 execute purser-cloud --remote -c ../cloud/wrangler.jsonc --command "INSERT INTO engine_key_prints (tenant_id, print, kept_at) VALUES ('<company id>', 'compared', '<now>') ON CONFLICT(tenant_id) DO UPDATE SET print = excluded.print, kept_at = excluded.kept_at"
   ```

   The next payment keeps the new key's fingerprint in its place (`engine_key_accepted` in the log). Write down who compared, and when.
   Each owner is then told of the approval keys in that engine. If the company had no `keylog_anchors` row and the engine opened again
   while it was refused, they also get one alarm, `keylog.alarm` ("no anchor for a key log of ... entries"): it belongs to this step.
4. **When the company has a `keylog_anchors` row** (its key log ran before) and the accepted engine holds an older or an empty
   key log, no approval key counts yet: a bill can be planned, but its approval makes no payment, no owner is told of the keys,
   and every owner gets `keylog.alarm` ("it was cut back to ..."). That is the guard against a key log cut back, and only a person ends it:
   with the owners, compare the approval keys in that engine (Settings, Security) with the ones they know, and stop here if one is not
   theirs. Then keep a copy of the row with the notes of step 3, and remove that one company's row, from `worker/`:

   ```sh
   npx wrangler d1 execute purser-cloud --remote -c ../cloud/wrangler.jsonc --command "SELECT * FROM keylog_anchors WHERE tenant_id = '<company id>'"
   npx wrangler d1 execute purser-cloud --remote -c ../cloud/wrangler.jsonc --command "DELETE FROM keylog_anchors WHERE tenant_id = '<company id>'"
   ```

   Deploy the Worker again, so that the engine opens again: it logs its keys, and each owner is told of them. A payment signed before
   this stays refused: plan it again and have it signed again.

## Purser Cloud (added 9 November)

Purser Cloud (`cloud/`, [cloud.md](cloud.md)) is a Cloudflare Worker with one D1 database for every company, the
documents, raw mail and staged exports in it too while there is no R2 bucket. Purser Cloud moves no real money. Its hands-on deployment runs the engine on test money and a simulated bank. The runner's ledger
stays the source, and the cloud holds a copy the runner pushes. **No real money yet:** Purser Cloud runs at app.purseragent.com for pilots, on test money, with no real-money rail. Its hands-on demo runs at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. No customer uses it yet.
No step below is recorded as exercised against
Cloudflare. Each step says whether it is **tested** (an automated test against the Worker's own handler, on SQLite
and, with `npm run test:d1`, on local D1 under workerd) or **not yet exercised**.

Who acts:

- **Platform admin** (Max): holds a named platform admin key (only its SHA-256 is a Worker secret; [below](#platform-admin-keys)) and the Cloudflare
  account.
- **A company's owners:** sign in with a passkey and manage their own keys, people, webhook and exports.

What the cloud records for an owner to see afterwards: `GET /v1/security/events` (owner recoveries, staged exports and
their downloads), `GET /v1/status` (last runner push, mail queue, quota use, alerts, webhook state).

### Integrity alarms (added 30 November, security review)

`integrity.alarm` in the platform's security log (`GET /v1/admin/security-log?kind=integrity.alarm`; one raises the
`integrity` alarm) means a protection could not do its job. Its `what` says which. Two events every /try visit makes
are recorded with `alarm: "no: …"` and raise none (v1.7.0; they filled purser-try's alarm count every day): a visitor's
new test company starting its checkpoints (`first_use`), and its confirmation reaching no alert target (a /try company
has none).

The platform's alarm rule is the same for every other company. What a **company's own** Security centre says is softer
for what a new company always has (21 December 2026, `cloud/src/securitySignals.ts`): its first `first_use` and a
confirmation with no channel set up yet are shown as things to set up, not as an alarm. A later `first_use`, a removed
channel or a failed delivery is an alarm there too.

- **`confirmation_undelivered`**: the confirmation of an approval reached no alert target, or one failed or was capped.
  With a cancel window the payment is held (`GET /v1/engine`, `cancel_window.held`); every owner was told
  (`confirmation.undelivered`). Find out why (the company's `alert.delivery` events: provider down, no provider set,
  capped), then the CFO either releases it signed in, with a fresh passkey check (`POST /v1/engine/proposals/{id}/release`), after
  checking the terms another way, or cancels it. Tested (`test/cloud-confirm-hold.test.ts`); not yet exercised on a deployment.
- **`audit_checkpoint_reset`**: a company engine's checkpoints started afresh (`first_use` for a new company or a newly
  set secret; `owner_reset` after an anchor set to 0; `anchor_missing` when the D1 anchor was gone while checkpoints were
  stored). Every owner was told (`audit.checkpoint_reset`). A `first_use` right after a company was made is expected; any
  other is treated as "The audit log does not match its checkpoint" above: compare with the copies the company's
  webhook received (`audit.checkpoint`), and find who changed D1. Tested (`test/cloud-checkpoint-witness.test.ts`).
- A **`sealed.unopenable`** security event of a company (and the error line `sealed_value_unopenable`): a stored secret
  opens with no sealing key this cloud has. Restore `OAUTH_TOKEN_KEY_PREVIOUS` if a rotation dropped it too early
  ("A leaked key, session or admin token", the sealing key); otherwise an owner sets the target, webhook or connection
  again.
- **`sealing_key_mismatch`** (an `integrity.alarm`, once a day while it stands) or `sealed.key_missing` in a company's events:
  this cloud's `OAUTH_TOKEN_KEY` (or `PURSER_DEK_PQ_KEY`) is not the one its data was sealed with. Nothing is lost: put the old
  value back, or set it as `OAUTH_TOKEN_KEY_PREVIOUS` where a rotation forgot it. Do not try other values. Only where it is
  lost for good: [key-management.md](security/key-management.md#the-sealing-key-set-and-left-alone).

New alert targets, webhooks and chat hooks wait 24 hours before they hear anything (`ALERT_TARGET_DELAY_HOURS`); a
second owner, who was one with that passkey a day before the change, confirms one sooner
(`POST /v1/alerts/pending/{id}/confirm`). A company with one owner, or whose second owner is new, waits the full day.

New companies' engines are created in the EU (`ENGINE_JURISDICTION`, `eu` unless set to `global`; recorded in D1
`engine_placements`). An existing company keeps its object outside a jurisdiction: moving it is an export into a new EU
object and a placement row changed by hand, a procedure not written or exercised yet. Do not insert an `eu` row for an
existing company: its engine would then be a new, empty object.

### D1 or R2 down

- **What you see:** `GET /v1/health` answers 503 when the database does not (tested: `test/cloud-golive.test.ts`), or
  the Worker answers 500 with a reference (the log line with the same
  reference has the error; no secret or account number is logged). The runner's sync fails with "Purser Cloud
  refused …".
- **Money and books:** nothing stops. The runner keeps paying, booking and approving on its own ledger; only the cloud
  copy and the inbound mail wait.
- **Do:**
  1. Check Cloudflare's status page and the Worker's logs for the reference. Do not redeploy to "fix" an outage on
     Cloudflare's side.
  2. When it is back, run the runner's sync again (`npm run cloud`). It starts from `GET /v1/sync/state` (the heads of
     the audit and ledger chains the cloud holds) and is idempotent, so a push that failed half-way is safe to send
     again (tested: `test/cloud-sync.test.ts`).
  3. Mail that arrived while R2 or D1 was down: the Worker's e-mail handler failed for it, and nothing half-stored is
     counted (the quota gives the count back when storing fails; the same message delivered again is queued once).
     Whether Cloudflare Email Routing then bounces the message or the sender's server retries it is **to verify**
     against Cloudflare's documentation before go-live. The same holds for mail refused because no usable sealing key is set. Ask the company to check `GET /v1/status` for the mail queue
     and ask senders to resend what is missing.
- **If data is lost or wrong:** see "Restore" below.

### A leaked key, session or admin token

- **A company's API key:** an owner revokes it (`DELETE /v1/keys/{id}`); the keys it made and the invites it started
  go with it (tested: `test/cloud-core.test.ts`, `test/cloud-concurrency.test.ts`). Check `GET /v1/keys` for keys you
  do not know.
- **A person's passkey or phone:** a signed-in owner removes the passkey (`DELETE /v1/users/{id}/passkeys/{credential}`);
  that person's sessions end at once. The last owner passkey cannot be removed: enrol another owner first, or use an
  owner recovery (below).
- **A platform admin key** (`pak_<id>_…`, see "Platform admin keys" below): remove its entry from `ADMIN_KEYS`
  (`npx wrangler secret put ADMIN_KEYS -c <config>` with the other entries only); it stops working when the secret is
  live. Its uses are `admin.action` rows under `platform:<id>` in `GET /v1/admin/security-log`.
- **The legacy platform admin token** (`ADMIN_TOKEN_SHA256`; refused on both deployments since 25 December 2026; before that it
  made companies and, until 20 November, issued owner recoveries):
  1. Delete it and use admin keys instead: `npx wrangler secret delete ADMIN_TOKEN_SHA256 -c <config>`. The old token
     stops working when the deletion is live.
  2. Look for what the old one did: every owner recovery is a `recovery.issued` security event of the company and was
     sent to its webhook. List them across companies with
     `npx wrangler d1 execute purser-cloud --remote -c cloud/wrangler.jsonc --command "SELECT tenant_id, at, detail_json FROM security_events WHERE kind = 'recovery.issued' ORDER BY at"`.
     Revoke any recovery you did not issue: `UPDATE api_keys SET revoked_at = <now> WHERE purpose = 'recovery' AND revoked_at IS NULL AND tenant_id = '<id>'`
     (an unredeemed recovery changes nothing until it is redeemed; a redeemed one has replaced the owner's passkeys:
     treat that company as compromised, below). Not yet exercised.
- **The sealing key** (`OAUTH_TOKEN_KEY`: partner OAuth tokens, webhook signing secrets, alert targets and chat hooks
  at rest; rotation since 30 November, `cloud/src/sealed.ts`). Never only replace it: a value it sealed would no longer
  open (each such value is then a `sealed.unopenable` security event of its company and an `error` line
  `sealed_value_unopenable`, and is not used), and since 22 December no company's files. Without a copy of the old value,
  the steps below cannot be done: set the new key beside it as `OAUTH_TOKEN_KEY_NEXT` instead, and the Worker moves everything
  ([key-management.md](security/key-management.md#changing-the-sealing-key-without-its-old-value)).
  1. Make a new key: `openssl rand -base64 32`.
  2. Set the old value as `OAUTH_TOKEN_KEY_PREVIOUS` and the new one as `OAUTH_TOKEN_KEY`, one after the other:
     `npx wrangler secret put OAUTH_TOKEN_KEY_PREVIOUS -c <config>` (paste the old key), then
     `npx wrangler secret put OAUTH_TOKEN_KEY -c <config>` (paste the new one). From then on every value is sealed
     under the new key (`v2.<key id>.…`); what the old one sealed still opens.
  3. Let the daily job run (or trigger the scheduled handler): it seals every value again under the new key and logs
     `sealed_values_resealed` with `left` (values still under the old key) and `unopenable`.
  4. When `left` is 0 and `unopenable` is 0, delete the old key: `npx wrangler secret delete OAUTH_TOKEN_KEY_PREVIOUS -c <config>`.
     A value that changed while the job ran is left for its next run; wait a day rather than delete early.
  5. A leaked key: do the same, then reconnect the partner accounts (their tokens were readable to whoever had the
     key) and have the owners set their webhooks again (new signing secrets). Tested end to end with made-up keys
     (`test/cloud-seal-rotation.test.ts`); not yet exercised on a deployment.
- **The session secret** (`SESSION_SECRET`, it signs every session and every staged-export link): set a new one with
  `npx wrangler secret put SESSION_SECRET`. Every session of every company ends and every export link stops working;
  owners sign in again with their passkeys and ask for fresh export links. API keys are not affected. Not yet
  exercised.

## The platform's door

A login of its own in front of Purser's platform routes, beside the admin key and its passkey (`cloud/src/adminDoor.ts`). It is off
until both settings are there; `GET /v1/health` says which it is (`admin_door`: `none`, `access`, or `misconfigured`).

1. In Cloudflare, Zero Trust, Access, make a self-hosted application for the cloud's host with the paths `/v1/admin`, `/v1/stats`,
   `/v1/try/ops` and `/v1/try/admin`, with a policy that lets in the admins' own addresses only.
2. Set `ADMIN_ACCESS_TEAM_DOMAIN` (`<team>.cloudflareaccess.com`) and `ADMIN_ACCESS_AUD` (the application's audience tag, 64 characters)
   as plain variables of the Worker, both in one version. One without the other, or a value that is no such thing, shuts the door
   for everybody.
3. Open `https://<the cloud>/v1/admin/freeze` in the browser once and sign in there. Then the platform page works as before, for as
   long as that login lasts.

A request without a valid login is refused with 401 `admin_door` before the admin key is read, and written to the security log.
To go back: take both variables away.

## Tenant check

Asks a running Purser Cloud for one company's records with another's key, both ways, over every route of the code
(`src/ops/tenantCheck.ts`). About ten minutes, because it stays under the limit per key.

1. On the platform page make two sandbox companies for this, nothing else. In each: a passkey, one practice invoice, and an
   admin key that ends tomorrow (Settings, API keys).
2. `PURSER_CHECK_KEY_A=… PURSER_CHECK_KEY_B=… npm run cloud:tenant-check -- https://<the cloud>`. It refuses a company that is not a
   sandbox. It prints routes, statuses and counts, never a key or an answer.
3. "Nothing crossed" and exit code 0: done. A line that says `CROSSED`: freeze the platform (above), then look at that route.
4. Close both companies.

It sends a write only to a route that names a record, with an empty body and the other company's id. What it does not reach: the
routes only a signed-in person may use (it counts them), and a write that names no record.

### Platform admin keys

The platform admin is no longer one shared token (ASVS V2.5.4; `cloud/src/adminKeys.ts`). Each person who operates the
cloud holds their own key, named after them, with only the scopes they need (`tenants`: make a company; `recovery`:
ask for or approve an owner's recovery, which takes two different keys; `read`: the operator's read-only views; `try`: the hands-on deployment's controls), and
it stops on its last day (90 days at most). The Worker keeps only each key's SHA-256; every use and every refusal is in
the security log under `platform:<id>`. A key removed from `ADMIN_KEYS` never works again, even if its entry comes
back (a rollback, an old copy of the secret): the Worker records the removal in D1 (`admin_keys_seen`). Only a
configuration that names its revision removes: put `serial:<n>` among the entries and raise it on every change. A value
with no serial, a lower serial than one already seen (an isolate still on the old secret, a rollback), an entry it could
not read, or an empty or unset `ADMIN_KEYS` adds what it lists and removes nothing (logged as
`admin_keys_removal_not_inferred`); the same serial with other keys is an error (`admin_keys_serial_reused`).

1. **Make a key** (on the holder's own computer; the key is printed once, to that terminal):
   `npm run cloud:admin-key -- --id <holder>-<quarter> --scopes tenants,recovery,read,try --days 30`.
   The holder keeps the key in their password manager. Never paste a key into chat, a ticket, a doc or a commit.
   An owner recovery takes **two** keys with the `recovery` scope, held by two different people: make the second one
   for the second person, on their own computer (`--id <second holder>-<quarter> --scopes recovery`).
   **Without a terminal (a browser only):** open `/tools/admin-key` on the site (https://purseragent.com/tools/admin-key)
   on the holder's own device. It makes the same key and the same entry as the command, with the same function
   (`cloud/src/adminKeys.ts` `adminKeyOf`; the page is `src/ops/adminKeyPage.ts`): fill in the id, tick the scopes,
   set the days, press **Make the key**. The 32 random bytes and the SHA-256 come from the browser's WebCrypto; the page
   makes no server call (its CSP says `connect-src 'none'`), stores nothing, and clears the key when you press
   **I saved it** or leave the page. Copy the key into the password manager, then copy the entry for step 2.
2. **Allow it:** add the printed entry (`id:sha256:scopes:last-day`, no secret in it) to the other entries, one per
   line, and set them: `npx wrangler secret put ADMIN_KEYS -c cloud/wrangler.try.jsonc` (and `-c cloud/wrangler.jsonc`
   for the product cloud). Check it: `GET /v1/admin/companies` with `Authorization: Bearer <key>` answers 403
   `admin_passkey_required` (the key is known, its passkey comes next: step 2b); 401 means that the entry is not there.
   **From the Cloudflare dashboard instead of wrangler:** Workers & Pages → `purser-cloud` (or `purser-try` for the
   hands-on deployment) → Settings → Variables and Secrets. No `ADMIN_KEYS` yet: Add, type **Secret**, name
   `ADMIN_KEYS`, value the entry. Already there: edit it; the dashboard never shows a secret's value, so the value you
   type replaces it: paste every entry that should keep working and the new one, one per line (entries hold no
   secret, so keep the current list in your notes). Then Deploy. The check above needs a tool that sends an
   `Authorization` header (curl, or an API client); the page does not do it.
2b. **Register the admin's passkey, once on each deployment.** Both require it for every platform action, and a passkey
   belongs to the address it was made on, so one made for the product does not work on the hands-on deployment. After
   the deploy, on the phone or laptop that will hold the passkey:
   1. Open https://purser-try.max-31b.workers.dev/tools/admin-passkey (the cloud's own page,
      `cloud/src/adminPasskeyPage.ts`), paste the admin key, press **Register with Face ID** and confirm twice.
   2. Do the same on https://app.purseragent.com/tools/admin-passkey, if you did not register there before.
   3. Look whether it works: open https://purser-try.max-31b.workers.dev/v1/try/ops and press **Show with Face ID**. The
      totals of the hands-on deployment appear.

   "Does not know this key yet" means that the key's entry is not in that deployment's `ADMIN_KEYS`: do step 2 for it, then
   try again. The key is used for two calls to that site and not kept; Purser never gets the passkey's private key. Once per
   admin id: a second one is refused (a new passkey comes with a new admin key). Browser check:
   `test/browser/admin-passkey.check.ts`.
3. **Rotate** before the last day: make a new key (step 1), add its entry, then remove the old entry and set
   `ADMIN_KEYS` again, each time with `serial:<n>` raised by one (e.g. `serial:7` on its own line). An expired key
   answers 401 and says so.
4. **The old single token does nothing any more** (since 25 December 2026 on the hands-on deployment too): it answers 403
   `admin_named_key` on every platform route of both deployments, and 401 once a named admin has a passkey there or
   `ADMIN_TOKEN_SHA256` is deleted. A named admin removed later does not bring it back. Delete the
   secret where it still is: `npx wrangler secret delete ADMIN_TOKEN_SHA256 -c <config>`.
5. **Each admin's passkey (X-PLAN-002, `cloud/src/adminPasskeys.ts`):** a key alone is a bearer secret, so each named
   admin registers one passkey, bound to their id, and every platform action of theirs then needs that passkey's fresh
   step-up (five minutes, that admin and that very key only). In the console: Platform (`#/platform`). The first time, open
   **First time here?**, paste the key and make the passkey on this device (two Face ID prompts). After that you log in with
   Face ID, with your phone, or with **Mail me a code**. The code goes to the address in `ADMIN_MAIL`
   (`cloud/wrangler.jsonc`) and only opens an hour that shows the companies, answers pilot requests and makes pilot keys;
   everything else asks for the passkey, once per five minutes. By API: `POST /v1/admin/passkey/challenge {"purpose":"register"}`, `POST /v1/admin/passkey`
   (public key and its assertion), then `POST /v1/admin/passkey/challenge {"purpose":"step-up"}`, `POST /v1/admin/step-up`,
   and send the answer's `step_up` as `x-purser-admin-step-up`. An admin has one passkey: a lost passkey means a new
   admin key (a new id, step 1) and the old entry removed. On both deployments every platform action needs it: an admin
   with no passkey yet can only register one (403 `admin_passkey_required` elsewhere).
   Some acts on a company wait a day, or for a second admin (`cloud/src/platformActs.ts`, [roles](security/roles.md)): the
   platform page lists them with "Start it now" for whoever may be the second person, and lists each freeze nobody looked back
   on yet.
6. **Scripts hold no passkey.** Against a deployed Worker `npm run cloud:smoke` and `npm run try:load` stop and say so; the
   figures and the switches of the hands-on deployment are on its `/v1/try/ops` page, with your passkey. The scripts run
   against a local Worker, where they make a passkey of their own (`scripts/scriptAdmin.ts`):
   - make a key for the run (step 1, `--days 1`) and put three lines in a file outside the repository:
     `ADMIN_KEYS=<its entry>`, and `SESSION_SECRET=` and `PURSER_CLOUD_CHECKPOINT_KEY=`, each with 48 or more random characters;
   - start the Worker:
     ```bash
     npm run cloud:pdfjs && worker/node_modules/.bin/wrangler dev --local -c cloud/wrangler.try.jsonc --port 8787 --env-file <that file> --persist-to <an empty folder> --var RP_ID:localhost --var ORIGIN:http://localhost:8787 --var ENGINE_JURISDICTION:global
     ```
   - let its daily job run once, which stores the sanctions list, then run the script with the key in the environment
     variable `PURSER_ADMIN_TOKEN`:
     ```bash
     curl http://localhost:8787/cdn-cgi/handler/scheduled && npm run cloud:smoke -- http://localhost:8787
     ```
   One key serves one run on the same folder: the next run takes a new key or an empty folder.

### A company compromised

Someone else got into a company's account (a stolen phone with an unlocked passkey, a leaked full key).

1. **An owner who can still sign in:** remove the passkeys they do not know, revoke every key they do not know (each
   revoke takes its children), remove the webhook if it is not theirs (`DELETE /v1/webhook`) and set it again, and read
   `GET /v1/security/events` for a staged export they did not make. A staged export's links last 15 minutes and the
   export a day; a manifest download is recorded as `export.downloaded`.
2. **No owner can sign in:** owner recovery (next section).
3. **Stop everything for the company** (last resort, the owners' own decision): `POST /v1/close` ends all access at
   once and keeps the records for the retention period. Its engine pays nothing more, also not a payment that was signed
   and waits in its cancel window; a payout already sent is still looked up. Every owner is told by e-mail. It cannot be undone from the API. Not yet exercised outside
   the tests (`test/cloud-retention.test.ts`).

Purser Cloud moves no real money. Its hands-on deployment runs the engine on test money and a simulated bank. A compromised cloud account cannot pay anyone real; real payments still need the CFO's
passkey on the runner.

### A company's books stand still, or hold rows its engine did not write (added 24 December)

The company's owners got an e-mail ("Your company's books in Purser Cloud stand still"), `GET /v1/admin/companies` shows
`books` on that company, and the security log has a `tamper.alarm`. Nothing was paid by it: what a person signs comes from
the engine itself, not from these pages.

1. Find the key that wrote: the company's owner looks in Settings, API keys, and revokes a sync key they do not know.
2. Read what is wrong: `GET /v1/admin/tenants/{id}/books`. It changes nothing. A 409 says why no repair may be made:
   `runner_books` (a runner wrote these books: they are the runner's), `engine_behind` (the engine's own ledger may be the
   older one: go to Restore first; an engine that was restored on purpose keeps this answer, and there is no way yet to
   take it back, so its books are then not repaired this way), `no_key_pushed` (no key ever wrote there: look for another cause before anything else).
3. Repair with the plan you read: `POST /v1/admin/tenants/{id}/books/repair` with `{ reason, plan_sha256 }`, signed in as a
   named admin with a fresh passkey step-up. When the plan says `engine_head: unknown` (books hit before 24 December), look
   up first whether this engine was ever restored: restored rows look like foreign ones. Only if it was not, add
   `engine_not_restored: true`; the owners read that you stated it. `left` above 0: read the plan again and repeat.
   A `plan_changed` means that somebody still writes there: back to 1.
4. The rows taken out are in `books_set_aside` under the repair's id. The owners are told, with your reason.

### Owner recovery: the only owner lost their passkey

**Not usable yet (22 December 2026): it takes two platform admins and there is one.** Until a second person holds a named
admin key ([owner-actions.md](security/owner-actions.md#a-second-platform-admin-key-for-owner-recoveries-20-november)), an
only owner without a passkey stays locked out. A second key held by the same person would make the check worthless.

Tested: `test/cloud-recovery.test.ts` (the full flow, reuse, expiry, another company, a non-owner, a racing sign-in) and
`test/cloud-recovery-two-admins.test.ts` (two different named admin keys, the legacy token refused).

1. **Check who is asking, out of band**, before anything else: a video call with the owner, their ID against the
   contract or the Chamber of Commerce extract, a call back on the number on file. Never on the strength of an e-mail.
2. **Ask for the recovery** (the first platform admin, with their own named admin key; since 20 November):
   `POST /v1/admin/tenants/{tenant id}/recovery` with `{"owner_id": "...", "check": "video_call"}` (or `in_person`,
   `phone_callback`; no free text) and the admin key as bearer. No key is issued yet: it answers 202 with a
   `request_id`, open for a day. The company's webhook gets `security.recovery_requested`.
   **A second, different admin approves it**, with their own named admin key, after checking the request:
   `POST /v1/admin/tenants/{tenant id}/recovery/{request_id}/approve`. Only now is the one-time key returned; it holds
   for 24 hours and can do one thing: start that owner's passkey enrolment. The same key cannot ask and approve, and the
   legacy admin token takes no part. A second recovery for the company is refused while one is open. The webhook gets
   `security.recovery_issued`, and the security events record both admins and how the owner was checked.
3. **Give the key to the owner** over a different channel than the one they asked on. They start the enrolment with it
   (`POST /v1/users/{their id}/enrolment`) and enrol a new passkey from the link.
4. **When the new passkey lands**, in the same write: the owner's old passkeys are removed, their sessions end, and the
   recovery key is spent (`security.recovery_completed` goes to the webhook). Until then the old passkey still works,
   so an unfinished recovery changes nothing.
5. **The owner's approval key:** a recovered owner may enrol one new approval key without an active key's
   signature; it approves nothing for 72 hours (the cooling-off), and every owner is told. If that was not the owner,
   remove the person or the key before it ends (docs/security/roles.md).
6. **If the owner finds the old passkey after all:** they revoke the recovery key from a signed-in session
   (`DELETE /v1/keys/{key_id}`); the enrolment it started dies with it.

### Runaway mail

A company's address is flooded (a mail loop, a spam run).

- The quota already caps it: per company per day in messages and bytes, 25 MB a message, counted before storing; past
  it mail is refused until the next UTC day (tested: `test/cloud-golive.test.ts`, `test/cloud-security.test.ts`). The owners see it in `GET /v1/status`.
- **To stop it entirely** (platform admin): in the Cloudflare dashboard, turn off the Email Routing rule for that
  address. Mail is then refused at Cloudflare's edge and never reaches the Worker. Not yet exercised (the addresses are live since
  18 December).
- Queued junk: the runner refuses mail it cannot read as an invoice and marks it `refused`; nothing is paid from mail
  without the inbox checks and the CFO's approval.

### What became of a mail (added 28 December)

A pilot's confirmation that never arrived: open Purser Cloud's own page, Requests. Each request says whether the mail
service took the confirmation, and "Send as a plain letter" sends it once more without the pass. For what happened after
that, Cloudflare has a log: Email Service, Email Sending, `purseragent.com`, Activity log (not Email Routing, which is the
mail that comes in). A mail that is not in that log was never sent.

To have Purser hear it by itself, once: Cloudflare, Queues, `purser-cloud-inbox`, Subscriptions, Subscribe to events; source
Email Sending, domain `purseragent.com`, all message events. From then on a request says delivered, sent back or stopped
as spam, and a confirmation that was stopped or sent back goes once more by itself, in plain words
(`cloud/src/mailEvents.ts`). Without the subscription nothing else changes.

### Webhook abuse

A company's webhook is used against someone else, or its receiver is down.

- **Built-in limits:** https only, a public host name, port 443, no credentials in the URL; signed events; at most 30
  events an hour per company; turned off after 20 failed events in a row (tested: `test/cloud-golive.test.ts`).
- **An owner:** `DELETE /v1/webhook`, then set the right one (`POST /v1/webhook` returns a new signing secret once).
- **The platform admin, when the owners do not act:**
  `npx wrangler d1 execute purser-cloud --remote -c cloud/wrangler.jsonc --command "UPDATE webhooks SET disabled_at = '<now>' WHERE tenant_id = '<id>'"`.
  Tell the owners why. Not yet exercised.

### Deploy (added 20 November)

**The version that encrypts files goes out in its own order, on each of the two deployments**: the sealing key seen to
work, a bookmark, a quiet hour, and never back. Read
[the ordered steps](security/owner-actions.md#deploying-the-version-that-encrypts-files) before you deploy `purser-try` or
`purser-cloud`.

One command, run by the owner on their own computer with their wrangler login (no secret in the script, in CI or in
its output): `npm run deploy` (`scripts/deploy.ts`; ASVS V1.14.4, V14.1.1).

1. It refuses a tree with uncommitted changes, or a commit that is not on `origin/main` (it fetches `origin` first):
   only merged code goes live. For purser-try and purser-cloud it also refuses a commit that does not hold the one that is
   live: an older version, whatever way it was asked for (`test/deploy-older.test.ts`). When the live health names no commit
   it asks Cloudflare which version it serves; when that says nothing either it refuses. Then look it up yourself, with
   the wrangler login (`wrangler` is `node worker/node_modules/wrangler/bin/wrangler.js`, from the repository root):
   `wrangler deployments status -c cloud/wrangler.jsonc` names the version, and
   `wrangler versions view <version id> -c cloud/wrangler.jsonc` its `GIT_SHA`: that is the live commit. Not GitHub's list
   of deployments: a deploy that went live and failed its check is not on it, so it can name an older one. Then name it:
   `npm run deploy -- --only purser-cloud --live-commit <commit>`.
2. It builds each Worker's bundle once (pdf.js copied into `cloud/public`, the relay's pages generated, then
   `wrangler deploy --dry-run --outdir`, purser-try's assets beside its script) into a temporary folder, and deploys
   exactly those files (`wrangler deploy <script> --no-bundle`, purser-try with `--assets`): purser-try
   (`cloud/wrangler.try.jsonc`), then kit11 (`worker/wrangler.jsonc`, then its `RELAY_TOKEN` secret; `npm run
   relay:deploy` is this command for kit11 alone), each with `--var GIT_SHA:<short sha> --var BUILT_AT:<build time>`. The product's `purser-cloud`
   (`cloud/wrangler.jsonc`) goes out only when it is named: `npm run deploy -- --only purser-cloud`. For purser-try and
   purser-cloud the script first prints a bookmark of the D1 database (keep it: the way back if a migration goes wrong)
   and applies the pending migrations; no bookmark, or a migration that fails, and nothing of that target is
   deployed ("A migration that fails", below; `test/deploy-migrations.test.ts`).
3. It reads purser-try's `/v1/health` and kit11's `/health` until each reports that commit in `build.sha` (a minute at
   most) and checks the baseline security headers. The deploy of a Worker that fails this check exits non-zero.
   - **kit11** (the site and the relay) is put back at once to the version that served before the deploy, by its id, which
     the script reads and prints first (`wrangler rollback <version id> -c worker/wrangler.jsonc`, P10-021,
     `test/deploy-rollback.test.ts`). It says "rolled back" only after it saw that version live again. Not known which
     version served: nothing is rolled back, and it says so. `--no-rollback` leaves it as deployed. By hand: find the id
     with `wrangler deployments list -c worker/wrangler.jsonc`, and always name it. Without an id wrangler takes the version
     before the last deployment, and that is the failed one again, since putting `RELAY_TOKEN` deploys a second version.
     The old version comes back with the `RELAY_TOKEN` it had.
   - **purser-try and purser-cloud are never rolled back** to a version from before 22 December, by the script or by hand:
     it hands out an encrypted invoice as if it were the file, stores new files in plain form, and lets a payment go that a
     person stopped. Go forward: repair it on `main` and deploy again (`test/deploy-safe.test.ts`).
   - A D1 migration is never rolled back by any of this (`docs/ops/migrations.md`).

   **After purser-try or purser-cloud: is a person's own PDF really read?** `npm run live:own-pdf`, or
   `npm run live:own-pdf -- <origin>` for another address than the portal's. On 29 December 2026 it was not, for anybody, while
   every test of the source passed: what reads the PDF is sent to the browser as text, and in the deployed bundle that text
   was another one. The command opens the frame that reads (`/pdfview`) as the portal does, in headless Chromium, hands it a
   made-up invoice with one sentence in white on white, and exits non-zero unless every field and that sentence come back. It
   needs no sign-in and sends nothing: it asks for four addresses with GET and stops everything else
   (`scripts/live-own-pdf.ts`, `test/live-own-pdf.test.ts`, which holds it to the pages bundled as they are deployed). It needs
   a Chromium: `npx playwright install chromium`, or `CHROMIUM_PATH`. When it fails nothing of an invoice is at risk, and a
   pilot cannot hand in one of their own: repair it on `main` and deploy again.

   **Checked before anybody gets it** (`--check-first`, or the box "check_first" of the deploy workflow; P10-021). For every
   target. The migrations go in, the bundle goes up as a new version, and that version is put beside the live one at 0%:
   everybody keeps getting the live one while the script asks the new one for its health (the
   `Cloudflare-Workers-Version-Overrides` header). Right: it serves alone, then the config's crons, addresses and queue
   readers are set. Wrong: the live version is put back alone; nobody ever got the new one, so there is nothing to roll
   back, and purser-try and purser-cloud can use it although they only go forward. kit11 keeps the relay token it has: to
   change that, deploy without this. The checks of step 3 follow as always. Not yet run against the live account
   (`test/deploy-canary.test.ts`): use it on purser-try first.

   **Gradually** (`--canary <1-50>`): refused for every target now. kit11's secret deploys a version at once, and the other
   two would serve the version from before file encryption beside the new one. What it does once that no longer holds: the bundle goes up as a new version that serves nothing
   (`wrangler versions upload`), then serves that percentage beside the live version (`wrangler versions deploy
   new@P% old@(100-P)%`). The new version itself is checked through the `Cloudflare-Workers-Version-Overrides` header
   and the mix must answer 200 ten times; then it is promoted to 100%, or the old version is put back alone and the
   deploy exits non-zero (`test/deploy-canary.test.ts`). Not yet run against the live account.
   With `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (read only) set, each Worker's live script modules are then
   read back and held to the bundle built and attested, by SHA-384 (P10-020, `src/ops/cloudDrift.ts`
   `deployedScriptDrift`, `test/cloud-drift.test.ts`); a module changed, added or missing fails the deploy. Without
   them the run says it was not compared.

   **Is what runs what we shipped?** (P10-005, P10-020; [`live-watch.yml`](../.github/workflows/live-watch.yml), daily.)
   Three looks, all read only; a difference is a red run.
   - `npm run code-transparency -- check-live`: every file, page and script the sites serve, against the signed manifest.
     It needs no token.
   - `npm run cloud:drift`: what Cloudflare runs, against the repository. Each Worker's bindings and where they point,
     variables, crons, logs, addresses and queue readers against its config at the commit it runs; the zone's TLS, DNSSEC
     and Worker routes against `src/ops/cloudSettings.ts`; and the running code against the signed manifest: one version
     alone at 100%, its modules by SHA-384, its commit on `main` and not older than the last deployment on record. It
     needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_READ_TOKEN`, a token that can only read (the permissions are in
     `src/ops/cloudDrift.ts`; the deploy's token is not used, since it can write). In GitHub both are secrets of the
     environment `live-watch` (allow `main` only); without them that job asks nothing and says so. No value is printed; the
     public log says how many differences and of what kind, and the same command on your own computer says which.
   - `npm run account:activity -- --since <time>`: who changed something at Cloudflare or GitHub (P20-009): a new token, a rule,
     a key, a webhook, a secret, a member. What an ordinary day has is a short list in `src/ops/accountActivity.ts`; anything
     else is told once, as "was that you?". The public log says how many acts of which kind; the same command on your own
     computer says who and when. It asks Cloudflare with `CLOUDFLARE_READ_TOKEN` and GitHub's keys, webhooks and secrets
     with `OWNER_READ_TOKEN`; without one of them that part is not asked. An act of yours that comes back every week goes on
     the list, in a pull request.
   - A difference you made on purpose goes into the config, or into `src/ops/cloudSettings.ts`, in a pull request. One
     nobody made: treat it as a break-in (`docs/compliance/incident-response.md`), and change the Cloudflare tokens first.

   **What a rollback does not bring back (P17-034; the drill: `test/rollback-drill.test.ts`).** A rollback puts older
   code on the same data; a restore (D1 Time Travel, a backup, an older ledger file) puts older data under the same
   code. Neither pays a bill again. A rollback revives no revoked credential; **a restore does**, for all that was revoked
   after the restore point:
   - an admin key removed from `ADMIN_KEYS` (by a value with a raised `serial:<n>`) is recorded as removed in D1
     (`admin_keys_seen`, on the first admin request after the change and on the daily job) and refused whatever
     `ADMIN_KEYS` lists later, so a version from before the
     removal, or an old copy of the secret put back, does not bring it back (the deleted legacy token likewise). A key
     removed by mistake is not re-added: make a new one;
   - a company API key, a session and a passkey are revoked in D1 rows, which a code rollback leaves as they are; a
     Worker started fresh on the same database refuses them (the drill runs the schema again, as a version's first
     request does). **After a restore of the database they work again** when they were revoked after the restore point:
     revoke each one again, from the security log at the sink (`key.revoked`, `passkey.removed`, `access.change`);
   - a payout row is written `SUBMITTING` before the bank is called and its request id is derived from the company's
     key and the bill (`src/payouts/requestId.ts`): older code on the same ledger does not send a paid bill again, and
     a ledger restored from before the payout plans it under the same request id, which Airwallex refuses as a
     duplicate (`test/payout-request-id.test.ts` holds the restore cases in full). A company's approver-key log is
     anchored in D1 outside its own store: a store cut back below the anchor is refused as a rollback
     (`test/keylog.test.ts`).
   **Payments that were under way (P25-020; the same drill).** Going back, and forward again, in this order:
   1. Stop new payments first: the emergency stop of each company concerned, or the platform freeze for all.
   2. Write down which payouts are open: `SUBMITTING` (asked, no answer), with a transfer id and not finished, and batches
      with one signature of two. `npm run reconcile` on the runner lists them; in Purser Cloud each company's engine does it
      within the hour.
   3. Go back. Whatever version runs, a payout with no answer is looked up under its request id and taken over; it is sent
      only when the bank does not have it, under that same id. One the bank has is never sent again. A batch with one
      signature stays one signature short: nothing of it is paid until the second person signs.
   4. **A status this version does not know is not paid.** The payment stands still, and its bill cannot be paid another
      way meanwhile. A person looks at it, or it goes on when the newer version is back.
   5. Go forward again, let the reconciliation run once with no difference, and only then lift the stop.

   **What an older version does not know.** A `purser-try` or `purser-cloud` from before 22 December does not know a
   person's stop ("Stop all payments"): an approved payment whose waiting time ends is sent all the same. If going back
   cannot be avoided, first have the CFO of each company with an open row in `payment_stops` sign the emergency stop
   (`freeze`), which the old version honours. Switching `awx_act` and `awx_act_try` off holds Airwallex payouts only, not
   those of a company on the stand-in bank. A `kit11` from before 22 December shows pilot requests with an empty name
   and address once `PILOT_SEAL_KEY` is set and the hourly job has run, and finds none by address. Nothing is lost: do
   not delete them, go forward again.

   After any rollback or restore, re-run the rotation of every other secret rotated since the target version was
   deployed (the session, sealing and checkpoint keys of `docs/security/key-rotation.md`): those are not rows in D1.

4. With `GITHUB_TOKEN` or `GH_TOKEN` set (a token that may write deployments on this repository), it records each
   target as a GitHub Deployment of the full commit (environment `purser-try` or `kit11`) with a success status
   carrying the Worker's address and, in a workflow, the run's log; the repository's Environments page then shows what
   is live. Without a token it prints one line saying the deployment was not recorded on GitHub. The token goes to
   `api.github.com` only and is never printed.

Since 4 December the deploy is also gated on the code itself ([code-transparency.md](security/code-transparency.md)):
it builds each bundle **twice** with the pinned toolchain and environment and refuses any difference; it signs each
target's code manifest with the code transparency key and publishes it in Rekor (`PURSER_CODE_TRANSPARENCY_KEY[_FILE]`
and `PURSER_TRANSPARENCY_KEY[_FILE]` in the environment; or the records CI published, with `--manifests <dir>`);
it refuses an unsigned commit and a manifest that is not signed, not in the log or not the bundle's; it deploys the
manifest at `/.well-known/purser-code-manifest.json`; and after step 3 it fetches every served file, approval page and
script and exits non-zero on any difference from the manifest.

`npm run deploy -- --check-only` runs step 3 alone (which commit is live, and whether it is the one checked out), and
the live code against the manifest each site serves.
`npm run deploy -- --only purser-try` (or `kit11`, or `purser-cloud`) deploys, checks and records that one target.
`npm run deploy -- --build-only <dir>` only builds the bundles into `<dir>/<target>/` (no credentials needed), and
`npm run deploy -- --prebuilt <dir>` deploys bundles built before, as they are (how deploy.yml runs it).
Without `--only` it deploys the hands-on deployment (`purser-try`, with its migrations) and the site (`kit11`), and says
that it leaves `purser-cloud` out. `--check-only` and `--build-only` take all three.
Tested: `test/deploy-traceable.test.ts` (the refusals, the stamp, the post-deploy check, both health answers, the
GitHub Deployment records against a stand-in for GitHub's API, `--only`).

**From GitHub Actions** ([deploy.yml](../.github/workflows/deploy.yml), added 30 November; not yet run): the same
command, by hand only (Actions, deploy, Run workflow, on `main`), split so that the code that builds never runs beside
a secret. Job `build` (no environment, no secret, installs without install scripts) runs `npm run deploy --
--build-only`, attests every file of both bundles (SLSA build provenance through GitHub's artifact attestations) and
keeps them as the run's artifact `bundles` for 90 days. Then job `purser-try`, then `kit11`, each in the GitHub
environment of that name: it installs without install scripts, downloads the bundles, verifies every file with
`gh attestation verify` (signed by deploy.yml, for this commit, on `main`, on a GitHub-hosted runner) and runs
`npm run deploy -- --only <target> --prebuilt <dir>` with the Cloudflare secrets in that step alone and the job's
token, which records the deployment (the environments are set `deployment: false`, so GitHub does not add a second
record of its own). What goes live is byte for byte the attested bundle. Every job blocks outbound traffic to all
but the hosts it lists (Harden-Runner). The jobs `purser-try` and `purser-cloud` print the D1 bookmark and apply the
pending migrations themselves, as in step 2: the bookmark is in the job's log.

The owner's one-time setup for the workflow:

1. Settings, Environments: create `purser-try` and `kit11`. For each: add yourself as a required reviewer, and under
   Deployment branches and tags choose Selected branches with the rule `main`.
2. In each environment, add the secrets `CLOUDFLARE_API_TOKEN` (an API token made for this workflow, with the
   permissions the deploy uses today, Workers Scripts: Edit first; in `purser-try` also **D1: Edit**, for its migrations;
   not your wrangler login) and `CLOUDFLARE_ACCOUNT_ID`.
   Environment secrets reach only jobs in that environment, after your approval.
3. In `kit11`, add `KIT11_RELAY_TOKEN`: the relay token your runner uses (from your `.env`). Without it the job stops
   before deploying: a token derived from the workflow's Cloudflare token would replace the Worker's `RELAY_TOKEN` with
   one your runner does not hold. If your runner derives its token from your own Cloudflare token (no
   `KIT11_RELAY_TOKEN` in `.env`), set the variable in `.env` first so both sides use the same value.
4. Nothing else: the deployments are written with the job's own `GITHUB_TOKEN` (`deployments: write`), and the
   attestations with its OIDC token.
5. Since 16 December the workflow deploys the product's Purser Cloud too (`purser-cloud`, app.purseragent.com), third,
   after kit11 (it binds kit11's AwxGateway service). Create the environment `purser-cloud` as in step 1 (yourself as
   required reviewer, `main` only) with the same two secrets; its `CLOUDFLARE_API_TOKEN` also needs **D1: Edit**,
   because `npm run deploy` prints a bookmark and applies its pending D1 migrations before the code (see Restore for the way
   back). Do [the ordered steps](security/owner-actions.md#deploying-the-version-that-encrypts-files) before you approve the job. Without the environment's token the job stops
   before deploying, rather than run in an environment GitHub made on the fly with no reviewer.

#### The first deploy after `97ed0785`: the exact order (22 December)

Live on all three Workers when this was written: `97ed0785`, with migrations up to `0039`. This deploy adds `0040` and
later, on both databases, and starts encrypting companies' files. Take a quiet hour, not around 03:17 UTC
(purser-cloud's daily job), and start just after a purser-try job (17 minutes past each hour).

**Before, from the repository root, logged in to wrangler:**

1. The secrets: `PILOT_OWNER_EMAILS` on kit11 and the check of the sealing key on both Clouds
   ([owner-actions.md](security/owner-actions.md), "Who may open `/inbox`" and "Deploying the version that encrypts files",
   step 1). Set no new `OAUTH_TOKEN_KEY`.
2. The token in the GitHub environment `purser-try` may edit D1 (as `purser-cloud`'s). Without that right the job stops at
   the migrations and the version that is live stays.
3. What is pending, on each database; it changes nothing:
   `worker/node_modules/.bin/wrangler d1 migrations list purser-try --remote -c cloud/wrangler.try.jsonc` and
   `worker/node_modules/.bin/wrangler d1 migrations list purser-cloud --remote -c cloud/wrangler.jsonc`.
   Expected: `0040_a2a_tasks.sql` and later, nothing older. **An older one in the list: stop**, that database is not where we
   think it is; find out why first.
4. The way back for the data: each job prints its database's bookmark before the migrations. Keep both.

**The deploy:** merge to `main`, then Actions, deploy, Run workflow. No `--canary` this time: with two versions at once, the
old one would be given files that only the new one can open. Approve one job at a time, and look before the next:

| | Job | What it does, in order | Look before you approve the next |
|---|---|---|---|
| 1 | `purser-try` | migrations on `purser-try`, the Worker, the health check | `/v1/health` there says `"ok": true`; start the full demo (`/try/full`) and let it read a sample invoice |
| 2 | `kit11` | the Worker (no database of this kind), its relay token, the health check | the site opens; `/status` and `/inbox` too |
| 3 | `purser-cloud` | migrations on `purser-cloud`, the Worker, the health check | app.purseragent.com: sign in, open an older invoice, upload a new one |

kit11 comes after purser-try and purser-cloud after kit11 because each calls the one before it. A job that fails stops the
ones after it. From your own computer: `npm run deploy` does the first two in the same order, then
`npm run deploy -- --only purser-cloud` the third.

**After:** once per deployment, register your admin passkey on it (["Platform admin keys"](#platform-admin-keys), step 2b):
until then no platform action works there, the hands-on deployment's figures and switches included. Then
`npm run deploy -- --check-only`, and the workflow *uptime-probe* once by hand: every address answers. The next
day, step 5 of "Deploying the version that encrypts files" in owner-actions.md: no refused files.

**A migration that fails.** The deploy stops and says so; that Worker and the ones after it keep their old version.
Wrangler undoes the file that failed; the files before it stay applied and are remembered. That is safe: after every
one of them the version of `97ed0785` still works (`test/deploy-migrations.test.ts` runs them one by one on its database).
So change nothing by hand and restore nothing. Read the error, repair it in a pull request, run the deploy again: it goes
on from the file that failed.

**Back to `97ed0785`.** Only kit11, the site: the script puts it back by itself when its check fails (step 3 above).
purser-try and purser-cloud never go back. The old version cannot open a file the new one encrypted and takes it for the
invoice itself, stores new files plain, and lets a payment go that a person stopped.

- A Cloud's check fails: the new version stays live and the run ends red. Ask for no uploads and no payments, repair it on
  `main`, deploy again.
- **Never put the database back (Time Travel) because of the code**: that throws away invoices and approvals made
  since. It is only for data that is wrong (Restore, below).

#### The bank gateway in a Worker of its own (added 26 December)

`purser-gateway` (`worker/src/gatewayWorker.ts`, `worker/wrangler.gateway.jsonc`) holds the key that moves money and
nothing else: no page, no form, no address. Purser Cloud's engine reaches it over a service binding. In it a money call
always needs its signed terms; no setting changes that. The site Worker keeps its own gateway until the key has moved.

The order, each step after the one before is seen to work:

1. Deploy kit11 at this commit or later: the new Worker asks its memory (the entrypoint `AwxProofMemory`) which request
   ids, keys and day sums went through before.
2. `npm run deploy -- --only purser-gateway`. It has no address, so it is checked at Cloudflare: the version that serves
   alone must name this commit. It prints the secrets still to be set.
3. Set its secrets: `AWX_ACT_CLIENT_ID` and `AWX_ACT_API_KEY` (a new key at the bank, with beneficiaries, FX, transfers
   and batch transfers), then `AWX_GATEWAY_WRITE` with the value `on`.
4. In a pull request, change `"service": "kit11"` to `"service": "purser-gateway"` in the `AWX_GATEWAY` line of
   `cloud/wrangler.try.jsonc`; deploy purser-try and make one test payment. Then the same in `cloud/wrangler.jsonc`. The
   deploy refuses a Purser Cloud that binds the gateway before the gateway serves and holds its secrets.
5. Take the money rights off the key the site Worker holds (it only reads), and delete its `AWX_ACT_*` secrets.

**Back:** the word `kit11` again in the same line, and deploy. A request id used meanwhile is then known to the engine and
to the bank, which both refuse it twice; the site gateway's own count of the day starts without it. A version of the
gateway that is not right goes back by itself, or with `wrangler rollback <version id> -c worker/wrangler.gateway.jsonc`.

Leave the binding `OLD_PROOFS` where it is. The new gateway takes a company's keys and its newest checkpoint over at that
company's first payment: without the binding, a second approver of a company that had not paid since would wait three days. The platform freeze (`scripts/freeze.ts`)
stops both gateways once a Purser Cloud binds the new one. Tests: `test/awx-gateway-worker.test.ts`.

### Restore

Two layers, different purposes.

- **A whole-database mistake** (a bad migration, a wrong bulk update): D1 Time Travel, Cloudflare's point-in-time
  restore of the whole database **in place**, scripted since 5 December (`cloud/scripts/d1TimeTravel.ts`):
  1. `cd` to the repository root, with `CLOUDFLARE_API_TOKEN` set and `npm --prefix worker ci` done.
  2. Find the point: `npm run cloud:time-travel -- info --database purser-cloud --timestamp <ISO time before the mistake>`.
  3. Stop intake first, until step 4 is done: no uploads, no invoice e-mails, no new companies. What arrives between the copy of
     the keys and the restore is lost with its key. Then restore: `npm run cloud:time-travel -- restore --database purser-cloud --timestamp <ISO time> --confirm purser-cloud --keys-file <new file outside any repository>`
     (or `--bookmark <b>`). It copies `tenant_deks`, `sealed_files` and `engine_file_keys` (the only keys to the companies' files,
     wrapped) to that file first and puts them back after; if that failed it says so and gives the command (after a restore to
     before migration 0045, apply the migrations first). Do not leave it at that: files stored since do not open without them.
     A key made after the restore is never deleted: the script keeps it and names it where a person must look. If the payout switches and the keys both
     fail, the error holds both, with the command and the undo bookmark. **Delete the keys file** once a file stored after the
     restore point opens. It refuses a time in the future or outside the window (30 days on Workers Paid; pass
     `--window-days 7` on Free) and a production database without `--confirm` repeating its name, and prints the
     bookmark that undoes it before it restores.
  4. Repeat every closing, purge and personal erasure made after the restore point: the restore brought those rows back. A
     company that set its own KMS key after that point sets it again. A restore moves every company back in time: tell every company, and have each runner sync again (its ledger is
     ahead; the sync is idempotent). Check `GET /v1/health`, then each company's chains (`npm run drill:backup` shows
     the check; on a real database, `npm run backup:offsite -- d1` refuses a database whose chains break).
  Rehearse it on a scratch database first: `npm run cloud:time-travel -- drill --database purser-drill --record <file>`
  (it refuses purser-cloud and purser-try). **Not yet rehearsed on the account** ([backup-and-restore.md](ops/backup-and-restore.md)).
- **Cloudflare itself lost** (the account, the database and its Time Travel): the nightly sealed export
  (`offsite-backup.yml`, at the second location). Restore it into a scratch database on a machine that holds the owner's
  key: `npm run backup:offsite -- restore --kind d1 --database purser-try --name <backup> --key <owner.key> --scratch <file>`
  (both chains of every company and every table's rows checked), then load the SQL into a new D1 database
  (`npx wrangler d1 execute <new> --remote --file <the opened SQL>`, from `worker/`'s wrangler).
- **One company** (its rows are wrong or gone): its export.
  1. Make or keep a backup: `POST /v1/export/staged` (admin and read) builds it into the document store (D1 today) in parts behind 15-minute
     signed links; download the manifest and each part, and each document from `/v1/documents/{sha256}`. Check each
     part against the SHA-256 in the manifest. (Small companies: `GET /v1/export` in one response.)
  2. Join a staged export back with `joinStagedExport` (`cloud/src/restore.ts`) into the one-object form.
  3. Restore with `importTenant` into a new, empty company: it checks both hash chains and every document before
     writing anything. Owners then make new API keys and set the webhook again (secrets are never in an export).
  Tested: `test/cloud-restore.test.ts`, `test/cloud-export-staging.test.ts`, on SQLite and on local D1. **No route or
  command runs a restore in production yet**: it needs a one-off Worker or a script with the D1 binding.
- **Documents** (in D1 today) are written once under their SHA-256 and never changed; the export lists them, so a lost
  document is found by its hash in any earlier download.

#### The bank gateway after a restore (added 26 December)

The bank gateway keeps the number of the newest signed checkpoint it saw of each company. After a company's engine is put
back to an earlier moment, or its checkpoints start afresh, its next payment is refused there, with the alarm
`gateway_record_refused` and a notice to the owners. That is meant: a person first makes sure the restore was real.

1. Compare the company's payments since the moment restored to with the bank, by their request ids. A payment the bank has
   and the ledger does not is put right first.
2. `GET /v1/admin/tenants/{id}/gateway-record` answers `{ kept }`: the checkpoint the gateway saw.
3. `POST /v1/admin/tenants/{id}/gateway-record` with `{ kept, reason }`, as a named platform admin with a fresh passkey
   check. It waits a day, and a second named admin can start it at once ([roles](security/roles.md)); every owner and the CFO
   are told and can stop it. Then the gateway writes down who and why, and the next payment starts the line from there.

It is one step per company and works once: a second step back is refused again. No restore of the read model in D1 alone
needs it. **No real restore: do not take this step; it is the alarm doing its work.** Test: `test/awx-gateway-head.test.ts`.

### Restore drill

`npm run drill:restore` runs the runner's backup and restore end to end, locally (`src/e2e/restoreDrill.ts`, no
network, test money only): a demo company pays one invoice and has a second planned and approved; the backup above is
taken (the ledger, its `-wal` and its signed checkpoint file, copied with the runner stopped); the runner runs on (the
second invoice is paid, a third planned and paid); the files are deleted; the backup is copied back and opened by a
fresh process. It then checks the hash chain and the signed checkpoints, that the checkpoints kept outside since show
the restored ledger as older (a restore is never silent), that neither invoice paid after the backup is paid again
(their derived payout request ids, `src/payouts/requestId.ts`: Airwallex's stand-in answers the repeat as the live
sandbox did, and the ledger adopts the transfer), that the ledger and Airwallex agree, and how long it took.
`npm run drill:restore -- record` writes the result to [evidence/restore-drill.json](evidence/restore-drill.json) and
[evidence/restore-drill.md](evidence/restore-drill.md); `test/restore-drill.test.ts` holds the record to the drill's
output. After a real restore, before paying anything: `npm run verify-audit` (against the outside copy of the checkpoints
too), `npm run reconcile`, and a person accepts the restored ledger ("The audit log does not match its checkpoint").

## Uptime and SLO alerts (added 5 December)

The uptime monitor (`src/ops/uptime.ts`) runs in the kit11 Worker every five minutes (`worker/src/uptimeDesk.ts`) and,
independently, from GitHub Actions (on a schedule; GitHub decides its timing, so no interval is promised) (`.github/workflows/uptime-probe.yml`). Each alert is sent once, to
the channels the owner set (`UPTIME_EMAIL_WEBHOOK_URL` and `_TOKEN`, `UPTIME_NTFY_URL` and `_TOKEN`,
`UPTIME_SLACK_WEBHOOK_URL`), and its recovery once. An address that stays
down is told again after 15 minutes and then every half hour, one message for all of them, until it answers or you tap
*I saw it* on Today in `/inbox` (since 22 December; from the Worker only: when that Worker itself is down, GitHub's one
message is all there is). State: `https://kit11.max-31b.workers.dev/status/uptime.json`; from
GitHub, the open issue labelled `uptime-down`.

| Alert | Means | First steps |
|---|---|---|
| **DOWN: `<address>`** | Two probes in a row failed (non-2xx where 2xx is expected, the wrong shape, no answer in 10 s) | Open the address yourself. Both hosts down at once, or seen from GitHub only: a Cloudflare incident (cloudflarestatus.com) or our account; one host: its last deploy (kit11 may go back; the portal and the demo never do, repair them on `main` and deploy again: "Deploy", step 3), its `/health` or `/v1/health` (D1 or R2 down: "D1 or R2 down"). Payments are not affected by a page being down: the runner and the money path do not depend on these pages |
| **SLO missed (availability): `<host>`** | Over 30 days, more than 0.5% of probes failed: the error budget is spent | The [error budget policy](ops/slo.md#error-budget-policy): fixes only until it recovers (a rollback only of kit11); write the cause up as an incident |
| **Claude refuses every request** (since 22 December) | Three plain 400s in a row about at least two different invoices or requests, with none that worked between them. The reason is not known: the provider gave no code | Owner: check the account's credit, its spend limit and the settings at Anthropic. Invoices are held for a person until then. It clears by itself at the first call that works |
| **Claude refuses: the bill** or **Claude refuses: the key** (since 22 December) | The AI service answered 402 or a typed spend limit (the bill), or 401 or a typed permission error (the key); read from `ai.refuses` in `GET /v1/health` | Owner: the bill: add credit or raise the limit in the AI provider's console. The key: make a new one there and set the Worker's secret again (`wrangler secret put`, typed at the prompt). Until then invoices are read by code and held for a person. It clears by itself at the next call that works |
| **Sanctions list not renewed**, then **too old** (since 24 December) | The portal and the demo each fetch the EU's list themselves once a day. The first message: the list is more than 3 days old and the renewal fails. The second: it is 5 days old or more, or there is none. No message when the health page could not read the list: that says nothing. The message says why, in English and Dutch; read from `sanctions` in `GET /v1/health` | From day 7 payments above the limit wait, for every company. Renew it by hand before that: `npm run sanctions:update`, merge, deploy ([steps](security/sanctions-screening.md#it-renews-itself)). "Many names are gone": compare the EU's file with the committed list before you merge it; if the EU did take them off, that deploy is what lets the renewal go on. It clears by itself once a list is in |
| **List of unsafe keys not read** (since 26 December) | The portal and the demo each read the FIDO Alliance's list of unsafe kinds of approval key once a day, and again three hours after an attempt that got no file. The message comes when the last good reading is more than 3 days ago and the reading fails, never for one miss. It says why, in English and Dutch; read from `key_models` in `GET /v1/health` | Every key keeps working and nothing waits. Look in the Worker's log for `key_models_not_read`. "The signature could not be trusted": treat it as an alarm, and compare with `npm run mds:refresh`, which reads the same list on the runner. It clears by itself at the next good reading |
| **Sentinel Guard has gone quiet** (since 26 December) | Three looks in a row, five minutes apart, `GET /v1/health` of Purser Cloud said `guard_ok: false`: no round of the guard finished for more than half of the companies in twenty minutes. Never for one look, and never while the page itself does not answer (that is DOWN). One message, and one when it runs again | Payments go on under every other check. Look in the Worker's log for `guard_failed` and `guard_company_failed`; the last deploy or a slow database is the usual cause. It clears by itself at the next look after a round that finished |
| **SLO at risk (error budget burning)** | Over 6 hours failures ran above 6 times the budget's rate (it would be gone in 5 days) | As for DOWN; look at the hours in `/status/uptime.json` (`slo.conditions`) for a pattern (one address, one time of day) |
| **SLO missed (latency): `<address>`** | The address's p95 over 24 hours is above its objective (2.5 s for pages, 5 s for APIs) | Workers Logs for the slow route; a slow dependency (D1, the engine, Airwallex's sandbox); the last deploy |
| **The Worker's monitor down** (from GitHub: `kit11 uptime monitor`) | `/status/uptime.json` does not answer, has not run for 15 minutes, `alerting.ok` is false or `log_shipping.ok` is false | Not deployed with the cron, or a channel or the log sink unset or wrong: the JSON's `alerting.problems` and `log_shipping.problem` say which, by name. Set it with `wrangler secret put` from `worker/` |
| **The probe run fails with "uptime alerting not set"** | No channel secret in GitHub, or one set wrongly | Set the `UPTIME_*` repository secrets; add the channel's host to the repository variable `UPTIME_ALERT_EGRESS` when it is not ntfy.sh or hooks.slack.com |

A notice that no channel took is retried on the next rounds (six attempts, never past a day) and logged
(`uptime.delivery_failed`, `uptime.notice_given_up`); while no channel is set nothing is dropped: the notices wait.

## Security log shipping (added 5 December)

Both Workers ship their security events (rate limits, refusals, failed signatures, tamper and integrity alarms) to the
owner's sink: `LOG_SINK_URL` (a Logpush-compatible HTTPS endpoint) and `LOG_SINK_TOKEN`, Worker secrets
(`src/ops/logShip.ts`). **`log_shipping.off`** (an error line every run, `log_shipping.ok: false` on kit11's
`/status/uptime.json`): the sink is unset or wrong; nothing is lost, the rows wait in the Workers' own stores (a year in
Purser Cloud, `security_log`). **`log_shipping.failed`**: the sink refused or did not answer; the same batch goes again
next run. Check the sink's own status, then its token.

**Checking a copy.** Each line carries the hash of the line before it and its own, and each batch ends with a line that
says how many went and where the chain stands. Download the log and run
`npm run log:check -- <file.ndjson> --head <hash>`, with the newest `head` from the Worker's own `log_shipping.sent` line:
it names a line that was changed, taken out or put elsewhere, a batch that is short, and an end that was cut off. A batch
sent twice, because the sink's answer was lost, is counted and is no error. A copy that begins later than the log takes
`--after <the last hash before it>`. Without `--head` the copy is only whole in itself.

## Nightly DAST findings (added 5 December)

`dast-zap-nightly.yml` scans both hosts with ZAP's baseline (read-only) at 03:17 UTC; its report job keeps one open
issue labelled `dast-nightly` while it fails and tells the alert channels once, and once when it passes again. Open the
run's artifacts (`zap-nightly-kit11`, `zap-nightly-purser-try`): a new alert is either fixed (a header in
`worker/src/core.ts` or `cloud/src/baseHeaders.ts`) or, with its reason, accepted in `.zap/rules.tsv` by a person. Never
accept a High.

## Off-site backup failed (added 5 December)

`offsite-backup.yml` is skipped (grey) while the repository variable `PURSER_BACKUP_EGRESS` is unset: then no second
location is chosen and no copy is made. Once it is set, it fails when a secret is unset (a public log does not say which), when `wrangler d1 export` fails (the token, the
account), when the database does not check (**a broken hash chain is an integrity incident first**: "Integrity
alarms"), or when the destination does not give back what was sent. A backup that did not happen is never green: fix
and re-run it by hand (Actions, offsite-backup, Run workflow). The runner's own backup (`npm run backup:offsite --
ledger`) fails the same ways, with exit 1.

## A security incident: the playbook (added 5 December)

For any incident the alarms above, the security log or a report raise (a key leaked, an account taken over, tampered
records, a breach of a host):

1. **Contain** (minutes). Money first: pull the emergency stop ("The emergency stop") when payments could be affected;
   in Purser Cloud switch the agents' payouts off (`awx_act` off) and, for one company, "A company compromised". The
   platform itself: "Everything at once: the platform freeze".
   Revoke what leaked ("A leaked key: the first hour"; "A leaked key, session or admin token").
2. **Keep the evidence** before changing anything: the shipped security log at the sink (it outlives the Workers'
   stores), `GET /v1/admin/security-log` (platform admin) and the relay's `/api/security`, Workers Logs, the audit chain's head
   (`npm run verify-log`), a sealed backup (`npm run backup:offsite -- ledger`; the nightly D1 one). Note times in UTC.
3. **Scope**: which companies, which keys, which payments. Every money event records who decided it (L2); the audit
   chain and its checkpoints show what changed (`npm run verify-audit`). Reconcile with Airwallex (`npm run reconcile`).
4. **Eradicate and recover**: rotate every key the attacker could have read; restore only from a backup whose chain
   verifies (`npm run backup:offsite -- restore`, "Restore"); run the restart check; lift the stop by proposal and Face
   ID only.
5. **Tell**: the companies affected, within the times in [incident-response.md](compliance/incident-response.md)
   (GDPR's 72 hours to the authority for a personal-data breach); test money only in this build, so no customer's money.
6. **Learn**: an incident record, the cause, the control that missed it, a test of the refusal that now holds it.

