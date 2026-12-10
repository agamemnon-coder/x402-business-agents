// npm run verify-evidence -- pack.json [--trust <public key>]
// Checks a dispute evidence pack (src/evidence/disputePack.ts) offline, with Node's own crypto: no network, no server,
// no ledger. Pin the company's audit public key with --trust (Ed25519, and its ML-DSA key beside it if you have it;
// comma-separated, or PURSER_CHECKPOINT_TRUST): a pack signed by a key nobody pinned is not valid. Exit 0 when every
// check passes, 1 when one fails, 2 when the file cannot be read. src/evidence/verify.ts says what it checks.

import { readFileSync } from "node:fs";
import { EVIDENCE_MEANS, verifyDisputePack } from "../evidence/verify.js";

const args = process.argv.slice(2);
const at = args.indexOf("--trust");
const file = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
if (!file || (at >= 0 && !args[at + 1])) { console.error("usage: npm run verify-evidence -- pack.json [--trust <public key>]"); process.exit(2); }
const trusted = [...(at >= 0 ? args[at + 1]!.split(",") : []), ...(process.env.PURSER_CHECKPOINT_TRUST ?? "").split(",")].map((s) => s.trim()).filter(Boolean);
let json: unknown;
try { json = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`cannot read ${file} as JSON: ${(e as Error).message}`); process.exit(2); }
const r = verifyDisputePack(json, { trusted });
for (const c of r.checks) console.log(`${c.ok ? "ok  " : c.not_checked ? "NOT CHECKED" : "FAIL"}  ${c.check.padEnd(12)} ${c.detail}`);
console.log(r.ok ? `\nVALID: ${file}\n${EVIDENCE_MEANS.join("\n")}` : `\nNOT VALID: ${file} (${r.checks.filter((c) => !c.ok).map((c) => c.check).join(", ")})`);
process.exit(r.ok ? 0 : 1);
