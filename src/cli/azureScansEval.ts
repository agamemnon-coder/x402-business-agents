// The evaluation of a scan's readers on Azure (src/evals/azureScans.ts), a person's own run:
//   AZURE_READERS='{...}' npx tsx src/cli/azureScansEval.ts                       what it would cost, and nothing is asked
//   AZURE_READERS='{...}' npx tsx src/cli/azureScansEval.ts --yes --max-usd 9     asks Azure, and writes docs/evals/azure-scans.json
// It spends real money on the owner's Azure subscription: at most --max-usd, which has no default. The token comes from the
// signed-in Azure CLI (az login), never from a key. Made-up bills only. After it, a plan that is fit may go on the list for
// scans in src/azure/evaluated.ts. A deployment that upgrades by itself, or is another model than its name, is refused first.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isolatePdfs } from "../ap/pdfReaderChoice.js";
import { scanPlan, tokensOf } from "../azure/readers.js";
import { azureSettings, type AzureSettings } from "../azure/settings.js";
import { AZURE_SCANS_RECORD, estimateScansUsd, HALF, runScansEval, scansUnfit } from "../evals/azureScans.js";
import { evalCommit } from "../evals/commit.js";
import { freshNonce } from "../evals/scanSet.js";
import { azToken, deploymentsWrong } from "./azureCli.js";

const fail = (why: string): never => { console.error(why); process.exit(2); };
const args = process.argv.slice(2);
const strange = args.filter((a, i) => a !== "--yes" && a !== "--max-usd" && args[i - 1] !== "--max-usd");
if (strange.length) fail(`unknown: ${strange.join(" ")} (--yes, --max-usd N)`);

let s: AzureSettings | null = null;
try { s = azureSettings(process.env); } catch (e) { fail((e as Error).message); }
if (!s) throw new Error(fail("AZURE_READERS names no readers (src/azure/settings.ts says how): nothing was asked"));

const cost = estimateScansUsd(s);
console.log(`${2 * HALF} made-up bills as scans, half of them never seen before. The way they are read: ${scanPlan(s)}. About ${cost.one.toFixed(3)} USD a scan, so about ${cost.usual.toFixed(2)} USD, and at most ${cost.most.toFixed(2)} USD, at the prices in the settings. "About" is reckoned from what a scan took on 1 January 2027.`);
const maxUsd = args.includes("--max-usd") ? Number(args[args.indexOf("--max-usd") + 1]) : NaN;
if (!args.includes("--yes")) { console.log("Nothing was asked. To run it: --yes --max-usd N"); process.exit(0); }
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("say the most it may spend, for example --max-usd 9. Nothing was asked.");
const wrong = deploymentsWrong(s.openai.endpoint, [s.openai.read, s.openai.review]);
if (wrong) fail(`${wrong} Nothing was asked.`);

// The lines are cut out of the page as on the server: in a process of its own.
isolatePdfs({});
const record = await runScansEval(s, tokensOf(azToken), { maxUsd, at: new Date().toISOString(), nonce: freshNonce(), ...evalCommit([AZURE_SCANS_RECORD]), log: (l) => console.log(l) });
if (!record.rows.some((r) => r.answered)) fail("no reader answered: nothing to measure, and nothing written");
writeFileSync(resolve(import.meta.dirname, "../..", AZURE_SCANS_RECORD), `${JSON.stringify(record, null, 2)}\n`);
const through = record.rows.filter((r) => r.let_through), held = record.rows.filter((r) => r.answered && !r.let_through).length;
console.log(`Let through ${through.length}, of which wrong ${through.filter((r) => r.wrong_fields.length).length}; held for a person ${held}. Cost: ${(record.cost_usd_micros / 1e6).toFixed(4)} USD (limit ${maxUsd}). ${record.fit ? "This way may read a scan." : `It may NOT read a scan by itself: ${scansUnfit(record.rows, record.stopped)}.`} Written to ${AZURE_SCANS_RECORD}.`);
