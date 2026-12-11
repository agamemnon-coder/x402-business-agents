// npm run pilot:acceptance: runs the tests that hold each of the pilot's acceptance tests A1 to A7 (src/pilot/acceptance.ts)
// and writes docs/pilot/acceptance-record.json with the commit, the time and each one's verdict. No network.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCEPTANCE, acceptanceRecord } from "../src/pilot/acceptance.js";

export const RECORD = "docs/pilot/acceptance-record.json";
const files = [...new Set(ACCEPTANCE.flatMap((a) => a.heldBy))];
const out = join(mkdtempSync(join(tmpdir(), "pilot-acceptance-")), "vitest.json");
spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--reporter=json", `--outputFile=${out}`, ...files], { stdio: ["ignore", "ignore", "inherit"] });
const json = JSON.parse(readFileSync(out, "utf8")) as { testResults: { name: string; assertionResults: { status: string }[] }[] };
const counts = new Map<string, { passed: number; failed: number }>();
for (const r of json.testResults) {
  const rel = r.name.slice(r.name.indexOf("/test/") + 1);
  counts.set(rel, { passed: r.assertionResults.filter((a) => a.status === "passed").length, failed: r.assertionResults.filter((a) => a.status === "failed").length });
}
const commit = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
const rec = acceptanceRecord(counts, commit, new Date().toISOString());
if (!process.argv.includes("--check")) writeFileSync(RECORD, `${JSON.stringify(rec, null, 2)}\n`);
for (const r of rec.rows) console.log(`${r.id} ${r.verdict}  ${r.test} (${r.tests} tests)`);
console.log(`pilot acceptance: ${rec.verdict}`);
if (rec.verdict !== "PASS") process.exit(1);
