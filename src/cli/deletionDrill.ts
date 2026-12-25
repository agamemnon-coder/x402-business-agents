// npm run drill:deletion [-- record]: the deletion drill (src/ops/deletionDrill.ts), on test data, fully local: no
// network, no money. `record` writes docs/evidence/deletion-drill.json and .md, also when it fails.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { deletionMarkdown, NOT_SHOWN, runDeletionDrill, type DeletionRecord } from "../ops/deletionDrill.js";

const cmd = process.argv[2] ?? "run";
if (cmd !== "run" && cmd !== "record") { console.error("usage: npm run drill:deletion [-- record]"); process.exit(2); }
globalThis.fetch = (async (i: unknown) => { throw new Error(`deletion drill: no network (${String(i).slice(0, 60)})`); }) as typeof fetch;
const r = await runDeletionDrill();
for (const s of r.steps) console.log(`${s.pass ? "pass" : "FAIL"}  ${s.what}: ${s.detail}`);
if (cmd === "record") {
  const commit = (() => { try { return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } })();
  const rec: DeletionRecord = { format: "purser-deletion-drill/v1", date: new Date().toISOString().slice(0, 10), commit, node: process.version, pass: r.pass, counts: r.counts, tables_read: r.tables_read, tables_filled: r.tables_filled, steps: r.steps, not_shown: NOT_SHOWN };
  writeFileSync("docs/evidence/deletion-drill.json", `${JSON.stringify(rec, null, 2)}\n`);
  writeFileSync("docs/evidence/deletion-drill.md", deletionMarkdown(rec));
}
process.exit(r.pass ? 0 : 1);
