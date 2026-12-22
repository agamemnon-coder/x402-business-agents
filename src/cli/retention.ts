// npm run retention -- --check [--now <ISO time>]
// npm run retention -- --apply --by <who> --reason <why> [--now <ISO time>]
// --check reports, per record kind of src/compliance/retention.ts, the rows of the runner's ledger (KIT11_DB, opened
// read-only) older than its retention period, and deletes nothing. Exit 0 when nothing is past its period, 1 when
// something is (so a scheduled check can alert), 2 on a usage or configuration error.
// --apply (5 Dec, control D3) carries out each rule's action on those rows (retentionApply): operational rows deleted,
// sealed free text crypto-shredded, the books and the audit chain never touched; recorded as an audit row. Refused (exit
// 1) on a ledger whose chain does not verify, or when nothing is past its period. Back the ledger up first
// (npm run backup:offsite -- ledger).

import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { oneNameOnly } from "../db/fileId.js";
import { retentionApply, retentionCheck, RetentionRefused } from "../compliance/retention.js";
import { DEFAULT_LEDGER, openDb, type DB } from "../db/open.js";

const args = process.argv.slice(2);
const fail = (message: string, code: number): never => { console.error(message); process.exit(code); };
const opt = (n: string) => { const k = args.indexOf(n); return k >= 0 ? args[k + 1] : undefined; };
if (args.includes("--check") === args.includes("--apply")) fail("usage: npm run retention -- --check [--now <ISO time>] (reports only), or --apply --by <who> --reason <why> [--now <ISO time>]", 2);
const i = args.indexOf("--now");
const now = i >= 0 ? new Date(args[i + 1] ?? "") : new Date();
if (Number.isNaN(now.getTime())) fail("--now: not a time", 2);
const ledger = process.env.KIT11_DB ?? DEFAULT_LEDGER;
if (!existsSync(ledger)) fail(`no ledger at ${ledger} (KIT11_DB)`, 2);
if (args.includes("--apply")) {
  // Money-path review, 5 Dec: --apply runs as of the clock, never a time given (a later one would delete early).
  if (i >= 0) fail("--apply runs as of now: --now is for --check only", 2);
  const by = opt("--by"), reason = opt("--reason");
  if (!by || !reason) fail("--apply needs --by <who> and --reason <why>", 2);
  const w = openDb(ledger);
  try {
    const r = retentionApply(w, now, { by: by!, reason: reason! });
    console.log(`retention applied at ${now.toISOString()} (audit row ${r.seq})`);
    for (const [t, n] of Object.entries(r.deleted)) console.log(`  deleted   ${t.padEnd(20)} ${n} rows`);
    if (r.shredded.length) console.log(`  shredded  audit_blobs          ${r.shredded.length} sealed texts (the chain keeps their hashes)`);
    for (const [t, n] of Object.entries(r.kept_past)) console.log(`  kept      ${t.padEnd(20)} ${n} rows past the period: the books leave whole, by the archive procedure (docs/compliance/retention.md)`);
    process.exit(0);
  } catch (e) {
    if (e instanceof RetentionRefused) fail(`refused: ${e.message}`, 1);
    throw e;
  } finally { w.close(); }
}
try { oneNameOnly(ledger); } catch (e) { fail((e as Error).message, 1); }
const db = new Database(ledger, { readonly: true, fileMustExist: true }) as unknown as DB;
const found = retentionCheck(db, now);
db.close();
console.log(`retention check at ${now.toISOString()} (reports only; nothing is deleted)`);
for (const f of found) {
  const what = !f.present ? "no such table in this ledger" : f.past ? `${f.past} of ${f.rows} rows past the period (oldest ${f.oldest_past})` : `${f.rows} rows, none past the period`;
  console.log(`  ${f.past ? "PAST" : "ok  "}  ${f.table.padEnd(20)} kept ${f.keep.padEnd(24)} ${what}`);
}
const past = found.reduce((n, f) => n + f.past, 0);
console.log(past ? `${past} rows are past their period: see docs/compliance/retention.md for how they leave` : "nothing is past its period");
process.exit(past ? 1 : 0);
