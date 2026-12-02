// npm run replay-decision <run_id>: an agent's decision rebuilt from its agent.run row and the code (src/evals/replay.ts),
// printed: whether each hash matches, then the exact first request as JSON. Offline: no model call, no network. The
// ledger is KIT11_DB (default: the runner's own). Exit 0: rebuilt exactly; 1: rebuilt, but a hash differs; 2: not found.

import { openDb } from "../db/open.js";
import { replayDecision } from "../evals/replay.js";

const runId = process.argv[2];
if (!runId) { console.error("usage: npm run replay-decision <run_id>"); process.exit(2); }
const out = await replayDecision(openDb(), runId);
for (const l of out.lines) console.log(l);
if (out.request) console.log(JSON.stringify(out.request, null, 2));
process.exit(out.request ? (out.ok ? 0 : 1) : 2);
