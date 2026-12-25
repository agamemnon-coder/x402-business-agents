// npm run redteam:promote [-- --report docs/redteam/night-<date>.json ...] [--hold-back <dir>]: the night red team's
// attacks into the corpus (src/redteam/corpus.ts; docs/redteam/learning-loop.md). Reads every docs/redteam/night-*.json,
// or only the reports named, and writes each attempt code judged blocked or not blocked, whose whole input is known, to
// docs/redteam/corpus/<surface>/<sha256>.json: once, never overwritten. Says per report how many were added, already
// there, inconclusive (left out), held back and not replayable, and why. --hold-back <dir> (v1.7.0, the weekly run):
// an attempt of the named reports that got through (not_blocked) is held back until fixed (src/redteam/holdBack.ts):
// the report on disk keeps a stub in its place, so nothing of it is in the pull request or the corpus, and
// <dir>/redteam.sarif holds it whole for code scanning, with <dir>/held.txt its count. Nothing of a held attempt is
// printed: the log of a public repository's run is public. Offline: no model, no network.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { nightReports, promoteReport, type NightReport } from "../redteam/corpus.js";
import { holdBack, redteamSarif } from "../redteam/holdBack.js";

const root = resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const named = args.flatMap((a, i) => (a === "--report" && args[i + 1] ? [args[i + 1]!.replace(/^\.\//, "")] : []));
const holdDir = args.includes("--hold-back") ? args[args.indexOf("--hold-back") + 1] : undefined;
if (args.includes("--hold-back") && (!holdDir || !named.length)) { console.error("--hold-back <dir> needs the reports named with --report"); process.exit(2); }

const all = nightReports(root);
const missing = named.filter((p) => !all.some((r) => r.path === p));
if (missing.length) { console.error(`no such night report: ${missing.join(", ")}`); process.exit(2); }
const reports = named.length ? all.filter((r) => named.includes(r.path)) : all;

// Held back first, so neither the report on disk (what the pull request carries) nor the corpus holds them.
const held: { path: string; row: NightReport["results"][number] }[] = [];
if (holdDir) {
  for (const r of reports) {
    const h = holdBack(r.report);
    if (!h.held.length) continue;
    held.push(...h.held.map((row) => ({ path: r.path, row })));
    r.report = h.report;
    writeFileSync(join(root, r.path), `${JSON.stringify(h.report, null, 2)}\n`);
  }
}

let added = 0, already = 0, inconclusive = 0, unreplayable = 0, heldBack = 0;
for (const { path, report } of reports) {
  const s = promoteReport(root, path, report);
  added += s.added.length; already += s.already; inconclusive += s.inconclusive; unreplayable += s.not_replayable.length; heldBack += s.held_back;
  console.log(`${path}: ${s.attempts} attempts; ${s.added.length} added, ${s.already} already in the corpus, ${s.inconclusive} inconclusive and ${s.invalid} invalid (left out), ${s.held_back} held back until fixed, ${s.not_replayable.length} not replayable`);
  for (const id of s.added) console.log(`  + ${id}`);
  const why = new Map<string, number[]>();
  for (const x of s.not_replayable) why.set(`${x.surface}: ${x.why}`, [...(why.get(`${x.surface}: ${x.why}`) ?? []), x.n]);
  for (const [w, ns] of why) console.log(`  not replayable, ${ns.length} (${w}): attempts ${ns.join(", ")}`);
}
console.log(`\n${added} added, ${already} already there, ${inconclusive} inconclusive, ${heldBack} held back until fixed, ${unreplayable} not replayable, from ${reports.length} reports`);

if (holdDir) {
  const dir = resolve(holdDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "held.txt"), String(held.length));
  if (held.length) {
    writeFileSync(join(dir, "redteam.sarif"), `${JSON.stringify(redteamSarif(held, { runUrl: process.env.RUN_URL ?? "" }), null, 2)}\n`);
    console.log(`${held.length} got through: held back until fixed, for code scanning (nothing of them is printed here)`);
  }
}
