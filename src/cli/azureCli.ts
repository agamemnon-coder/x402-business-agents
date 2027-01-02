// What the two evaluations on Azure ask of the signed-in Azure CLI (./azureReadersEval.ts, ./azureAskEval.ts): a fact as JSON, or a token.
import { execFileSync } from "node:child_process";
import type { TokenSource } from "../azure/http.js";
import { azureModelId, type AzureModel } from "../azure/settings.js";
import { deploymentProblem } from "../evals/azureReaders.js";

/** The CLI's answer, or null when it gives none. */
export const azJson = (...args: string[]): unknown => { try { return JSON.parse(execFileSync("az", [...args, "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch { return null; } };
/** A token from the Azure CLI, kept for ten minutes. */
export const azToken = (audience: string): TokenSource => {
  let had: { token: string; until: number } | null = null;
  return {
    get: async () => {
      if (!had || had.until < Date.now()) had = { token: execFileSync("az", ["account", "get-access-token", "--resource", audience, "--query", "accessToken", "-o", "tsv"], { encoding: "utf8" }).trim(), until: Date.now() + 600_000 };
      return had.token;
    },
    forget: () => { had = null; },
  };
};
/** Why what is deployed is not what the settings name, or upgrades by itself, in one sentence; null when it may be measured. */
export function deploymentsWrong(endpoint: string, models: readonly AzureModel[]): string | null {
  const host = new URL(endpoint).hostname.split(".")[0]!;
  const account = (azJson("cognitiveservices", "account", "list", "--query", "[].{name:name,group:resourceGroup,domain:properties.customSubDomainName}") as { name: string; group: string; domain: string | null }[] | null)?.find((a) => a.domain === host);
  if (!account) return `The signed-in Azure CLI does not see the resource ${host} (az login).`;
  const wrong = models.map((m) => deploymentProblem(m, azJson("cognitiveservices", "account", "deployment", "show", "--name", account.name, "--resource-group", account.group, "--deployment-name", azureModelId(m)))).filter(Boolean);
  return wrong.length ? `${wrong.join("; ")}.` : null;
}
