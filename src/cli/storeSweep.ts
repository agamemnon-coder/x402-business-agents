// npm run store:sweep -- [--db <sqlite file>]... [--dir <log or backup directory>]...
// Sweeps what is at rest for personal data and secrets (P15-010; src/security/storeSweep.ts): the log tables of each
// database (opened read-only) and the text files of each directory. Default: this runner's ledger (KIT11_DB) and logs/.
// Prints where and which kind, never a value; exits 1 when anything is found, so a scheduled run raises an alert.
import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { oneNameOnly } from "../db/fileId.js";
import { sweepDatabase, sweepDirectory } from "../security/storeSweep.js";
import type { Finding } from "../security/sweepText.js";

const args = process.argv.slice(2);
const dbs: string[] = [], dirs: string[] = [];
for (let i = 0; i < args.length; i += 2) {
  const [flag, v] = [args[i], args[i + 1]];
  if (flag === "--db" && v) dbs.push(v);
  else if (flag === "--dir" && v) dirs.push(v);
  else { console.error("usage: npm run store:sweep -- [--db <file>]... [--dir <directory>]..."); process.exit(2); }
}
if (!dbs.length && !dirs.length) { dbs.push(process.env.KIT11_DB ?? "data/kit11.sqlite"); dirs.push("logs"); }

const all: Finding[] = [];
for (const p of dbs) {
  if (!existsSync(p)) { console.log(`${p}: not there, skipped`); continue; }
  oneNameOnly(p);
  const db = new Database(p, { readonly: true, fileMustExist: true });
  try {
    const r = sweepDatabase(db);
    console.log(`${p}: ${r.rows} row(s) in ${r.tables.length} log table(s), ${r.findings.length} finding(s)`);
    all.push(...r.findings.map((f) => ({ ...f, where: `${p}:${f.where}` })));
  } finally { db.close(); }
}
for (const d of dirs) {
  if (!existsSync(d)) { console.log(`${d}: not there, skipped`); continue; }
  const r = sweepDirectory(d);
  console.log(`${d}: ${r.files} file(s), ${r.findings.length} finding(s)${r.tooLarge.length ? `; too large to read: ${r.tooLarge.join(", ")}` : ""}`);
  all.push(...r.findings.map((f) => ({ ...f, where: `${d}/${f.where}` })));
}
for (const f of all) console.log(`  ${f.where} #${f.row}: ${f.kinds.join(", ")}`);
process.exit(all.length ? 1 : 0);
