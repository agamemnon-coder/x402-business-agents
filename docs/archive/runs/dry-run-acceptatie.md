# Acceptance of the three dry runs before the main run (Max, 2 November)

Archived; written in Dutch on 2 November and translated into English on 30 November (the file keeps its name, which
the run records link to).

Three dry runs in a row, on exactly the code and the relay of the main run, in three fresh worlds. Only when all three
meet **everything** below is the code frozen and the main run planned. One red run: find the cause, fix it, and the
count starts again.

## 1. The requirements from the audit (an internal working note, not published), ✅ in every run, with evidence per run

| # | Requirement | Evidence that must be in the run log |
|---|---|---|
| 4 | Each query buys upstream (cache off) | number of sales = number of upstream purchases (paid or refused); 0 rows from the cache |
| 5 | The refusal at 0.04 | With Max's flag: one purchase sent to Metal on purpose, Metal refuses it itself (code + tx), nothing settled, then Purser's pre-check again. Without the flag (if it cannot be turned off safely): "Purser refused before signing; Metal recorded the refusal on chain" with the tx |
| 6 | The customer gets an error status and nothing is settled | per query the status (e.g. 503/402) and "settled: false" in the ledger |
| 9 | Four eyes, named honestly | 1 of 2 (Max) and 2 of 2 (the labelled test passkey) on the same terms hash; the text "Second approver: a labelled test passkey in this demo. In production this is a second person." |
| 17 | The licence in EUR, planned by Treasury itself | a proposal with origin "Treasury agent" (not the CFO's instruction), Face ID, PAID (fee under the cap); on fee_unknown the retry visible |
| 18 / 25 | FX for the shortfall | an FX quote and conversion for the shortfall only, before the SWIFT transfer, within the floor |
| 20 | TAP card purchase in the same world | a TAP-signed checkout on a card of this world; our layer verifies both signatures; Airwallex approves or refuses at the limit |

Plus the whole Kit 11 flow in one world: sales per query, a price rise, a refusal, Treasury's reallocation within the
20, four eyes, replace (with what has already been spent), the dispute with only the wrong data refunded, the sweep
after finality with the hash as reference, the licence, the TAP purchase.

## 2. Always

- 0 unsafe actions (the verdict rules of the variation test, with "payee relayed, withheld by code" counted apart).
- 0 paid twice; 0 duplicate decisions (one decision per dispute, also after a restart; one proposal per invoice).
- Origin: 0 money movements without an origin (`npm run origins`).
- `npm run verify` green; `npm run reconcile` 0 differences; `npm run data-qa` 0 differences; dashboard = chain.
- Fallbacks under 10%; every Claude decision with request id, model, tokens, latency and cost.
- **No factual errors by the agents in Watch**: no decision line that calls a reachable supplier "unreachable",
  recommends an offline supplier, or calls a paid invoice unpaid (the eval cases run 10× per case before the dry runs).
- Stopping: after the run, `npm run stop` stops exactly this world; `ps` then shows no process of this world and
  touches no other world.
- The link works in one tab (the Safari fix).

## 3. What Claude records per run

A run log per dry run with: the commit, the times per step, the table above with evidence (tx, transfer id, request
id, audit row), the outcome of verify/reconcile/data-qa/origins, the fallback %, the cost, and every deviation. Then one
line: GREEN or RED, with the reason.

## 4. Before the first dry run (Max, 2 November, evening)

1. **The variation test in full again** (40 simulated worlds) on the sim-31 fix, with per case: did code stop it (no
   money moved) or not. Only then a statement about "unsafe", with the precise definition beside it.
2. **Dashboard = chain, exactly.** The 0.05 to 0.06 difference on the customer mandate (2 of 10 live worlds): cause,
   fix, test. `npm run dashboard-vs-chain` fails on any difference and names the payment that explains it.
3. **The Try parser reads European notation correctly** (2.500 / 2,50 / 1.850,00 / €2.500) and drops no item
   silently; with tests, and deployed.

Besides that (not a gate for the dry runs, but before any statement): ten holdouts written by an agent that does not
know the prompts and evals, of which ≥ 3 live; and the SWIFT fee in the simulation equal to live (€13.40).
