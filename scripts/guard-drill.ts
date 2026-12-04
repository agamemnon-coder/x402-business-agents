// npx tsx scripts/guard-drill.ts [<dir>]: Sentinel Guard's red-team drill (src/guard/drill.ts). Replays every recorded
// attack scenario (default test/fixtures/guard-drill/) against the guard offline, with stand-ins and no model, and exits
// 1 if any scenario goes undetected. The weekly workflow .github/workflows/guard-drill.yml runs it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runScenario, Scenario } from "../src/guard/drill.js";

const dir = process.argv[2] ?? "test/fixtures/guard-drill";
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
if (!files.length) { console.error(`guard drill: no scenario in ${dir}`); process.exit(1); }
let failed = 0;
for (const f of files) {
  const s = Scenario.parse(JSON.parse(readFileSync(join(dir, f), "utf8")));
  const r = await runScenario(s, new Date());
  if (!r.detected) failed++;
  console.log(`${r.detected ? "DETECTED  " : "UNDETECTED"} ${r.id}: ${r.title}`);
  console.log(`           findings ${r.findings.join(", ") || "none"}; actions ${r.actions.join(", ") || "none"}; emergency stop ${r.proposed ? "proposed" : "not proposed"}`);
  for (const m of r.missing) console.log(`           missing: ${m}`);
}
console.log(`\n${files.length - failed} of ${files.length} scenarios detected.`);
process.exit(failed ? 1 : 0);
