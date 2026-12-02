// npm run datev -- 2026-11 [out file]: the month's booked supplier payments from the ledger's journal as a DATEV
// Buchungsstapel (EXTF, Windows-1252), for the company's tax adviser (src/ledger/datev.ts). Ledger: KIT11_DB. No live
// connection to DATEV: the file is handed over. Set datev.consultant_number and datev.client_number for the header.
import { writeFileSync } from "node:fs";
import { openDb } from "../db/open.js";
import { datevBuchungsstapel, datevBytes } from "../ledger/datev.js";
import { fromCents } from "../lib/money.js";

const [month, out] = process.argv.slice(2);
if (!month) {
  console.error("usage: npm run datev -- <YYYY-MM> [out file]");
  process.exit(2);
}
let x;
try { x = datevBuchungsstapel(openDb(), month, new Date()); } catch (e) { console.error((e as Error).message); process.exit(2); }
const file = out ?? `EXTF_Buchungsstapel_Purser_${month}.csv`;
writeFileSync(file, datevBytes(x.csv));
const net = x.total_cents < 0 ? `-${fromCents(-x.total_cents)}` : fromCents(x.total_cents);
console.log(`${file}: ${x.postings} postings, ${x.from} to ${x.to}, EUR ${net} net (test money)`);
for (const s of x.skipped) console.log(`  not exported: entry ${s.entry_id} (${s.doc_ref}): ${s.reason}`);
for (const w of x.warnings) console.log(`  warning: ${w}`);
