// npm run camt053 -- <statement file>: a bank statement file (CAMT.053, MT940 or a bank's CSV; src/payouts/statementFile.ts
// tells which by its content) from the company's own bank, matched to the bank files Purser wrote (src/payouts/statementRecon.ts). It records what the bank booked (booked, pending, returned) and flags
// what does not match what was signed (amount, currency, IBAN, an unknown EndToEndId, a duplicate booking); it moves no
// money, resends nothing and changes no payout. The same file again changes nothing. Ledger: KIT11_DB.
// Exit codes: 0 read, no flag; 3 read, with flags (a person checks them); 1 refused; 2 usage.
// Test money only: no bank is called; the statement comes from the company, never fetched by this repository.
import { readFileSync, statSync } from "node:fs";
import { openDb } from "../db/open.js";
import { STATEMENT_MAX_BYTES } from "../payouts/statementBytes.js";
import { RECON_FLAGS, importBankStatement, statementReport } from "../payouts/statementRecon.js";

const [file, ...rest] = process.argv.slice(2);
if (!file || rest.length) {
  console.error("usage: npm run camt053 -- <statement file: CAMT.053, MT940 or your bank's CSV>");
  process.exit(2);
}
let size: number;
try { size = statSync(file).size; } catch (e) { console.error(`not read: ${(e as Error).message}`); process.exit(1); }
if (size > STATEMENT_MAX_BYTES) { console.error(`refused: the statement is ${size} bytes; at most ${STATEMENT_MAX_BYTES} are read`); process.exit(1); }
const out = importBankStatement(openDb(), new Uint8Array(readFileSync(file)), { kind: "cli", id: null });
if (!out.ok) { console.error(`refused (${out.code}): ${out.reason}`); process.exit(1); }
console.log(statementReport(out.import));
process.exit(out.import.lines.some((l) => RECON_FLAGS.has(l.outcome)) ? 3 : 0);
