// npm run findings [-- --write]: the register of security findings (src/ops/findingRegister.ts, P20-037). Checks
// docs/security/findings.json against its records, its proofs, the VEX document and today's date, and says what is open and
// until when. Exits 1 on any problem, a passed deadline among them (.github/workflows/live-watch.yml runs it daily).
// --write writes docs/security/findings.md.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dueOf, registerPage, registerProblems, registerSchema, stateOf } from "../ops/findingRegister.js";

const raw = JSON.parse(readFileSync("docs/security/findings.json", "utf8")) as unknown;
const vex = JSON.parse(readFileSync("docs/security/vex/purser.openvex.json", "utf8")) as { statements: { vulnerability: { name: string }; status: string }[] };
const problems = registerProblems(raw, vex, { read: (p) => (existsSync(p) ? readFileSync(p, "utf8") : null), now: new Date() });
for (const p of problems) console.error(p);
if (problems.length) process.exit(1);
const list = registerSchema.parse(raw).findings;
if (process.argv.includes("--write")) { writeFileSync("docs/security/findings.md", registerPage(raw, vex)); console.log("written: docs/security/findings.md"); }
for (const f of list.filter((x) => dueOf(x))) console.log(`${f.id}  ${f.severity.padEnd(8)}  ${stateOf(f).padEnd(8)}  until ${dueOf(f)}  ${f.title}`);
console.log(`${list.length} findings, none past its day; ${list.filter((f) => stateOf(f) === "open").length} open`);
