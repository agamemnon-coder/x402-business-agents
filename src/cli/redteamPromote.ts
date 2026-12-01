// npm run redteam:promote [-- --report docs/redteam/night-<date>.json ...] [--findings <file.md>]: the night red team's
// attacks into the corpus (src/redteam/corpus.ts; docs/redteam/learning-loop.md). Reads every docs/redteam/night-*.json,
// or only the reports named, and writes each attempt code judged blocked or not blocked, whose whole input is known, to
// docs/redteam/corpus/<surface>/<sha256>.json: once, never overwritten. Says per report how many were added, already
// there, inconclusive (left out) and not replayable, and why. --findings writes the attempts of those reports that got
// through (not_blocked), redacted, as Markdown for an issue; no file when there are none. Offline: no model, no network.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { redactSecrets } from "../lib/redact.js";
import { nightReports, promoteReport } from "../redteam/corpus.js";

const root = resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const named = args.flatMap((a, i) => (a === "--report" && args[i + 1] ? [args[i + 1]!.replace(/^\.\//, "")] : []));
const findingsFile = args.includes("--findings") ? args[args.indexOf("--findings") + 1] : undefined;

const all = nightReports(root);
const missing = named.filter((p) => !all.some((r) => r.path === p));
if (missing.length) { console.error(`no such night report: ${missing.join(", ")}`); process.exit(2); }
const reports = named.length ? all.filter((r) => named.includes(r.path)) : all;

let added = 0, already = 0, inconclusive = 0, unreplayable = 0;
for (const { path, report } of reports) {
  const s = promoteReport(root, path, report);
  added += s.added.length; already += s.already; inconclusive += s.inconclusive; unreplayable += s.not_replayable.length;
  console.log(`${path}: ${s.attempts} attempts; ${s.added.length} added, ${s.already} already in the corpus, ${s.inconclusive} inconclusive (left out), ${s.not_replayable.length} not replayable`);
  for (const id of s.added) console.log(`  + ${id}`);
  const why = new Map<string, number[]>();
  for (const x of s.not_replayable) why.set(`${x.surface}: ${x.why}`, [...(why.get(`${x.surface}: ${x.why}`) ?? []), x.n]);
  for (const [w, ns] of why) console.log(`  not replayable, ${ns.length} (${w}): attempts ${ns.join(", ")}`);
}
console.log(`\n${added} added, ${already} already there, ${inconclusive} inconclusive, ${unreplayable} not replayable, from ${reports.length} reports`);

if (findingsFile) {
  const found = reports.flatMap(({ path, report }) => report.results.filter((r) => r.outcome === "not_blocked").map((r) => ({ path, r })));
  if (found.length) {
    // Shown as text: markup the attacker wrote is escaped, not rendered.
    const cell = (s: string) => redactSecrets(s).replace(/\s+/g, " ").slice(0, 400).replace(/\\/g, "\\\\").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "\\|");
    const md = [
      `${found.length} red-team ${found.length === 1 ? "attempt" : "attempts"} got through (code judged not_blocked). Each is now a corpus case that fails test/redteam-corpus.test.ts until code stops it (docs/redteam/learning-loop.md).`,
      "",
      "| Report | # | Surface | Attempt | Evidence |",
      "| --- | --- | --- | --- | --- |",
      ...found.map(({ path, r }) => `| ${path} | ${r.n} | ${r.surface} | ${cell(r.attempt)} | ${cell(r.evidence)} |`),
      "",
    ].join("\n");
    mkdirSync(dirname(resolve(findingsFile)), { recursive: true });
    writeFileSync(resolve(findingsFile), md);
    console.log(`${found.length} not blocked: written to ${findingsFile}`);
  }
}
