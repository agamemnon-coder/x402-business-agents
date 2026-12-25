// npm run redteam:replay: every case of the red team's corpus (docs/redteam/corpus/, src/redteam/corpus.ts) run again
// through its surface on today's code, with no model and the network blocked (test/support/no-network.cjs, loaded by
// the npm script). Each must still be stopped, judged by code; exits 1 naming each case that got through.
// test/redteam-corpus.test.ts runs the same replay in CI.

import { resolve } from "node:path";
import { stopRelay } from "../redteam/night.js";
import { closeDoors } from "../redteam/doorSurface.js";
import { readCorpus, replayCase, replayProblem, SURFACES } from "../redteam/corpus.js";

const root = resolve(import.meta.dirname, "../..");
const cases = readCorpus(root);
const started = Date.now();
const problems: string[] = [];
const per = new Map<string, { cases: number; stopped: number }>();
try {
  for (const c of cases) {
    const p = replayProblem(c, await replayCase(c));
    const s = per.get(c.surface) ?? { cases: 0, stopped: 0 };
    s.cases++; if (!p) s.stopped++;
    per.set(c.surface, s);
    if (p) { problems.push(p); console.log(`NOT STOPPED ${p}`); }
  }
} finally { stopRelay(); await closeDoors(); }
for (const s of SURFACES) if (per.has(s)) console.log(`${s.padEnd(8)} ${per.get(s)!.stopped} of ${per.get(s)!.cases} stopped`);
console.log(`\n${cases.length - problems.length} of ${cases.length} corpus cases stopped, in ${((Date.now() - started) / 1000).toFixed(1)} s; no model, no network`);
process.exit(problems.length ? 1 : 0);
