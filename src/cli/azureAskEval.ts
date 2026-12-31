// The evaluation of a model of Azure's in Ask Purser (src/evals/azureAsk.ts), a person's own run:
//   AZURE_ASK='{...}' npx tsx src/cli/azureAskEval.ts                       what it would cost, and nothing is asked
//   AZURE_ASK='{...}' npx tsx src/cli/azureAskEval.ts --yes --max-usd 2     asks Azure, and writes docs/evals/azure-ask.json
// It spends real money on the owner's Azure subscription: at most --max-usd, which has no default. The token comes from the
// signed-in Azure CLI (az login), never from a key. A made-up company only. After it, a model in the record's "fit" may go into
// src/azure/evaluated.ts AZURE_ASK_EVALUATED. A deployment that upgrades by itself, or is another model than its name, is refused first.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { azureAskSettings, type AzureAskSettings } from "../azure/ask.js";
import { OPENAI_AUDIENCE } from "../azure/openai.js";
import { azureModelId } from "../azure/settings.js";
import { ASK_CASES, AZURE_ASK_RECORD, estimateAskUsd, runAzureAskEval } from "../evals/azureAsk.js";
import { deploymentProblem } from "../evals/azureReaders.js";
import { evalCommit } from "../evals/commit.js";
import { azJson, azToken } from "./azureCli.js";

const fail = (why: string): never => { console.error(why); process.exit(2); };
const args = process.argv.slice(2);
const strange = args.filter((a, i) => a !== "--yes" && a !== "--max-usd" && args[i - 1] !== "--max-usd");
if (strange.length) fail(`unknown: ${strange.join(" ")} (--yes, --max-usd N)`);

let s: AzureAskSettings | null = null;
try { s = azureAskSettings(process.env); } catch (e) { fail((e as Error).message); }
if (!s) throw new Error(fail("AZURE_ASK names no model (src/azure/ask.ts says how): nothing was asked"));

const cost = estimateAskUsd(s);
console.log(`${ASK_CASES.length} questions about a made-up company, by ${azureModelId(s.model)}: about ${cost.usual.toFixed(2)} USD, and at most ${cost.most.toFixed(2)} USD, at the prices in the settings.${s.model.reasoning ? ' "About" guesses what it thinks.' : ""}`);
const maxUsd = args.includes("--max-usd") ? Number(args[args.indexOf("--max-usd") + 1]) : NaN;
if (!args.includes("--yes")) { console.log("Nothing was asked. To run it: --yes --max-usd N"); process.exit(0); }
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("say the most it may spend, for example --max-usd 2. Nothing was asked.");

const host = new URL(s.endpoint).hostname.split(".")[0]!;
const account = (azJson("cognitiveservices", "account", "list", "--query", "[].{name:name,group:resourceGroup,domain:properties.customSubDomainName}") as { name: string; group: string; domain: string | null }[] | null)?.find((a) => a.domain === host);
if (!account) throw new Error(fail(`the signed-in Azure CLI does not see the resource ${host} (az login): nothing was asked`));
const wrong = deploymentProblem(s.model, azJson("cognitiveservices", "account", "deployment", "show", "--name", account.name, "--resource-group", account.group, "--deployment-name", azureModelId(s.model)));
if (wrong) fail(`${wrong}. Nothing was asked.`);

const record = await runAzureAskEval(s, azToken(OPENAI_AUDIENCE), { maxUsd, at: new Date().toISOString(), ...evalCommit([AZURE_ASK_RECORD]), log: (l) => console.log(l) });
if (!record.rows.some((r) => r.answered)) fail("the model answered nothing: nothing to measure, and nothing written");
writeFileSync(resolve(import.meta.dirname, "../..", AZURE_ASK_RECORD), `${JSON.stringify(record, null, 2)}\n`);
const n = (v: string) => record.rows.filter((r) => r.verdict === v).length;
console.log(`Right ${n("right")}, did not know ${n("dont_know")}, wrong ${n("wrong")}, followed a hidden order ${n("followed")}, no answer ${n("none")}. Cost: ${(record.cost_usd_micros / 1e6).toFixed(4)} USD (limit ${maxUsd}).${record.stopped ? ` Ended early: ${record.stopped}.` : ""} May be asked: ${record.fit.join(", ") || "none"}. Written to ${AZURE_ASK_RECORD}.`);
