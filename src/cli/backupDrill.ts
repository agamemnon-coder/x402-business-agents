// npm run drill:backup [-- record]: the off-site backup and restore drill (src/ops/backupDrill.ts), on test data, fully
// local: no network, no money. `record` writes docs/evidence/backup-drill.json and docs/evidence/backup-drill.md.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const cmd = process.argv[2] ?? "run";
if (cmd !== "run" && cmd !== "record") { console.error("usage: npm run drill:backup [-- record]"); process.exit(2); }
const repo = resolve(import.meta.dirname, "../..");
for (const k of ["PURSER_BACKUP_DEST", "PURSER_BACKUP_DEST_TOKEN", "PURSER_BACKUP_RECIPIENT", "KIT11_DB"]) delete process.env[k];
globalThis.fetch = (async (i: unknown) => { throw new Error(`backup drill: no network (${String(i).slice(0, 60)})`); }) as typeof fetch;

const { drillRecord, renderDrill, runBackupDrill } = await import("../ops/backupDrill.js");
const res = await runBackupDrill((l) => console.log(l));
const failed = res.steps.filter((s) => !s.pass);
console.log(`SUMMARY  ${res.steps.length} steps, ${res.steps.length - failed.length} passed, ${failed.length} failed`);
if (cmd === "record") {
  const date = process.env.BACKUP_DRILL_DATE ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error("BACKUP_DRILL_DATE is YYYY-MM-DD"); process.exit(2); }
  const commit = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; } })();
  const rec = drillRecord(res, { date, commit, node: process.version, platform: `${process.platform} ${process.arch}` });
  const base = resolve(repo, "docs/evidence/backup-drill");
  writeFileSync(`${base}.json`, `${JSON.stringify(rec, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderDrill(rec));
  console.log(`WROTE    ${base}.json\nWROTE    ${base}.md`);
}
process.exit(failed.length ? 1 : 0);
