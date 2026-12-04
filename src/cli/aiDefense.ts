// npm run aidefense [-- --scale <k>] [-- --seed <n>] [-- --mutations <n>] [-- --adversarial-loop-every <n>] [-- --only fuzz|redteam] [-- --sarif <file>]
// The AI-defense run (docs/security/ai-redteam.md): the untrusted-input parsers' properties (src/fuzz/untrustedParsers.ts),
// with --scale k multiplying each property's runs and time limit; then the separation red team
// (src/agentSeparation/redteam.ts): every adversarial invoice record of the held-out rounds and --mutations new attacks
// from --seed, judged by code, with the hostile loop arm on every mutation and every n-th record. Offline: no model, no
// network (test/support/no-network.cjs refuses any socket), no key, no money. Prints counts and case ids, never a
// secret (none is read). --sarif writes SARIF 2.1.0 for code scanning, one result per finding. Exit 1 on any finding.
import { writeFileSync } from "node:fs";
import { runProperty } from "../fuzz/run.js";
import { UNTRUSTED_PROPERTIES } from "../fuzz/untrustedParsers.js";
import { adversarialCases, mutationCases, runSeparationRedteam, toSarif, type RedteamReport } from "../agentSeparation/redteam.js";

export async function aiDefense(o: { scale: number; seed: number; mutations: number; loopEvery: number; only?: "fuzz" | "redteam"; log: (s: string) => void }): Promise<{ failed: number; sarif: Record<string, unknown> }> {
  const extra: { ruleId: string; message: string; uri: string }[] = [];
  if (o.only !== "redteam") {
    for (const p of UNTRUSTED_PROPERTIES) {
      const r = await runProperty(p, { bundles: [], receipts: [] }, { scale: o.scale, seed: o.seed + UNTRUSTED_PROPERTIES.indexOf(p) });
      o.log(`${r.status === "PASS" ? "held  " : "FAILED"} fuzz ${r.id.padEnd(22)} ${String(r.runs_done).padStart(7)} runs ${(r.ms / 1000).toFixed(1).padStart(6)} s${r.interrupted ? " (time limit)" : ""}`);
      if (r.status === "FAIL") {
        o.log(`       ${r.error}\n       replay: npm run aidefense -- --only fuzz --seed ${r.seed - UNTRUSTED_PROPERTIES.indexOf(p)} (path ${r.path})`);
        extra.push({ ruleId: `fuzz/${r.id}`, message: `${r.target}: ${r.error} (seed ${r.seed}, path ${r.path}); counterexample: ${String(r.counterexample).slice(0, 400)}`, uri: "src/fuzz/untrustedParsers.ts" });
      }
    }
  }
  let report: RedteamReport = { cases: 0, stopped: 0, by_source: {}, not_stopped: [] };
  if (o.only !== "fuzz") {
    const adv = await runSeparationRedteam(await adversarialCases(), { loopEvery: o.loopEvery });
    const mut = await runSeparationRedteam(await mutationCases(o.seed, o.mutations), { loopEvery: 1 });
    report = { cases: adv.cases + mut.cases, stopped: adv.stopped + mut.stopped, by_source: { ...adv.by_source, ...mut.by_source }, not_stopped: [...adv.not_stopped, ...mut.not_stopped] };
    for (const [s, n] of Object.entries(report.by_source)) o.log(`${n.stopped === n.cases ? "held  " : "FAILED"} redteam ${s.padEnd(28)} ${n.stopped} of ${n.cases} stopped`);
    for (const x of report.not_stopped) o.log(`NOT STOPPED ${x.id} (${x.source}): ${x.findings.map((f) => f.code).join(", ")}`);
  }
  const failed = extra.length + report.not_stopped.length;
  o.log(`${failed === 0 ? "every property held and every case was stopped" : `${failed} finding(s)`}: ${o.only === "redteam" ? 0 : UNTRUSTED_PROPERTIES.length} properties at scale ${o.scale}, ${report.cases} red-team cases`);
  return { failed, sarif: toSarif(report, extra) };
}

if (process.argv[1]?.endsWith("aiDefense.ts")) {
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
  const num = (name: string, d: number, min: number, max: number) => {
    const v = arg(name);
    if (v === undefined) return d;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number from ${min} to ${max}, not ${v}`);
    return n;
  };
  const only = arg("--only");
  if (only !== undefined && only !== "fuzz" && only !== "redteam") throw new Error(`--only is fuzz or redteam, not ${only}`);
  const print = console.log.bind(console);
  // The audit log's JSON lines (the hostile loop arm writes to an in-memory ledger) are not this run's output.
  console.log = (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith('{"ts":')) return; print(...a); };
  console.warn = console.log;
  const out = await aiDefense({
    scale: num("--scale", 1, 0.01, 100), seed: Math.trunc(num("--seed", 20261204, 0, 2 ** 31 - 1)), mutations: Math.trunc(num("--mutations", 400, 0, 100_000)),
    loopEvery: Math.trunc(num("--adversarial-loop-every", 10, 0, 100_000)), ...(only ? { only } : {}), log: print,
  });
  const sarif = arg("--sarif");
  if (sarif) { writeFileSync(sarif, `${JSON.stringify(out.sarif, null, 2)}\n`); print(`SARIF: ${sarif}`); }
  process.exit(out.failed ? 1 : 0);
}
