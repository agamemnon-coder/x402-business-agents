// What the two evaluations on Azure ask of the signed-in Azure CLI (./azureReadersEval.ts, ./azureAskEval.ts): a fact as JSON, or a token.
import { execFileSync } from "node:child_process";
import type { TokenSource } from "../azure/http.js";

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
