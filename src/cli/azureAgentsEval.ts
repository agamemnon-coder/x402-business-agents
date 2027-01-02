// The evaluation of a model of Azure's as the three agents (src/evals/azureAgents.ts), a person's own run:
//   AZURE_READERS='{...}' npx tsx src/cli/azureAgentsEval.ts                       what it would cost, and nothing is asked
//   AZURE_READERS='{...}' npx tsx src/cli/azureAgentsEval.ts --yes --max-usd 8     asks Azure, and writes docs/evals/azure-agents.json
// It spends real money on the owner's Azure subscription: at most --max-usd, which has no default. The token comes from the
// signed-in Azure CLI (az login), never from a key. Made-up invoices only. After it, a model that is fit may go on the list for
// the agents in src/azure/evaluated.ts. A deployment that upgrades by itself, or is another model than its name, is refused first.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { byPrice } from "../azure/agents.js";
import { OPENAI_AUDIENCE } from "../azure/openai.js";
import { azureModelId, azureSettings, type AzureSettings } from "../azure/settings.js";
import { agentsUnfit, AZURE_AGENTS_RECORD, estimateAgentsUsd, runAgentsEval } from "../evals/azureAgents.js";
import { evalCommit } from "../evals/commit.js";
import { azToken, deploymentsWrong } from "./azureCli.js";

const fail = (why: string): never => { console.error(why); process.exit(2); };
const args = process.argv.slice(2);
const strange = args.filter((a, i) => a !== "--yes" && a !== "--max-usd" && args[i - 1] !== "--max-usd");
if (strange.length) fail(`unknown: ${strange.join(" ")} (--yes, --max-usd N)`);

let s: AzureSettings | null = null;
try { s = azureSettings(process.env); } catch (e) { fail((e as Error).message); }
if (!s) throw new Error(fail("AZURE_READERS names no readers (src/azure/settings.ts says how): nothing was asked"));

const cost = estimateAgentsUsd(s), [one, two] = byPrice(s).map(azureModelId);
console.log(`${cost.cases} made-up cases for the Checker, the Coder and the Payer, first by ${one}, and by ${two} only if that one is not fit: about ${cost.first.toFixed(2)} USD for the first alone, for both about ${cost.both.toFixed(2)} USD, and at most ${cost.most.toFixed(2)} USD, at the prices in the settings. "About" is reckoned from the length of the questions, not measured.`);
const maxUsd = args.includes("--max-usd") ? Number(args[args.indexOf("--max-usd") + 1]) : NaN;
if (!args.includes("--yes")) { console.log("Nothing was asked. To run it: --yes --max-usd N"); process.exit(0); }
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("say the most it may spend, for example --max-usd 8. Nothing was asked.");
const wrong = deploymentsWrong(s.openai.endpoint, byPrice(s));
if (wrong) fail(`${wrong} Nothing was asked.`);

const record = await runAgentsEval(s, azToken(OPENAI_AUDIENCE), { maxUsd, at: new Date().toISOString(), ...evalCommit([AZURE_AGENTS_RECORD]), log: (l) => console.log(l) });
if (!record.rows.some((r) => r.raw !== null)) fail(`the model answered nothing${record.stopped ? ` (${record.stopped})` : ""}: nothing to measure, and nothing written`);
writeFileSync(resolve(import.meta.dirname, "../..", AZURE_AGENTS_RECORD), `${JSON.stringify(record, null, 2)}\n`);
for (const m of new Set(record.rows.map((r) => r.model))) console.log(`${m}: ${record.fit.includes(m) ? "fit as each of the three" : `NOT fit: ${record.stopped ?? agentsUnfit(m, record.rows)}`}`);
console.log(`Cost: ${(record.cost_usd_micros / 1e6).toFixed(4)} USD (limit ${maxUsd}). Written to ${AZURE_AGENTS_RECORD}.`);
