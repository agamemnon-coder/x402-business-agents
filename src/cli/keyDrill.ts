// npm run drill:keys [-- record]: the key drill (src/ops/keyDrill.ts), on keys made for the run, fully local: no network,
// no real key. `record` writes docs/evidence/key-drill.json and .md, also when it fails.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { KEY_NOT_SHOWN, keyMarkdown, runKeyDrill, type KeyDrillRecord } from "../ops/keyDrill.js";

const cmd = process.argv[2] ?? "run";
if (cmd !== "run" && cmd !== "record") { console.error("usage: npm run drill:keys [-- record]"); process.exit(2); }
globalThis.fetch = (async () => { throw new Error("key drill: no network"); }) as typeof fetch;
const r = await runKeyDrill();
for (const s of r.steps) console.log(`${s.pass ? "pass" : "FAIL"}  ${s.what}`);
if (cmd === "record") {
  const commit = (() => { try { return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } })();
  const rec: KeyDrillRecord = { format: "purser-key-drill/v1", date: new Date().toISOString().slice(0, 10), commit, node: process.version, pass: r.pass, steps: r.steps, not_shown: KEY_NOT_SHOWN };
  writeFileSync("docs/evidence/key-drill.json", `${JSON.stringify(rec, null, 2)}\n`);
  writeFileSync("docs/evidence/key-drill.md", keyMarkdown(rec));
}
process.exit(r.pass ? 0 : 1);
