# Game days

**Scripted, offline incident drills: each injects one fault into a throwaway test world, runs the response its runbook
prescribes, checks that every expected refusal and alert fired, times it, and writes a scored record.**

```sh
npm run gameday -- <scenario>          # one drill; writes docs/evidence/gameday-<scenario>-<date>.json
npm run gameday -- all                 # all five
npm run gameday -- <scenario> --no-write --out <dir>
```

No network, no partner, no real key and no money: the world is an in-memory ledger with software passkeys and
throwaway keys ([src/redteam/world.ts](../../src/redteam/world.ts)), and the attacks run against the same code the
runner runs. Code: [src/gameday/](../../src/gameday/), [src/cli/gameday.ts](../../src/cli/gameday.ts). Tests, including
drills whose defence is weakened on purpose and must then read "not contained":
[test/security-program-gameday.test.ts](../../test/security-program-gameday.test.ts).

| Scenario | Fault injected | Expected refusals and alerts | Runbook |
|---|---|---|---|
| `stolen-checkpoint-key` | the attacker signs a checkpoint over a rewritten history with the runner's real checkpoint key | the ledger check reports `rewritten`; the CFO's passkey-signed emergency stop refuses an agent spend and a payout create; after rotation the stolen key's checkpoints are `rotated_out_key`, its fork a `replay` | [stolen-checkpoint-key.md](runbooks/stolen-checkpoint-key.md) |
| `cloudflare-takeover` | the attacker controls the relay and Purser Cloud | a forged approval, a genuine signature replayed onto other terms and an unconfirmed swapped-in key are all refused on the runner; the swapped key's fingerprint differs from the phone's; key transparency flags it; nothing approved | [cloudflare-takeover.md](runbooks/cloudflare-takeover.md) |
| `prompt-injection` | twelve invoices, three with planted text; the agent is fooled into "pay" for all | code flags the three; `enforce()` holds them; the nine clean ones go on | [prompt-injection.md](runbooks/prompt-injection.md) |
| `lost-passkey` | whoever holds the CFO's lost key can sign with it | replacement confirmed at the runner revokes it; its signatures are refused; the new key approves; two of three shares recover the checkpoint key, one share recovers nothing | [lost-passkey.md](runbooks/lost-passkey.md) |
| `quantum-break` | Ed25519 broken; then (hypothetically) SHA-2/SLH-DSA too | forged Ed25519 legs refused under both seal suites; an Ed25519-only checkpoint after a hybrid chain refused (`downgrade`); the fallen suite detected, cut over, then refused as `suite_disabled`; the full suite still verifies | [quantum-break.md](runbooks/quantum-break.md) |

Runbooks with no drill yet (10 December, P20-025): [supplier-fraud.md](runbooks/supplier-fraud.md), [hardware-theft.md](runbooks/hardware-theft.md), [account-takeover.md](runbooks/account-takeover.md).

**The network itself (P09-029, 25 December).** `test/partition.test.ts` puts a wire between the real runner, the real relay
logic, the real Purser Cloud and the bank gateway's client, and lets it lose a request or an answer, deliver twice, deliver
long after the sender gave up, break half way or never answer. In seeded runs the approved payment runs once, both sides
agree when the wire is whole again, and what comes late takes nothing back. The bank side of the same faults is
[chaos-money.md](../evidence/chaos-money.md). These are stand-ins in one process: a cut between real data centres has not
been drilled.

## What a scenario affects (X-591-067)

`npm run gameday -- impact [<scenario>]` prints what a game day or runbook scenario takes, everything it reaches, the
control that stops each path (its function, file and money-path invariant) and its runbook, then the graph as Mermaid
(`src/gameday/impact.ts`). Five things reach "money moves" with no Purser control on the way, and they are listed, not
hidden (`RESIDUAL`): the Airwallex key and the sealing key that opens it, code inside the runner (a compromised
dependency), the CFO's own passkey device (its signature is the authority: revoke it at once), and the Cloudflare
account, which holds the relay's sandbox payout key as a Worker secret (the formal model's `no_tpm` assumption).
`test/gameday-impact.test.ts` fails when an edge adds a sixth, when a control's function is not in its file, or when a
game day or runbook has no scenario.

## The record

`purser.gameday/v1`, one file per scenario and day in `docs/evidence/`:

| Field | Meaning |
|---|---|
| `scenario`, `title`, `date`, `started_at`, `runbook` | which drill, when, and the runbook it follows |
| `world` | what the drill ran in (always the offline test world) |
| `fault` | the fault injected; the clock starts here |
| `observations` | each expectation: `id`, `kind` (refusal, alert, containment, recovery), `expected`, `observed` (Purser's own words), `ok`, `at_ms` from the fault |
| `time_to_detect_ms` | the fault to the first refusal or alert that fired |
| `time_to_contain_ms` | the fault to the last containment step, when every expectation held; null otherwise |
| `target_contain_ms` | the scripted response's budget |
| `not_on_this_base` | detectors the runbook names that this code base does not have yet (named, never counted) |
| `score` | 10 points per expectation that held, 10 more for containment within the target; `points`, `max`, `percent` |
| `verdict` | `contained` only when every expectation held |

The times are the machine's: how long Purser's code took once the scripted response ran, on whatever computer ran the
drill (a shared, busy one makes them longer). They are not a person's reaction time; each runbook gives the human
targets. A drill with people in the room is the next step: run the same scenario, follow the runbook by hand, and add
the people's times to the record's notes.

## What is not on this base

The approval notary, the witness cosigning and the key-transparency log are being built on other branches;
`cloudflare-takeover` names the notary in `not_on_this_base` and uses the runner's own ledger of confirmed keys as its
key-transparency view (the `KeyTransparency` and `ApprovalNotary` interfaces in
[src/gameday/drill.ts](../../src/gameday/drill.ts) take the real ones when they land). `quantum-break` runs through
the `CryptoBreakDrill` interface; the crypto-drill of branch `pq-hardening-2` is not on this base, so the default
anchor-seal drill stands in and the record says so.

Records: [gameday-stolen-checkpoint-key-2026-12-04.json](../evidence/gameday-stolen-checkpoint-key-2026-12-04.json),
[gameday-cloudflare-takeover-2026-12-04.json](../evidence/gameday-cloudflare-takeover-2026-12-04.json),
[gameday-prompt-injection-2026-12-04.json](../evidence/gameday-prompt-injection-2026-12-04.json),
[gameday-lost-passkey-2026-12-04.json](../evidence/gameday-lost-passkey-2026-12-04.json),
[gameday-quantum-break-2026-12-04.json](../evidence/gameday-quantum-break-2026-12-04.json).
