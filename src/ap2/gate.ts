// The execution guard's question about AP2 mandate chains (src/policy/approvals.ts beginExecution, inside its write
// lock): with the company's approval.mandate_chain on, a payment runs only when its chain verifies (./ledger.ts
// mandateChainRefusal, registered through ./hook.ts). Off (the default), or a kind that pays no supplier (a policy
// change, the emergency stop): nothing asked. On where the chain's code is not loaded (Purser Cloud's engine): refused,
// fail closed, never passed. Only SQL and the hook here, so the engine's bundle stays as it was.

import type { DB } from "../db/open.js";
import { PAYMENT_KINDS } from "../policy/paymentOf.js";
import { ap2Hook } from "./hook.js";
import { MANDATE_CHAIN_KEY } from "./setting.js";

/** How every refusal for want of a verifying mandate chain begins. */
export const MANDATE_CHAIN_REFUSED = "mandate chain";

export function mandateChainRequired(db: DB): boolean {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(MANDATE_CHAIN_KEY) as { value: string } | undefined)?.value === "on"; } catch { return false; }
}

/** Why the payment may not run for want of its mandate chain, or null (not required, not a payment, or it verifies). */
export function mandateChainGate(db: DB, proposalId: string, kind: string, now: Date): string | null {
  if (!PAYMENT_KINDS.has(kind) || !mandateChainRequired(db)) return null;
  if (!ap2Hook.refusal) return `${MANDATE_CHAIN_REFUSED}: the company requires an AP2 mandate chain for every payment, and the code that checks one is not loaded here; refused, fail closed`;
  const why = ap2Hook.refusal(db as never, proposalId, now);
  return why ? `${MANDATE_CHAIN_REFUSED}: ${why}` : null;
}
