// npm run bank-check -- file.xml proof.json card.json [--seen ids.txt] [--now 2026-12-02T10:00:00Z]
// What a bank could do with a payment file from Purser: PAY or REFUSE, with the reason. No network and nothing of Purser's
// server (src/bankcheck/check.ts). --seen keeps the ids of the payments taken before, one a line; without it a second time
// is not noticed. Exit 0 PAY, 1 REFUSE, 2 when a file cannot be read. An example: docs/bank-check/README.md.
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { bankCheck, MAX_FILE_BYTES } from "../bankcheck/check.js";
import { NODE_DEPS } from "../bankcheck/node.js";

const stop = (m: string): never => { console.error(m); process.exit(2); };
const args = process.argv.slice(2);
const option = (name: string): string | undefined => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] ?? stop(`${name} needs a value`); };
const seenFile = option("--seen"), now = option("--now") ?? new Date().toISOString();
const [xmlFile, proofFile, cardFile] = args;
if (!xmlFile || !proofFile || !cardFile || args.length > 3) stop("usage: npm run bank-check -- file.xml proof.json card.json [--seen ids.txt] [--now 2026-12-02T10:00:00Z]");
const read = (f: string): string => { try { if (statSync(f).size > MAX_FILE_BYTES + 1) throw new Error("larger than 256 KB"); return readFileSync(f, "utf8"); } catch (e) { return stop(`cannot read ${f}: ${(e as Error).message}`); } };
const json = (f: string): unknown => { const t = read(f); try { return JSON.parse(t); } catch { return stop(`${f} is not JSON`); } };

const seen = seenFile && existsSync(seenFile) ? readFileSync(seenFile, "utf8").split(/\s+/).filter(Boolean) : [];
const v = await bankCheck({ xml: read(xmlFile!), proof: json(proofFile!), card: json(cardFile!), now, seen }, NODE_DEPS);
if (v.verdict === "PAY" && seenFile) appendFileSync(seenFile, `${v.remember.join("\n")}\n`);
console.log(`${v.verdict}\n${v.reason}`);
if (v.signers.length) console.log(`Signed by: ${v.signers.join(", ")}`);
if (v.compared.length) console.log(v.compared.map((c) => `${c.same ? "same   " : "CHANGED"}  ${c.label}: ${c.file}${c.same ? "" : ` (signed: ${c.signed})`}`).join("\n"));
if (!seenFile) console.log("Without --seen this command does not notice a payment it took before.");
process.exit(v.verdict === "PAY" ? 0 : 1);
