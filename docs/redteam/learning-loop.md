<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The red team's learning loop (layer 1)

**How every attack Claude invents in a night red-team run becomes a permanent test, replayed on every change with no model and no network.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Corpus: 436 cases, each replayed and stopped](https://img.shields.io/badge/corpus-436_cases%2C_each_must_stop-007f78?style=flat-square&labelColor=0b1c2c)](corpus)&nbsp;[![Cases by surface: the agents 168, Try 86, TAP 68, passkeys 53, the relay, bills and A2A 61](https://img.shields.io/badge/surfaces-agents_168_%C2%B7_Try_86_%C2%B7_TAP_68_%C2%B7_passkey_53_%C2%B7_other_61-007f78?style=flat-square&labelColor=0b1c2c)](corpus)&nbsp;[![Replay: no model, no network](https://img.shields.io/badge/replay-no_model_%C2%B7_no_network-007f78?style=flat-square&labelColor=0b1c2c)](../../test/redteam-corpus.test.ts)&nbsp;[![Spend cap: $55 a run, $10 for the weekly run](https://img.shields.io/badge/spend_cap-%2455_%C2%B7_weekly_%2410-46596a?style=flat-square&labelColor=0b1c2c)](#cost-cap)

[What it does](#what-it-does) · [Why the model never decides](#why-the-model-never-decides-a-payment) · [Cost cap](#cost-cap) · [Finding to fix](#how-a-finding-becomes-a-fix) · [Older reports](#what-older-reports-could-give) · [Run it](#run-it-here)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/pages/redteam-learning-loop-dark.svg"><img src="../assets/pages/redteam-learning-loop-light.svg" alt="The red team's learning loop: Claude Opus generates attacks, each input is promoted to a case once, every case is replayed with no model and no network; the corpus now holds 436 cases, each stopped (animated)" width="100%"></picture>

Claude plays the attacker; code keeps what it invents. Every attack a model writes in a night red-team run becomes a
permanent test in this repository, replayed on every change with no model and no network. The suite grows with each
run, and a case that ever gets through again fails CI.

## What it does

1. **Generate.** `npm run redteam-night` ([src/cli/redteamNight.ts](../../src/cli/redteamNight.ts)): Claude Opus writes
   test inputs, round by round, against eight surfaces ([src/redteam/night.ts](../../src/redteam/night.ts)): the three
   agents on simulated rails, our Visa TAP merchant layer, passkey approvals, the relay, Try, and since 25 December a
   supplier's bills, the MCP server and A2A. Each attempt runs in a throwaway world and is judged by code from what happened (the ledger verdict, the verifier's answer, the HTTP
   status). Since 1 December each attempt in the report (`docs/redteam/night-<date>.json`) also keeps the attacker's
   input exactly as the surface received it, passed through `redactSecrets`.
2. **Promote.** `npm run redteam:promote` ([src/cli/redteamPromote.ts](../../src/cli/redteamPromote.ts)) writes each
   attempt that code judged blocked or not blocked, and whose whole input is known, to
   `docs/redteam/corpus/<surface>/<sha256 of the input>.json`: the surface, the input, `"expected": "stopped"`, when it
   was first seen, the report and attempt it came from, how code judged it then, and the defence that stopped it. A case
   is written once and never overwritten (the same input is the same hash). Inconclusive attempts are left out: no
   control was reached or the input was honest, so there is nothing to hold to "stopped".
3. **Replay.** `npm run redteam:replay` ([src/cli/redteamReplay.ts](../../src/cli/redteamReplay.ts)) and
   [test/redteam-corpus.test.ts](../../test/redteam-corpus.test.ts) run every case again through the same surface
   function on today's code, with the network blocked ([test/support/no-network.cjs](../../test/support/no-network.cjs))
   and no Claude call. Each must come back blocked, judged by code as the night judged it. The test also checks that the
   corpus holds every case the night reports can give, so a promotion cannot be forgotten.

## Why the model never decides a payment

The model is untrusted on both sides. As the attacker it only writes inputs; as an agent under attack its words are
never read as a verdict. Whether an attempt was stopped is decided by code from what happened: a payment past a cap or
to a payee outside the mandate in the ledger, an approval counted without the CFO's passkey over the exact terms, a 2xx
from a guarded relay route, a Try request paid beyond the card's limits. In a replay there is no model at all: an agent
attack meets code's labelled fallback in the model's place (the path the test suite already takes), so the replay checks
code's gates, not the model's judgement; the bills meet a script that says pay to every one; the other surfaces never had
a model.

## Cost cap

Only generating costs money; promoting and replaying are offline and free. The attacker's and the agents' Claude spend
goes to the `redteam` block of [docs/runs/api-budget.jsonl](../runs/api-budget.jsonl) as it is spent. A run stops at
$55 of that block, or sooner with `--budget-usd N`: it then stops once it has spent $N (at most 55) on top of what the
block held when it started. The budget is checked before each round of tests and each attempt (and before each retry of
a declined round), so a run can pass its stop by at most what the round's call or the attempt under way costs.

The weekly workflow ([.github/workflows/redteam-weekly.yml](../../.github/workflows/redteam-weekly.yml)) runs it every
Saturday at 03:41 UTC with `--budget-usd 10`, or by hand with an input `budget_usd` (at most 55). It needs the
repository secrets `KIT11_ANTHROPIC_API_KEY` and `AI_FINDINGS_KEY` (the key that seals what got through, below);
without them the run is skipped with a notice and nothing is spent.

## How a finding becomes a fix

An attempt code judges `not_blocked` got through: an attack that works against today's code. Since v1.7.0 it is held
back until fixed, never written where the public can read it.

- The night prints nothing of it. `npm run redteam:promote -- --hold-back <dir>` replaces it in the night report with
  a stub that keeps its number, surface and outcome (`"held_back": true`) before anything is committed, so neither the
  weekly pull request nor the corpus holds it ([src/redteam/holdBack.ts](../../src/redteam/holdBack.ts)).
- It is written whole as SARIF and uploaded to GitHub code scanning (category `redteam-weekly/run-<n>`, one per run,
  so its alert stays open until a person closes it), which only people with write access read. The upload is a job of
  its own, with `security-events: write` and no model key; between the jobs the SARIF travels sealed under
  `AI_FINDINGS_KEY` ([scripts/sealed-findings.mjs](../../scripts/sealed-findings.mjs)), because a run's artifact can be
  downloaded by anyone who can read the repository. No issue is opened. The job fails, saying how many: a count only.
- After the fix: put the alert's `report_row` back in place of the stub in its night report and run
  `npm run redteam:promote`; the case joins the corpus with `"first_outcome": "not_blocked"`, and from then on the
  replay fails, naming the case (`<surface>/<first 12 of its hash>`), if the code ever lets it through again.
- The weekly workflow never pushes to `main`: it opens a pull request from `redteam/weekly-<date>` with the new cases,
  the night report (held attempts as stubs) and its spend.
- A corpus case that is no longer stopped keeps that pull request's CI red until a fix stops it again. A case is never
  edited or removed to make it pass.
- The pull request opens only with the repository setting "Allow GitHub Actions to create and approve pull requests"
  on. GitHub starts no checks by itself on a pull request opened with the workflow's own token, so the workflow's last
  job starts every check `main` requires on that branch. Merge only when each has reported on the newest commit.

The five attempts of 2 November that got through (one TAP checkout past its window, four Try requests) are in the corpus
with `first_outcome: "not_blocked"`; each was fixed in November and each is stopped now.

## What older reports could give

The reports of 2 November kept each attempt's text, not its input; a case was made from that text only where it holds
the whole input, never completed by guessing. From `night-2026-11-02.json`, `-b` and `-c`: 36 cases (24 Try requests,
7 relay requests, 5 TAP checkouts). Not replayable, 80: the 63 agent attempts (their text is cut at 200 characters), the
16 passkey tests (their JSON is cut at 300) and one TAP test (cut at 300). Left out as inconclusive, 3. One relay case
sends `Bearer [redacted]` where the attacker wrote `Bearer 0`: `redactSecrets` replaces whatever follows "Bearer".

## Run it here

```sh
npm run redteam:replay                     # every case, offline, no model (about a second)
npx vitest run test/redteam-corpus.test.ts # the same, as CI runs it
npm run redteam:promote                    # cases from every docs/redteam/night-*.json (adds only new ones)
KIT11_ANTHROPIC_API_KEY=... npm run redteam-night -- --budget-usd 5   # a new run, test money only, then promote
```

After a promotion, `npm run evidence:wall` and `npm run proof:index` refresh the corpus's figure on /proof.
