// npm run drill:whole: one rehearsal of a whole restore (src/ops/restoreRehearsal.ts; docs/ops/backup-and-restore.md,
// "The whole rehearsal"), on made-up data: no network and no money, unless a scratch database is named.
//
//   npm run drill:whole [-- --bills 5000] [--record <file.json>] [--copy-age-hours 14] [--database <scratch name>]
//
// --database: the platform's own point-in-time restore too, on that scratch database, with wrangler as it is signed in here.
// purser-cloud and purser-try are refused before anything runs. Exit codes: 0 all passed, 1 failed or refused, 2 usage.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { TimeTravelRefused, wranglerExec } from "../../cloud/scripts/d1TimeTravel.js";
import { BackupRefused } from "../ops/offsiteBackup.js";
import { runRehearsal } from "../ops/restoreRehearsal.js";

const args = process.argv.slice(2), KNOWN = ["--bills", "--record", "--copy-age-hours", "--database"];
const bad = args.filter((_a, i) => i % 2 === 0).find((a) => !KNOWN.includes(a));
if (bad || args.length % 2) { console.error("usage: npm run drill:whole [-- --bills <n>] [--record <file.json>] [--copy-age-hours <n>] [--database <scratch name>]"); process.exit(2); }
const opt = (n: string) => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
// No bank, no model and no ledger of this machine.
for (const k of Object.keys(process.env)) if (/^(AIRWALLEX_|KIT11_|ANTHROPIC_)/.test(k)) delete process.env[k];
globalThis.fetch = (async () => { throw new Error("restore rehearsal: no network"); }) as typeof fetch;
let commit: string | null = null;
try { commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: resolve(import.meta.dirname, "../.."), encoding: "utf8" }).trim(); } catch { /* not a clone */ }
try {
  const database = opt("--database");
  const r = await runRehearsal({ commit, bills: Number(opt("--bills") ?? 5_000), copyAgeHours: Number(opt("--copy-age-hours") ?? 14), log: (l) => console.log(l), ...(database === undefined ? {} : { database, exec: wranglerExec }) });
  console.log(`${r.pass ? "ALL PASSED" : "FAILED"}: ${r.bills} bills back in ${r.restored_ms} ms, ${r.whole_ms} ms in all. The copy was ${r.copy_age_hours} hours old; the goals are ${r.goals.rpo_hours} and ${r.goals.rto_hours} hours.`);
  const out = opt("--record");
  if (out) writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`);
  process.exit(r.pass ? 0 : 1);
} catch (e) {
  if (e instanceof TimeTravelRefused || e instanceof BackupRefused) { console.error(`refused: ${e.message}`); process.exit(1); }
  throw e;
}
