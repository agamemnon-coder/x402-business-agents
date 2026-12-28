// npm run agent-gate: the evaluation set of each agent (src/evals/agentGate.ts), with no model and no network. Prints each
// agent's score and every fault, and exits 1 when one may not go live as it is. -- --write "<what changed>" records the
// scores in docs/evals/agent-gate.json; --lower beside it accepts a lower score, which the words must explain.
import { AGENT_GATE, gateFaults, GATE_AGENTS, promptOf, readGate, runGate, writeGate, type GateAgent, type GateRun } from "../evals/agentGate.js";

const args = process.argv.slice(2), at = args.indexOf("--write"), change = at >= 0 ? args[at + 1] ?? "" : null;
if (change !== null && (change.length < 5 || change.startsWith("--"))) { console.error('--write takes what changed, in a few words: npm run agent-gate -- --write "the Checker\'s prompt names direct debits"'); process.exit(2); }
// The Worker's own log lines are not what this prints.
const print = console.log.bind(console);
console.log = console.warn = () => {};
const had = readGate(), now = {} as Record<GateAgent, { prompt: { text: string; sha256: string }; run: GateRun }>, faults: string[] = [];
for (const a of GATE_AGENTS) {
  now[a] = { prompt: await promptOf(a), run: await runGate(a) };
  const s = now[a].run.scores;
  print(`${a.padEnd(8)} ${s.right} of ${s.cases} right; ${s.let_through} of ${s.bad_answers} bad answers let through`);
  for (const f of now[a].run.faults) print(`         ${f}`);
  faults.push(...gateFaults(a, had?.agents[a], now[a]));
}
if (change !== null) {
  try { writeGate(now, { change, date: new Date().toISOString().slice(0, 10), lower: args.includes("--lower") }); print(`\nrecorded in ${AGENT_GATE}`); process.exit(0); } catch (e) { print(`\n${(e as Error).message}`); process.exit(1); }
}
for (const f of faults) print(f);
print(faults.length ? `\n${faults.length} fault(s): not ready to go live` : "\nevery agent stands as it was scored");
process.exit(faults.length ? 1 : 0);
