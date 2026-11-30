// npm run drill:restore [-- record]: the restore drill (src/e2e/restoreDrill.ts). A demo company with payments, the
// runbook's backup of its ledger, the company destroyed and restored, then checked and timed. Fully local: no network,
// nothing reaches Airwallex, a phone or an ERP, and no money moves.
//
//   (no argument)   runs the drill and prints every step
//   record          runs it and writes docs/evidence/restore-drill.json and docs/evidence/restore-drill.md
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const cmd = process.argv[2] ?? "run";
if (cmd !== "run" && cmd !== "record") { console.error("usage: npm run drill:restore [-- record]"); process.exit(2); }
const repo = resolve(import.meta.dirname, "../..");
for (const k of ["AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY", "KIT11_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY", "KIT11_DB"]) delete process.env[k];
globalThis.fetch = (async (i: unknown) => { throw new Error(`restore drill: no network (${String(i).slice(0, 60)})`); }) as typeof fetch;

const { renderRestoreDrill, restoreDrillRecord, runRestoreDrill } = await import("../e2e/restoreDrill.js");
const res = await runRestoreDrill({ log: (l) => console.log(l) });
const failed = res.steps.filter((s) => !s.pass);
console.log(`SUMMARY  ${res.steps.length} steps, ${res.steps.length - failed.length} passed, ${failed.length} failed; ready to pay after ${res.timings.ready_to_pay_ms} ms, RTO ${res.timings.rto_ms} ms`);
if (cmd === "record") {
  const date = process.env.RESTORE_DRILL_DATE ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error("RESTORE_DRILL_DATE is YYYY-MM-DD"); process.exit(2); }
  const commit = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; } })();
  const rec = restoreDrillRecord(res, { date, commit, node: process.version, platform: `${process.platform} ${process.arch}` });
  const base = resolve(repo, "docs/evidence/restore-drill");
  writeFileSync(`${base}.json`, `${JSON.stringify(rec, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderRestoreDrill(rec));
  console.log(`WROTE    ${base}.json\nWROTE    ${base}.md`);
}
process.exit(failed.length ? 1 : 0);
