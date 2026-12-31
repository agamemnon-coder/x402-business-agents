// Which supplier a signature was about, for the security log, without its name: a short mark that is the same each time for one supplier
// of one company, and another at another company. With it somebody who reads the log can see that a new account and the payment to it are
// one supplier's (infra/azure/services/sentinel.md). It is no secret: who guesses the name and knows the company's id can check the guess.
import { sha256Hex } from "./crypto.js";
import { payeeKey, unnamedPayee } from "../../src/guard/types.js";

/** As many as fit in one text of the log (src/lib/securityEvents.ts cuts at 120): a batch may name more, and the rest is then not in it. */
const MOST = 8;

export async function payeeMarks(tenantId: string, names: readonly string[]): Promise<{ payees?: string }> {
  const keys = [...new Set(names.flatMap((n) => payeeKey(n) ?? unnamedPayee(n) ?? []))].slice(0, MOST);
  if (!keys.length) return {};
  return { payees: (await Promise.all(keys.map(async (k) => `s_${(await sha256Hex(`${tenantId}|${k}`)).slice(0, 12)}`))).join(" ") };
}
