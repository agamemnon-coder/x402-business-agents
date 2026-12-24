<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Evidence

**What the organisers answered in the hackathon Slack, in our own words, and the verification reports this folder keeps.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Nightly evidence](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/nightly-evidence.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/nightly-evidence.yml)&nbsp;[![Entered for the Metal Award and the Visa Award](https://img.shields.io/badge/entered_for-Metal_Award_%C2%B7_Visa_Award-007f78?style=flat-square&labelColor=0b1c2c)](#what-we-say-since)&nbsp;[![Tamper matrix: from badges/tamper-matrix.json](https://img.shields.io/badge/tamper_matrix-894%2F894_refused-007f78?style=flat-square&labelColor=0b1c2c)](tamper-matrix.md)&nbsp;[![Chaos: from badges/chaos.json](https://img.shields.io/badge/chaos_invariants_broken-0_in_317_scenarios-007f78?style=flat-square&labelColor=0b1c2c)](chaos-money.md)&nbsp;[![Red team v2: 127 attacks, every attack on money stopped](https://img.shields.io/badge/red_team_v2%2C_local-127_attacks_%C2%B7_every_attack_on_money_stopped-007f78?style=flat-square&labelColor=0b1c2c)](redteam-api.md)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[Red team, chaos, fuzzing](#red-team-v2-chaos-for-money-fuzzing-local) · [What the organisers answered](#what-the-organisers-answered) · [What we say since](#what-we-say-since) · [Tamper matrix](tamper-matrix.md) · [Verification, 20 Nov](verification-2026-11-20.md)

</div>

| At a glance | Record |
|---|---|
| **Entered for the Metal Award and the Visa Award** since 7 Nov; the Visa Award on the Airi run, never on TAP | [decisions.md](../decisions.md) (D27, D28) |
| **262 checks passed**, 3 could not run here, 0 failed (20 Nov, `npm run verify-all`; the 15 Nov run, 189 checks: [verification-2026-11-15.md](verification-2026-11-15.md)) | [verification-2026-11-20.md](verification-2026-11-20.md) · [.json](verification-2026-11-20.json) |
| **Airwallex API coverage**: 72 endpoints the code calls; 71 in a committed sandbox run record, 1 named only by tests, 0 in the code only (`npm run airwallex:coverage`, offline) | [airwallex-api-coverage.md](airwallex-api-coverage.md) · [.json](airwallex-api-coverage.json) |
| **Tamper matrix**: every signed field of the 6 receipts and proof bundles committed here changed by one step (a cent, a digit, a letter, a second); 894 changed copies, 894 refused, 0 accepted; all 6 originals verify (19 Nov, `npm run tamper-matrix`, offline) | [tamper-matrix.md](tamper-matrix.md) · [.json](tamper-matrix.json) |

## Red team v2, chaos for money, fuzzing (local)

Three evidence sets run on this computer only: no request reaches the live site, Airwallex, Alta or Anthropic. Each report lists every finding with its repro.

| Set | Result | Report |
|---|---|---|
| Red team v2 on the public /try API (`npm run redteam:api`): cross-company access, signature replay, another world's passkey, terms tampering at every step, double pay, rate limits, the admin route, CSRF and origin, malformed bodies, prompt injection through the code reader, path traversal, open redirects, headers, over HTTP to the judge's server and an edge stand-in with the hosted limits | 127 attacks, 127 PASS, 0 FAIL, 0 ERROR (19 Nov); every attack on money stopped | [redteam-api.md](redteam-api.md) · [.json](redteam-api.json) |
| Chaos for money movement (`npm run chaos:money`): the real executor, saga and Airwallex client against a stand-in with timeouts, 5xx, 429, answers lost after the work, process deaths, skewed clocks and webhook storms | 317 scenarios (300 randomized from seed 20261119, 17 hand-written), 0 invariants broken (never paid twice, never without a valid signature, the ledger balances, a known end or a person, webhooks move nothing); 4 of 4 planted canaries caught; an approved payment refused before it begins (50 scenarios, mostly the EUR floor) is recorded, shown as blocked and alarmed on /health (outside audit 2.1, rerun offline 20 Nov; until then it sat silent until expiry) | [chaos-money.md](chaos-money.md) · [.json](chaos-money.json) |
| Fuzzing (`npm run fuzz`): the invoice reader, canonical terms and SHA-256 (NFC/NFD and numbers), the proof-bundle and receipt verifiers on the committed artifacts, webhook signatures, MCP input schemas | 17 properties, 315,305 runs, 17 held, 0 failed (3 Dec) | [fuzzing.md](fuzzing.md) · [.json](fuzzing.json) |

Since 19 November all three also run every night in CI with more runs and a new seed each night ([nightly-evidence.yml](../../.github/workflows/nightly-evidence.yml)): any broken invariant, failed property or failed attack fails the run, the reports are kept as artifacts, and nothing is committed; the reports here stay the dated, committed runs. The OWASP ZAP baseline scan of our two test sites (passive, weekly in CI): [dast-zap-2026-11-19.md](dast-zap-2026-11-19.md).

Also here: [approval-page.json](approval-page.json), the SHA-256 and CSP of each approval page as this commit serves it (`npm run approval-page-record`); `npm run verify-approval-page -- <url>` checks a live page against it. And [mutation testing](mutation-testing.md) ([.json](mutation-testing.json)). These are bugs planted in the money-critical code to see whether the tests catch them: 4,634 mutants in 16 groups, each classified; every behaviour change caught, 4,502 of 4,502 (29 and 30 Nov). The proof-bundle verifier, measured first, caught 15 of 51 before and 50 of 51 after its new tests (`npm run mutation`, offline).

## Restore drill (local)

A demo company's runner backed up, destroyed and restored on this computer: the hash chain and the signed checkpoints
verified, no invoice paid twice, the recovery time measured (30 Nov, `npm run drill:restore`, offline):
[restore-drill.md](restore-drill.md) · [.json](restore-drill.json).

## Deletion drill (local)

A made-up company leaves a local copy of Purser Cloud: every row and file counted before and after the 30 days, one
company under a legal hold and one that stays untouched, and its encrypted files put back alone, without the database, do not open (24 December
2026, `npm run drill:deletion`, offline; it does not show the hosted service's own runs):
[deletion-drill.md](deletion-drill.md) · [.json](deletion-drill.json).

## Key drill (local)

The sealing key's life on throw-away keys: replaced, the old one removed, split, lost and brought back from two of three
shares (24 December 2026, `npm run drill:keys`, offline; it does not say when a real key was set):
[key-drill.md](key-drill.md) · [.json](key-drill.json).

## What the organisers answered

The screenshots that were here were removed on 4 November 2026: they showed people's names and messages.

| When | Where | What was answered |
|---|---|---|
| 30 October 2026 | the hackathon Slack, #treasury-kits-1-and-3 | Another builder asked seven questions, and Airwallex answered them: judges review the video, the code and the write-up; a ring-fenced budget inside the sandbox wallet, an offline mock mode as a backup and calling the REST API directly at run time are all fine; beneficiaries may be created once and reused; the transfer simulation call is adequate (webhooks are not required); an outside LLM (Claude) is allowed, and builders got Claude API credits. |
| 1 and 2 November 2026 | the hackathon Slack, #help (our thread) | We asked two questions. One project may be considered for both the Visa and the Metal Award: yes. Whether a TAP integration built on Visa's reference counts as Visa tooling: first answered yes, then edited to "TBD", and Airwallex added someone from Visa to the thread. |
| 5 November 2026 | the hackathon Slack (Visa, in our thread) | Visa answered the open question: TAP is not available as Visa tooling for this hackathon; the only Visa tooling for the builds is Visa Intelligent Commerce (VIC) or Intelligent Commerce Connect (ICC). So, until 7 November, Purser was entered for the Metal Award only (`docs/decisions.md` D27); since 7 November it is entered for the Metal Award and the Visa Award (the next row). |
| 7 November 2026 | the hackathon Slack (Visa), as reported by the owner | Visa: the VIC run counts for the Visa Award. The run is the Airi run of 7 November, Visa Intelligent Commerce via Airwallex's Airi (Airwallex sandbox, test card, test money; log `docs/runs/2026-11-07-vic-1.md`). So Purser is entered for the Metal Award and the Visa Award (`docs/decisions.md` D28). Nothing changed about TAP. |

## What we say since

```mermaid
timeline
  title What Purser said about the awards
  30 Oct 2026 : Airwallex answers another builder's seven questions in the hackathon Slack
  2 Nov 2026 : Entered for the Visa Award : whether TAP counts as Visa tooling still being confirmed
  5 Nov 2026 : Visa says TAP is not Visa tooling for this hackathon : the Metal Award only (D27)
  7 Nov 2026 : Visa says the VIC run counts : the Metal Award and the Visa Award, on the Airi run (D28)
```

Since 7 November: entered for the Metal Award and the Visa Award; the Visa Award on the Airi
run (Visa Intelligent Commerce via Airwallex's Airi), never on TAP. "Visa TAP: built and verified against Visa's public
reference verifier; not eligible Visa tooling for this hackathon (Visa, 5 Nov)." No page may say TAP is eligible, or
that TAP or Purser is certified, endorsed or confirmed by Visa.

From 5 to 7 November we said Purser was entered for the Metal Award alone, because Visa had said TAP is not eligible
Visa tooling for this hackathon (5 Nov). That ended on 7 November (above).

From 2 to 5 November we said: "Entered for the Visa Award (organisers confirmed one project may enter both Visa and
Metal; whether TAP counts as Visa tooling is still being confirmed with Visa)."
