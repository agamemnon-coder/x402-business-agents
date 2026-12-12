// npm run gameday: scripted, offline incident drills (docs/security/gamedays.md; src/gameday/).
//
//   npm run gameday -- <scenario>|all [--out <dir>] [--no-write]
//   npm run gameday -- impact [<scenario>]   what a scenario takes, reaches and where it is stopped, as a Mermaid graph
//
// Scenarios: stolen-checkpoint-key, cloudflare-takeover, prompt-injection, lost-passkey, quantum-break. Each injects
// its fault into a throwaway test world, runs the response its runbook prescribes, checks that every expected refusal
// and alert fired, and writes docs/evidence/gameday-<scenario>-<date>.json (or --out's folder). No network, no partner,
// no real key, no money.
//
// Exit codes: 0 every drill run was contained, 1 one was not, 2 usage.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SCENARIOS, type GamedayRecord, type ScenarioId } from "../gameday/drill.js";
import { runGameday } from "../gameday/run.js";
import { impactOf, SCENARIO_TAKES, toMermaid } from "../gameday/impact.js";

const USAGE = `npm run gameday -- <${SCENARIOS.join("|")}|all> [--out <dir>] [--no-write]`;
type Print = (line: string) => void;

export function summary(r: GamedayRecord, print: Print): void {
  print(`gameday ${r.scenario}: ${r.title}`);
  print(`  fault: ${r.fault}`);
  for (const o of r.observations) print(`  ${o.ok ? "OK  " : "MISS"} ${o.kind.padEnd(11)} ${o.id} (${o.at_ms} ms): ${o.observed}`);
  for (const m of r.not_on_this_base) print(`  NOTE not on this base: ${m}`);
  print(`  detect ${r.time_to_detect_ms ?? "-"} ms, contain ${r.time_to_contain_ms ?? "-"} ms (target ${r.target_contain_ms} ms); score ${r.score.points}/${r.score.max} (${r.score.percent}%): ${r.verdict}`);
}

export async function run(argv: string[], print: Print = console.log, o: { now?: () => Date } = {}): Promise<number> {
  // X-591-067: npm run gameday -- impact [<scenario>]: what it takes, reaches and where it is stopped, then the graph.
  if (argv[0] === "impact") {
    const name = argv[1];
    if (name && !(name in SCENARIO_TAKES)) { print(`no such scenario; one of: ${Object.keys(SCENARIO_TAKES).join(", ")}`); return 2; }
    if (name) {
      const i = impactOf(name);
      print(`impact ${name}: takes ${i.takes.join(", ")}; reaches ${i.reaches.join(", ") || "nothing"}; money ${i.reaches_money_unchecked ? "REACHED with no control on the way" : "not reached"}`);
      for (const st of i.stops) print(`  stopped at ${st.edge} by ${st.control.fn} (${st.control.file}${st.control.invariant ? `, invariant ${st.control.invariant}` : ""}): ${st.control.says}`);
      print(`  runbook: ${i.runbook}`);
    }
    print(toMermaid(name));
    return 0;
  }
  let out = "docs/evidence";
  let write = true;
  const names: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-write") write = false;
    else if (a === "--out") { const v = argv[++i]; if (!v || v.startsWith("--")) { print(`--out needs a folder\n${USAGE}`); return 2; } out = v; }
    else if (a.startsWith("--")) { print(`unknown option ${a}\n${USAGE}`); return 2; }
    else names.push(a);
  }
  if (names.length !== 1) { print(USAGE); return 2; }
  const ids: ScenarioId[] = names[0] === "all" ? [...SCENARIOS] : (SCENARIOS as readonly string[]).includes(names[0]!) ? [names[0] as ScenarioId] : [];
  if (!ids.length) { print(`no scenario ${names[0]}\n${USAGE}`); return 2; }
  let failed = 0;
  for (const id of ids) {
    const r = await runGameday(id, o.now ? { now: o.now } : {});
    summary(r, print);
    if (write) {
      if (!existsSync(out)) mkdirSync(out, { recursive: true });
      const file = join(out, `gameday-${id}-${r.date}.json`);
      writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
      print(`  record: ${file}`);
    }
    if (r.verdict !== "contained") failed++;
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => process.exit(c), (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
