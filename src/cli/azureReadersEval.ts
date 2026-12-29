// The Azure readers' evaluation (src/evals/azureReaders.ts), a person's own run:
//   AZURE_READERS='{...}' npx tsx src/cli/azureReadersEval.ts                       what it would cost, and nothing is asked
//   AZURE_READERS='{...}' npx tsx src/cli/azureReadersEval.ts --yes --max-usd 2     asks Azure, and writes docs/evals/azure-readers.json
// It spends real money on the owner's Azure subscription: at most --max-usd, which has no default. The token comes from
// the signed-in Azure CLI (az login), never from a key. Made-up bills only. After it, the readers in the record's "fit"
// may go into src/azure/evaluated.ts. A deployment that upgrades by itself, or is another model than its name, is refused first. Never part of npm test.

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TokenSource } from "../azure/http.js";
import { readerNames, tokensOf } from "../azure/readers.js";
import { azureModelId, azureSettings, type AzureSettings } from "../azure/settings.js";
import { AZURE_CASES, AZURE_RECORD, deploymentProblem, estimateUsd, runAzureEval, THINKING_TOKENS } from "../evals/azureReaders.js";
import { evalCommit } from "../evals/commit.js";

const fail = (why: string): never => { console.error(why); process.exit(2); };
const args = process.argv.slice(2);
const strange = args.filter((a, i) => a !== "--yes" && a !== "--max-usd" && args[i - 1] !== "--max-usd");
if (strange.length) fail(`unknown: ${strange.join(" ")} (--yes, --max-usd N)`);

let s: AzureSettings | null = null;
try { s = azureSettings(process.env); } catch (e) { fail((e as Error).message); }
if (!s) throw new Error(fail("AZURE_READERS names no readers (src/azure/settings.ts says how): nothing was asked"));

const cost = estimateUsd(s);
console.log(`${AZURE_CASES.length} made-up bills, each as text and as a scan, by ${readerNames(s).join(", ")}: about ${cost.usual.toFixed(2)} USD, and at most ${cost.most.toFixed(2)} USD, at the prices in the settings.${[s.openai.read, s.openai.review].some((m) => m.reasoning) ? ` "About" guesses ${THINKING_TOKENS} tokens of thinking a question.` : ""}`);
const maxUsd = args.includes("--max-usd") ? Number(args[args.indexOf("--max-usd") + 1]) : NaN;
if (!args.includes("--yes")) { console.log("Nothing was asked. To run it: --yes --max-usd N"); process.exit(0); }
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("say the most it may spend, for example --max-usd 2. Nothing was asked.");

const az = (...args: string[]): unknown => { try { return JSON.parse(execFileSync("az", [...args, "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch { return null; } };
const host = new URL(s.openai.endpoint).hostname.split(".")[0]!;
const account = (az("cognitiveservices", "account", "list", "--query", "[].{name:name,group:resourceGroup,domain:properties.customSubDomainName}") as { name: string; group: string; domain: string | null }[] | null)?.find((a) => a.domain === host);
if (!account) throw new Error(fail(`the signed-in Azure CLI does not see the resource ${host} (az login): nothing was asked`));
const wrong = [s.openai.read, s.openai.review].map((m) => deploymentProblem(m, az("cognitiveservices", "account", "deployment", "show", "--name", account.name, "--resource-group", account.group, "--deployment-name", azureModelId(m)))).filter(Boolean);
if (wrong.length) fail(`${wrong.join("; ")}. Nothing was asked.`);

/** A token from the Azure CLI, kept for ten minutes. */
const cli = (audience: string): TokenSource => {
  let had: { token: string; until: number } | null = null;
  return {
    get: async () => {
      if (!had || had.until < Date.now()) had = { token: execFileSync("az", ["account", "get-access-token", "--resource", audience, "--query", "accessToken", "-o", "tsv"], { encoding: "utf8" }).trim(), until: Date.now() + 600_000 };
      return had.token;
    },
    forget: () => { had = null; },
  };
};
const record = await runAzureEval(s, tokensOf(cli), { maxUsd, at: new Date().toISOString(), ...evalCommit([AZURE_RECORD]), log: (l) => console.log(l) });
if (!record.rows.some((r) => r.answered)) fail("no reader answered: nothing to measure, and nothing written");
writeFileSync(resolve(import.meta.dirname, "../..", AZURE_RECORD), `${JSON.stringify(record, null, 2)}\n`);
console.log(`Cost: ${(record.cost_usd_micros / 1e6).toFixed(4)} USD (limit ${maxUsd}).${record.stopped ? ` Ended early: ${record.stopped}.` : ""} May be asked: ${record.fit.join(", ") || "none"}. Written to ${AZURE_RECORD}.`);
