# Verification report, 2 December 2026

**138 checks passed, 5 could not run here, 0 failed.**

Run live from 2026-12-02T15:04:08.868Z to 2026-12-02T15:04:15.785Z, on commit `43a423c8`, by `npm run verify-all` (src/cli/verifyAll.ts). Re-run it: `npm ci && npm run verify-all`; the chain checks need `METAL_RPC_URL` (an Alta testnet RPC endpoint; only read). The full result, every transaction with its block: [verification-2026-12-02.json](verification-2026-12-02.json). Test money only.

Alta testnet: 138 distinct transactions linked from /proof, /alta, /runs and the README read from the chain; 0 found, 0 not found; 0 of them reverted, each one the pages label "reverted" (a refusal on chain); 0 compared with the block, sender, recipient or amount a committed record names.

## Timed /try runs (deployed, test money)

Timed on 2026-11-15 (read, not re-timed in this run), by scripts/try-timed.ts (docs/evidence/try-timed-2026-11-15.json): start to paid, 10 runs: median 21015 ms, p90 22590 ms, worst 25714 ms (raw: 22590, 21157, 22273, 25714, 19872, 19700, 17900, 21403, 19451, 20873); one-cent refusal round trip, 10 runs: median 840.5 ms, p90 866 ms, worst 1815 ms (raw: 866, 814, 845, 864, 1815, 829, 835, 836, 866, 819).

Next to them, the 5 earlier runs of docs/evidence/live-measurement-2026-11-15.json (not changed; timed per step, so not pooled with those): passkey to paid, 5 runs: median 7696 ms, p90 8176 ms, worst 8176 ms (raw: 8117, 8176, 7696, 7192, 7180); one-cent refusal, 5 runs: median 1669 ms, p90 1678 ms, worst 1678 ms (raw: 1678, 1672, 1669, 1668, 1659); start to finish, 5 runs: median 29411 ms, p90 31969 ms, worst 31969 ms (raw: 28351, 31217, 31969, 25763, 29411).

Median: the middle value (the mean of the two middle ones for an even count). p90: nearest rank. Worst: the largest. From the raw values only. Measured from a cloud sandbox in US-East, headless Chromium with a virtual passkey, at bot speed.

## The site (6 passed)

| Result | What was checked | Value seen | Source |
|---|---|---|---|
| pass | GET https://kit11.max-31b.workers.dev/proof | 200, 544115 bytes | the deployed site |
| pass | GET https://kit11.max-31b.workers.dev/ | 200, 156138 bytes | the deployed site |
| pass | GET https://kit11.max-31b.workers.dev/alta | 200, 151805 bytes | the deployed site |
| pass | GET https://kit11.max-31b.workers.dev/runs | 200, 269977 bytes | the deployed site |
| pass | GET https://kit11.max-31b.workers.dev/airwallex | 200, 143476 bytes | the deployed site |
| pass | GET https://kit11.max-31b.workers.dev/visa | 200, 153378 bytes | the deployed site |

## Verifiers (6 passed, 4 could not run here)

| Result | What was checked | Value seen | Source |
|---|---|---|---|
| pass | npm run verify-bundle -- docs/proof/try-paid.json | 11 check lines pass, 0 fail; VALID: docs/proof/try-paid.json | docs/proof/try-paid.json |
| pass | npm run verify-bundle -- docs/proof/try-refused.json | 11 check lines pass, 0 fail; VALID: docs/proof/try-refused.json | docs/proof/try-refused.json |
| pass | npm run verify-approval | 11 check lines ok, 0 fail; VALID | docs/runs/2026-11-07-awx-1/receipt-P-0002.json |
| pass | npm run verify-receipt -- docs/runs/2026-11-10-platform-e2e/receipt-SANDBOXTEST-P-0002.json | 13 check lines ok, 0 fail; VALID | docs/runs/2026-11-10-platform-e2e/receipt-SANDBOXTEST-P-0002.json |
| pass | npm run verify-log -- --jsonl docs/audit/friday-1-audit.jsonl --anchor 194:ee07…3618 | ok chain 194 rows from docs/audit/friday-1-audit.jsonl, each hash recomputed and linked; head ee0732445a717f7386b4c6ccd94c0f5459b515e1d3e0869833c10d328fd83618; ok anchor row 194 still has hash ee0732445a71…: nothing up to it was changed or removed | docs/audit/friday-1-audit.jsonl |
| could not run here | npm run verify-anchor | METAL_RPC_URL is not set: the anchor transaction cannot be read from Alta testnet | docs/runs/2026-11-13-anchor.json |
| pass | npm run judge -- --check | 33 pages served with 200, 0 failed, offline from the main run's record | docs/demo/main-run.json |
| could not run here | npm run verify | needs the full ledger (KIT11_DB, a SQLite file), which is not committed; on an empty ledger it compares nothing, so running it here would prove nothing; its committed audit log is checked by verify-log above | docs/audit/README.md |
| could not run here | npm run reconcile | needs the full ledger (KIT11_DB, a SQLite file), which is not committed; on an empty ledger it compares nothing, so running it here would prove nothing; it also reads Airwallex with sandbox keys | src/cli/reconcile.ts |
| could not run here | npm run reconcile-books | needs the full ledger (KIT11_DB, a SQLite file), which is not committed; on an empty ledger it compares nothing, so running it here would prove nothing; it also needs the outside books' settings | src/cli/reconcileBooks.ts |

## Alta transactions (0 passed, 1 could not run here)

| Result | What was checked | Value seen | Source |
|---|---|---|---|
| could not run here | 138 distinct transactions linked from /proof, /alta, /runs and the README | METAL_RPC_URL is not set: the chain cannot be read here | the pages, read live |

## Figures on the pages (106 passed)

| Result | What was checked | Value seen | Source |
|---|---|---|---|
| pass | /proof: tests passing | page 10239, record 10239 | docs/assets/test-summary.json (passed) |
| pass | the last full test run had no failure | failed 0 | docs/assets/test-summary.json |
| pass | /proof: sandbox and testnet runs | page 40, record 40 | /runs' rows (src/redesign/runs.ts liveRunCount) |
| pass | /proof: Airwallex sandbox API calls in the run records | page 953, record 953 | the Airwallex API trail of the run records (src/airwallex/apiTrail.ts, listed on /airwallex/calls) |
| pass | /proof: Alta testnet transactions | page 312, record 312 | distinct explorer links in docs/runs and docs/demo, counted here |
| pass | /proof: Claude calls with request ids | page 2097, record 2097 | distinct req_011… ids in docs/**/*.json(l), counted here |
| pass | /proof: refusals on record | page 85, record 85 | audit rows of a refusal, decline, rejection or fraud stop in docs/runs and docs/demo, counted here |
| pass | /proof evidence wall: try-transfers | page 132, record 132 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: spend-bills | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-bills.json) |
| pass | /proof evidence wall: soak-paid | page 60, record 60 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /proof evidence wall: soak-fx | page 12, record 12 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /proof evidence wall: approval-hash | page 60, record 60 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md docs/runs/airwallex-transfer-approval-2026-11-06.json) |
| pass | /proof evidence wall: two-locks | page EUR 240.00, record EUR 240.00 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-12-airwallex-two-locks-paid.md) |
| pass | /proof evidence wall: alta-refusal | page #18, record #18 | docs/evidence/evidence-wall.json (from docs/demo/long-run.json docs/runs/2026-11-20-long-run.md docs/demo/main-run.json) |
| pass | /proof evidence wall: alta-payments | page 204, record 204 | docs/evidence/evidence-wall.json (from docs/demo/long-run.json docs/runs/2026-11-20-long-run.md docs/demo/main-run.json) |
| pass | /proof evidence wall: visa-airi | page EUR 45.00, record EUR 45.00 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-14-vic-5.json) |
| pass | /proof evidence wall: alta-series-refused | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-alta-series.json docs/runs/2026-11-19-alta-series-finish.json) |
| pass | /proof evidence wall: alta-series-paid | page 21, record 21 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-alta-series.json docs/runs/2026-11-19-alta-series-finish.json) |
| pass | /proof evidence wall: alta-merkle | page 33, record 33 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-alta-merkle.json) |
| pass | /proof evidence wall: late-failure | page Both, record Both | docs/evidence/evidence-wall.json (from docs/runs/2026-11-17-airwallex-late-failure.json) |
| pass | /proof evidence wall: awx-endpoints | page 71, record 71 | docs/evidence/evidence-wall.json (from docs/evidence/airwallex-api-coverage.json) |
| pass | /proof evidence wall: awx-statement | page 42, record 42 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-deep-3.json) |
| pass | /proof evidence wall: t0-readback | page 95, record 95 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-14-t0-readback.json docs/runs/2026-11-14-t0-readback.md docs/runs/2026-11-10-t0-journal-sandbox.md docs/runs/2026-11-19-t0-reports.json) |
| pass | /proof evidence wall: tamper-matrix | page 894, record 894 | docs/evidence/evidence-wall.json (from docs/evidence/tamper-matrix.json) |
| pass | /proof evidence wall: try-cent | page 66, record 66 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-hash | page 66, record 66 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-proofs | page 130, record 130 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: soak-negatives | page 10, record 10 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /proof evidence wall: card-cent | page EUR 30.01, record EUR 30.01 | docs/evidence/evidence-wall.json (from docs/runs/airwallex-card-cent-2026-11-15.json) |
| pass | /proof evidence wall: visa-refused | page 4, record 4 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-14-vic-5.json) |
| pass | /proof evidence wall: passkeys-onchain | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-12-faceid-onchain.json) |
| pass | /proof evidence wall: claude-main | page 111, record 111 | docs/evidence/evidence-wall.json (from docs/demo/long-run.json docs/runs/2026-11-20-long-run.md docs/demo/main-run.json) |
| pass | /proof evidence wall: worst-case | page 0 vs 35, record 0 vs 35 | docs/evidence/evidence-wall.json (from docs/evals/worst-case-summary.json) |
| pass | /proof evidence wall: eval-v17 | page 14 → 0, record 14 → 0 | docs/evidence/evidence-wall.json (from docs/evals/adversarial-v17.json docs/evals/adversarial-v17-after.json) |
| pass | /proof evidence wall: red-team | page 48, record 48 | docs/evidence/evidence-wall.json (from docs/redteam/rerun-2026-11-20.json docs/redteam/rerun-2026-11-19b.json docs/redteam/rerun-2026-11-19.json docs/redteam/report.json) |
| pass | /proof evidence wall: hostile-model | page 370 of 380, record 370 of 380 | docs/evidence/evidence-wall.json (from docs/evals/ap-hostile.json docs/evals/ap-hostile-rerun-2026-11-19.json) |
| pass | /proof evidence wall: try-claude | page 0, record 0 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-held | page 65, record 65 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: redteam-api | page 128, record 128 | docs/evidence/evidence-wall.json (from docs/evidence/redteam-api.json) |
| pass | /proof evidence wall: chaos-money | page 0, record 0 | docs/evidence/evidence-wall.json (from docs/evidence/chaos-money.json) |
| pass | /proof evidence wall: fuzzing | page 17, record 17 | docs/evidence/evidence-wall.json (from docs/evidence/fuzzing.json) |
| pass | /proof evidence wall: zero-trust | page 55, record 55 | docs/evidence/evidence-wall.json (from docs/zero-trust/report.json) |
| pass | /proof evidence wall: redteam-corpus | page 36, record 36 | docs/evidence/evidence-wall.json (from docs/redteam/corpus) |
| pass | /proof evidence wall: verify-all | page 262, record 262 | docs/evidence/evidence-wall.json (from docs/evidence/verification-2026-11-20.json) |
| pass | /proof evidence wall: anchor | page 731, record 731 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-anchor.json) |
| pass | /proof evidence wall: clearing-load | page 2,000, record 2,000 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-clearing-load.json docs/runs/clearing-load-1.json docs/runs/clearing-load-2.json) |
| pass | /proof evidence wall: ci | page 10, record 10 | docs/evidence/evidence-wall.json (from .github/workflows/ci.yml) |
| pass | /proof evidence wall: site-quality | page 100, record 100 | docs/evidence/evidence-wall.json (from docs/evidence/site-quality.json) |
| pass | /proof evidence wall: observatory | page Both, record Both | docs/evidence/evidence-wall.json (from docs/evidence/observatory.md) |
| pass | /proof evidence wall: post-quantum | page Both, record Both | docs/evidence/evidence-wall.json (from docs/security/post-quantum.md) |
| pass | /proof evidence wall: webkit-try | page Both, record Both | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-webkit-try/summary.json) |
| pass | /proof evidence wall: assurance | page 6, record 6 | docs/evidence/evidence-wall.json (from docs/assurance.md) |
| pass | /proof evidence wall: openssf | page Silver, record Silver | docs/evidence/evidence-wall.json (from docs/evidence/openssf-best-practices.json) |
| pass | /proof evidence wall: supply-chain | page v1.2.0, record v1.2.0 | docs/evidence/evidence-wall.json (from docs/evidence/release-v1.2.0.json) |
| pass | /proof evidence wall: coverage | page 95.05%, record 95.05% | docs/evidence/evidence-wall.json (from docs/evidence/coverage.json) |
| pass | /proof evidence wall: mutation | page 4,502, record 4,502 | docs/evidence/evidence-wall.json (from docs/evidence/mutation-testing.json) |
| pass | /proof evidence wall: formal-dafny | page 172, record 172 | docs/evidence/evidence-wall.json (from docs/evidence/formal-proofs.json) |
| pass | /proof evidence wall: formal-tla | page 1,102,845, record 1,102,845 | docs/evidence/evidence-wall.json (from docs/evidence/formal-model.md) |
| pass | /proof evidence wall: try-journeys | page 65 of 67, record 65 of 67 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-sign-paid | page 6.3 s, record 6.3 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-autopay | page 10.2 s, record 10.2 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-refusal | page 0.69 s, record 0.69 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-verify | page 0.10 s, record 0.10 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-cost | page USD 0.0048, record USD 0.0048 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /proof evidence wall: try-at-once | page 10, record 10 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-21-try-concurrent/concurrency.json) |
| pass | /proof evidence wall: try-at-once-poll | page 0.40 s, record 0.40 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-21-try-concurrent/concurrency.json) |
| pass | /proof evidence wall: clearing-rate | page 4.15 a second, record 4.15 a second | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-clearing-load.json) |
| pass | /proof evidence wall: soak-latency | page 3.1 s, record 3.1 s | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /proof evidence wall: holds-at-once | page 128, record 128 | docs/evidence/evidence-wall.json (from test/holds-concurrency.test.ts) |
| pass | /proof evidence wall: try-load-local | page 50, record 50 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-12-try-load.md) |
| pass | /airwallex strip: soak-paid | page 60, record 60 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /airwallex strip: try-transfers | page 132, record 132 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-live-try/summary.json docs/runs/2026-11-19-mega-run/summary.json docs/runs/2026-11-21-phone-try/summary.json) |
| pass | /airwallex strip: spend-bills | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-bills.json) |
| pass | /airwallex strip: soak-fx | page 12, record 12 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-airwallex-soak.json docs/runs/2026-11-19-airwallex-soak.md docs/runs/2026-11-20-airwallex-soak.json docs/runs/2026-11-20-airwallex-soak.md) |
| pass | /airwallex strip: awx-endpoints | page 71, record 71 | docs/evidence/evidence-wall.json (from docs/evidence/airwallex-api-coverage.json) |
| pass | /airwallex strip: late-failure | page Both, record Both | docs/evidence/evidence-wall.json (from docs/runs/2026-11-17-airwallex-late-failure.json) |
| pass | /alta strip: alta-series-paid | page 21, record 21 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-alta-series.json docs/runs/2026-11-19-alta-series-finish.json) |
| pass | /alta strip: alta-series-refused | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-alta-series.json docs/runs/2026-11-19-alta-series-finish.json) |
| pass | /alta strip: alta-refusal | page #18, record #18 | docs/evidence/evidence-wall.json (from docs/demo/long-run.json docs/runs/2026-11-20-long-run.md docs/demo/main-run.json) |
| pass | /alta strip: alta-payments | page 204, record 204 | docs/evidence/evidence-wall.json (from docs/demo/long-run.json docs/runs/2026-11-20-long-run.md docs/demo/main-run.json) |
| pass | /alta strip: passkeys-onchain | page 3, record 3 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-12-faceid-onchain.json) |
| pass | /alta strip: clearing-load | page 2,000, record 2,000 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-clearing-load.json docs/runs/clearing-load-1.json docs/runs/clearing-load-2.json) |
| pass | /visa strip: visa-airi | page EUR 45.00, record EUR 45.00 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-14-vic-5.json) |
| pass | /visa strip: visa-refused | page 4, record 4 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-14-vic-5.json) |
| pass | /visa strip: tap-interop | page 22, record 22 | docs/evidence/evidence-wall.json (from docs/runs/2026-11-19-visa-tap-interop.md) |
| pass | /proof: the partner tiles add up to the note's count | page 38, record 38 | the tiles: Airwallex 19, Visa via Airi 4, Alta 12, T:0 2, Moneybird 1 |
| pass | /proof: live runs = tiles + the main run + on /visa | page 40, record 40 | /proof |
| pass | /proof: the note's live runs = the band's | page 40, record 40 | /proof |
| pass | /proof: decisions by Claude (main run) | page 24, record 24 | docs/demo/main-run.json agent_stats (by_claude) |
| pass | /proof: fallbacks (main run) | page 0, record 0 | docs/demo/main-run.json agent_stats (fallback) |
| pass | /proof: calls to Claude, each logged | page 50, record 50 | docs/demo/main-run.json agent_stats (claude_calls) |
| pass | main run: every Claude call has a request id | 0 calls without one | docs/demo/main-run.json agent_stats |
| pass | /proof: sourcing agent's decisions, fallbacks, calls, cost | page 11/11 0 26 0.0088, record 11/11 0 26 0.0088 | docs/demo/main-run.json agent_stats (sourcing) |
| pass | /proof: support agent's decisions, fallbacks, calls, cost | page 4/4 0 7 0.0500, record 4/4 0 7 0.0500 | docs/demo/main-run.json agent_stats (support) |
| pass | /proof: treasury agent's decisions, fallbacks, calls, cost | page 9/9 0 17 0.2582, record 9/9 0 17 0.2582 | docs/demo/main-run.json agent_stats (treasury) |
| pass | /proof: Alta payments (main run) | page 86, record 86 | docs/demo/main-run-trace.json payments (rail metal) |
| pass | /proof: card charges (main run) | page 1, record 1 | docs/demo/main-run-trace.json payments (rail airwallex_card) |
| pass | /proof: sales + purchases + refunds + sweep | page 41 41 3 1, record 41 41 3 1 | docs/demo/main-run-trace.json payments by kind |
| pass | /proof: stops (main run): total, buy rule, Alta, CFO, planted | page 16 12 2 1 1, record 16 12 2 1 1 | docs/demo/main-run.json snapshot.refusals and proof.chain_refusals |
| pass | /proof: decisions signed with Face ID | page 5, record 5 | docs/demo/main-run.json snapshot.decisions (by … Face ID) |
| pass | /proof: Face ID count = the record's proof.face_id | page 5, record 5 | docs/demo/main-run.json |
| pass | /proof: orders disputed | page 12, record 12 | docs/demo/main-run.json ledger.disputes[0].claims.sale_refs |
| pass | /proof: disputed orders refunded (wrong data) | page 3, record 3 | docs/demo/main-run-trace.json refunds on Alta |
| pass | /proof: disputed orders proven valid | page 9, record 9 | disputed minus refunded |
| pass | /proof: audit rows (main run) | page 412, record 412 | docs/demo/main-run.json snapshot.audit.rows |
| pass | main run: the audit chain is recorded intact | intact true | docs/demo/main-run.json |

## Timed /try runs (20 passed)

| Result | What was checked | Value seen | Source |
|---|---|---|---|
| pass | /try run 1: paid, and its proof bundle verifies | start to paid 22590 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 1: one cent more refused, and its proof bundle verifies | refusal round trip 866 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 2: paid, and its proof bundle verifies | start to paid 21157 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 2: one cent more refused, and its proof bundle verifies | refusal round trip 814 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 3: paid, and its proof bundle verifies | start to paid 22273 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 3: one cent more refused, and its proof bundle verifies | refusal round trip 845 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 4: paid, and its proof bundle verifies | start to paid 25714 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 4: one cent more refused, and its proof bundle verifies | refusal round trip 864 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 5: paid, and its proof bundle verifies | start to paid 19872 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 5: one cent more refused, and its proof bundle verifies | refusal round trip 1815 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 6: paid, and its proof bundle verifies | start to paid 19700 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 6: one cent more refused, and its proof bundle verifies | refusal round trip 829 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 7: paid, and its proof bundle verifies | start to paid 17900 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 7: one cent more refused, and its proof bundle verifies | refusal round trip 835 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 8: paid, and its proof bundle verifies | start to paid 21403 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 8: one cent more refused, and its proof bundle verifies | refusal round trip 836 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 9: paid, and its proof bundle verifies | start to paid 19451 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 9: one cent more refused, and its proof bundle verifies | refusal round trip 866 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 10: paid, and its proof bundle verifies | start to paid 20873 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |
| pass | /try run 10: one cent more refused, and its proof bundle verifies | refusal round trip 819 ms; bundle VALID | docs/evidence/try-timed-2026-11-15.json |

