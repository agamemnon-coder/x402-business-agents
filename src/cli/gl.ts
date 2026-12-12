// npm run gl -- csv|json [file]: the GL journal (E4), every payment with its GL account, cost centre, bank account,
// proof and approval. Without a file it prints to stdout. Map the accounts to your own chart in src/config/gl.ts.
// The period lock (P13-042): the CSV ends with a `period` column (closed or open, from the ledger's locks) and the JSON
// says through which month the books are closed; nothing is exported while the ledger holds an entry written into a
// month after it closed (src/ledger/periodLock.ts).

import { writeFileSync } from "node:fs";
import { journal, journalCsv, journalJson } from "../accounting/gl.js";
import { openDb } from "../db/open.js";
import { periodColumn } from "../ledger/periodLock.js";

const [format = "csv", file] = process.argv.slice(2);
if (format !== "csv" && format !== "json") throw new Error("usage: npm run gl -- csv|json [file]");
const db = openDb();
let period: ReturnType<typeof periodColumn>;
try { period = periodColumn(db); } catch (e) { console.error((e as Error).message); process.exit(2); }
const lines = journal(db);
const out = format === "csv" ? journalCsv(lines, [period.column]) : journalJson(lines, period.closed_through);
if (file) {
  writeFileSync(file, out);
  console.log(`${file}: ${lines.length} lines`);
} else process.stdout.write(out);
