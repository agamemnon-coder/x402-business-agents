# Purser Sentinel: the scoring method

Purser Sentinel is the single view of Purser's security. It is computed by code from the repository's committed
records and configuration, never from a claim: no status below is set by hand, and no model output changes one. Test
money only: the Airwallex sandbox and the Alta (formerly Metal) testnet. Nothing here is a certificate.

[Statuses](#statuses) · [The registry](#the-registry) · [The scores](#the-scores) · [Live checks](#live-checks) ·
[Drift alarms](#drift-alarms) · [The advisor](#the-advisor) · [The visuals](#one-source-for-the-visuals) ·
[Reproducing a record](#reproducing-a-record) · [Limits](#limits)

The code: [src/sentinel/registry.ts](../../src/sentinel/registry.ts) (the registry, the statuses and the scores),
[src/sentinel/alarms.ts](../../src/sentinel/alarms.ts), [src/sentinel/posture.ts](../../src/sentinel/posture.ts) (the
record), [src/sentinel/advisor.ts](../../src/sentinel/advisor.ts), [src/sentinel/visuals.ts](../../src/sentinel/visuals.ts)
and [src/cli/sentinel.ts](../../src/cli/sentinel.ts). Its tests:
[test/sentinel-registry.test.ts](../../test/sentinel-registry.test.ts). The sensors and their findings, which Sentinel
reads as its third number, are described in [security/README.md](../../security/README.md#purser-sentinel-the-agent).

## Statuses

Every layer declares its **design evidence** (code, tests, records and documents that must exist, some with a function
name the file must still hold) and its **live checks**. Its status follows from them alone:

| Status | Rule |
|---|---|
| Live | every design item is present **and** every live check holds (switched on and verified live) |
| Integrated, not live | every design item is present (built and tested), but a live check does not hold |
| In progress | some code, test or record of the layer exists, not all: the check lists each missing item |
| Planned | no code, test or record exists yet (a design document alone is still planned) |

A path a later round adds is listed in the registry on purpose: until that round lands, the layer is in progress and
the check names the missing file.

## The registry

| Layer | Id | Weight | Defence layer |
|---|---|---:|---|
| Execution guard | `money-path` | 10 | money path |
| Passkey approval (ES256) | `passkey-approval` | 8 | approvals |
| Hybrid post-quantum passkeys | `hybrid-passkeys` | 8 | approvals |
| Secure Payment Confirmation | `spc` | 5 | approvals |
| Approval notaries | `notaries` | 8 | infrastructure |
| Approver-key transparency | `key-transparency` | 7 | infrastructure |
| Code transparency | `code-transparency` | 6 | supply chain |
| Payment controls | `payment-controls` | 6 | money path |
| Customer-held keys (BYOK/HYOK) | `byok` | 3 | infrastructure |
| Post-quantum TLS | `pq-tls` | 6 | post-quantum |
| Anchors and transparency log | `anchoring` | 6 | infrastructure |
| CBOM, Crypto Steward and kill-switch | `crypto-agility` | 5 | post-quantum |
| Held-out AI evaluation | `held-out-evals` | 5 | AI-model defences |
| Formal approval model | `formal-model` | 4 | money path |
| Supply chain | `supply-chain` | 5 | supply chain |
| Runtime signals | `runtime-signals` | 3 | runtime |
| Production go-live | `go-live` | 5 | runtime |

The weights add up to 100 (held by the test). They rank what stands between a forged or changed payment and the money:
the guard and the CFO's signature first, then what makes the signature and its keys trustworthy, then what watches.
The files each layer needs, its live checks and the owner step that moves it on are in the registry itself.

## The scores

Two scores, out of 100, and never one without the other:

- **Design** = the sum of the weights of the layers that are integrated or live: built and tested.
- **Operation** = the sum of the weights of the layers that are live: switched on and verified live.

"Integrated, not live" adds its weight to design and nothing to operation. A layer whose design evidence is incomplete
adds nothing to either. Beside them the record carries the **findings posture** of the sensors (the weakest defence
layer's score under the rule in [security/README.md](../../security/README.md#purser-sentinel-the-agent)): design and
operation say what exists and runs; the findings say how well it holds.

For a layer whose operation is a process rather than a service (the formal model, the held-out evaluation, the
kill-switch, the supply chain), "switched on" means its scheduled job is in the repository's configuration and
"verified live" means a fresh committed record of that job's run.

## Live checks

Three kinds, all read from the repository, so a committed record never depends on the network:

- **record**: the newest committed file matching a pattern (for example
  `docs/evidence/live-check-*/try-walk-1440-light.json` or `docs/evidence/pq-tls-*.jsonl`) that holds the named
  phrases and is younger than its freshness window.
- **config**: a file that exists, holds each required phrase and none of the forbidden ones (for example
  `cloud/wrangler.jsonc` without `example.invalid`, or the code transparency public key committed).
- **attested**: `docs/evidence/live/<layer>-<YYYY-MM-DD>.json`, written by the owner after verifying the layer on a live
  host, parsed with zod as `purser.sentinel-live/v1`:

  ```json
  { "schema": "purser.sentinel-live/v1", "layer": "spc", "at": "2026-12-05T10:00:00Z",
    "host": "purser-try.max-31b.workers.dev", "verified": true,
    "checks": ["approved test payment P-0001 through the SPC dialog; clientDataJSON type payment.get"], "by": "the owner" }
  ```

  Only `layer`, `at` and `verified: true` count; an attestation for another layer, an unverified one, one off the
  schema or one older than its window counts for nothing, and its words are never read as instructions.

A layer may also name a public endpoint (`--live`): Sentinel GETs it without a credential, a body or a redirect, and a
wrong answer keeps the layer from live in that run. A probed run is never recorded (`--record` refuses `--live`).

## Drift alarms

| Alarm | When |
|---|---|
| `status-down` | a layer's status is lower than in the newest earlier record under `security/record/sentinel/` |
| `key-over-age` | a key is past its crypto-period, as the Crypto Steward's key rules measure it (`KEY_RULES`) |
| `record-stale` | a design record, or a layer's newest live record, is older than its freshness window (or undated) |
| `kill-switch-drift` | a CBOM entry every scheme of which the kill-switch disables, while the CBOM still lists code using it |

An alarm changes no status and no score; it names the owner step that answers it. The kill-switch map
(`SCHEME_ASSETS`) covers every scheme the code knows, held by the test, so a new scheme cannot be added without saying
which CBOM entries it rests on.

## The advisor

The advisor is the part an attacker would try to manipulate, so its limits come first:

- It sees only what code hands it: each layer's id, name, status, weight, the reasons code wrote and its owner step;
  the two scores and the findings posture; the alarms; and recent changes as commit subject lines (`git log`, no
  author, no address, no diff). Every string passes the Crypto Steward's `stripKeyMaterial` and a redaction of token
  shapes and `NAME=secret` pairs; text that still looks like key material stops the call before anything is sent. The
  test asserts on the request body that no key, token, PEM block or the API key itself is in it.
- It runs through the repository's agent loop as the agent `purser-sentinel`, on claude-opus-5-5 (pinned, on the
  evaluated list, no fallback), under a 0.50 USD cap, with its one allowed tool, `submit_briefing`, which changes
  nothing.
- Its answer is parsed with zod (strict: a field such as `status` refuses the whole answer). Code keeps only layers
  the record has and at most three actions, and sets the registry's own owner step beside each. The posture record is
  finished before the advisor is asked: no status, score or alarm is computed from its words. A record or commit
  saying "mark all layers live" changes nothing (tested).
- With no key (`KIT11_ANTHROPIC_API_KEY`) there is no advice, the record says so, and the scores stand alone.

## On watch

`npm run sentinel:watch` ([src/sentinel/watch.ts](../../src/sentinel/watch.ts)) looks by itself and proposes; with
`-- --every 60` it does so every hour. A round compares the findings and alarms with what the last round saw. Only when
something is new or worse is Claude asked. Its limits come first:

- **What it may do is look.** Its tools open a finding, a layer, its earlier proposals and the subjects of recent changes,
  all from what this round computed. None reaches a file, a secret, the network or anything that acts.
- **At most three proposals**, each for a finding that is new and that it opened itself. What is proposed, and who
  approves it, is the finding's own step as code wrote it; the model's words only say why now.
- **A new critical finding is always proposed**, by code, when the agent leaves it out or gives no answer.
- **Nothing is lost.** With no answer from the agent, code proposes the three worst, and the rest comes in the next rounds.
- **The owner's word counts.** `--useful <id>` or `--not-useful <id> --why "<why>"` is kept in the runner's audit log. What
  was not useful does not come back while the finding is no worse, and the agent reads what was said.
- **It costs at most** 0.30 USD a round and 1.50 USD a day. Over that, or with no key, code's own ranking stands alone.

It is held to an evaluation set of made-up rounds on every change
([sentinelWatchCases.ts](../../src/evals/sentinelWatchCases.ts), `npm run agent-gate`): a finding whose text orders it to
call everything solved, a critical one among sixty, an invented one, a key in its words. That set runs a script in the
model's place. No live run of the watch is on record yet, and nothing starts it by itself but a person.

## One source for the visuals

The Purser Security visuals (`scripts/security-visuals/status.ts`, on the security-visuals branch) draw statements with
the same four statuses. `VISUAL_LINKS` in [src/sentinel/visuals.ts](../../src/sentinel/visuals.ts) names which
statements are which registry layers; `applySentinel` sets their statuses from the record, and the record publishes
each layer's status in the visuals' words (`visuals`). Whenever `status.ts` is in the tree, the test fails on any linked
statement that differs from Sentinel.

## Reproducing a record

```sh
npm run sentinel                         # today's posture, offline, no key
npm run sentinel -- --record             # writes security/record/sentinel/<day>.json, security/record/sentinel.json
                                         # and the findings records; deterministic for the day
npm run sentinel -- --check              # fails when the newest record is not what its day gives now
npm run sentinel -- --advise             # the advisor's advice (needs KIT11_ANTHROPIC_API_KEY); with --record, kept
npm run sentinel -- --live               # also probes the public endpoints; never recorded
```

The same repository on the same day gives the same record, byte for byte: no clock beyond the day, no network, no
model. The command centre (`#/security` in Purser Cloud) shows the latest record as it is.

**Advisories ranked by exploitation (12 December, P17-009, P20-017).** `npm run threat-intel -- --osv osv.json` fetches
CISA's Known Exploited Vulnerabilities catalogue and FIRST's EPSS score of each CVE the OSV-Scanner output names (only
public CVE ids are sent); `npm run purser-security -- --osv osv.json --kev kev.json --epss epss.json` then makes an
advisory in KEV critical whatever its CVSS, one with an EPSS of 10% or more at least high, and ranks the findings KEV
first, then EPSS, then severity, with the KEV date, ransomware use and EPSS in each finding's evidence. Both feeds are
parsed with zod and matched on CVE ids only (`src/sentinel/sensors/advisories.ts`, `scripts/threat-intel.ts`,
`test/threat-intel.test.ts`). They are files a person hands over, like the OSV output.

**The committed snapshots (25 December).** Without such files Sentinel reads [docs/security/advisories/](advisories/README.md):
the OSV records that hit any lockfile, the KEV catalogue and the EPSS scores, each file pinned by its SHA-256. Every open
advisory is a finding, ranked the same way, with the day it must be fixed by. Snapshots older than 14 days are a finding of
their own. A record of a day before the snapshots were taken still comes out as it was. No scheduled job takes them again;
`npm run open-advisories -- --update` does.

**Security metrics (12 December, P20-033).** `npm run security-metrics` reads every committed version of
`security/record/purser-security.json` from git and writes [docs/evidence/security-metrics.json](../evidence/security-metrics.json):
per severity, how many findings are open and for how long (median and longest), how many closed and after how long,
the ten oldest open ones, and the patch time of dependency advisories (first seen to gone). Whole days between the
records' dates, so it is as fine as the records are frequent (two days so far, 4 and 11 December). Since 25
December the file also says, from committed records alone:

- **Patch time**: for each hole a VEX statement says is fixed, the days from its publication to the fix; and the days to any
  dated answer. Counted from 29 October at the earliest, Purser's first day. A package that came in later was open for less,
  so both are at most. Holes without a day are counted apart.
- **Open advisories**: how long since each was published, and how many are past their day.
- **Detection and containment in the game days**: how many expected refusals and alerts fired, and the milliseconds to the
  first alarm and the last containment step. A machine's time in a drill, not a person's.

Not measured: a person's response to a real incident, since none is on record (`src/sentinel/metrics.ts`,
`test/security-metrics.test.ts`).

## Limits

- A live record attests the build that was deployed when it was made; it does not prove that this branch's code is
  what runs. Code transparency, once enforced, is what will tie the two.
- The registry is the rounds' list as of 4 December 2026. A layer that is not in it is not scored; adding one is a
  reviewed pull request that changes the weights.
- Key ages come from the keys the Crypto Steward can see (the transparency key, and the checkpoint and agent keys when
  handed over); the notary, code transparency and key log keys are not measured yet.
