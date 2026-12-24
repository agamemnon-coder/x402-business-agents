// Who a filed proposal pays and which agent filed it, for its proposal.created row (24 Dec 2026). Sentinel Guard reads
// that row (src/guard/events.ts): without a supplier in it, "paid soon after its bank details changed" never matched a
// real payment. Read from the terms, never written into them: what a passkey signs, and its hash, stay as they are.

import type { Json } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../db/open.js";
import type { Terms } from "../lib/terms.js";
import type { Origin } from "../provenance/origin.js";
import { BATCH_KIND } from "./batchLines.js";
import { supplierPaymentEur } from "./fourEyes.js";
import { payeeNamesOf } from "./payeeNames.js";

/** Proposals that name a supplier and pay nobody: a change to the supplier itself, or to the rules. */
const PAYS_NOBODY: ReadonlySet<string> = new Set(["policy_change", "payee_change", "payee_add"]);

/**
 * The row's own keys: `payees` (each supplier the terms or a batch's lines name), `eur` (what one payment takes out in
 * euros; null when its terms do not say) and `agent` (only when an agent's run or an outside agent filed it: a person's
 * click runs as the role "treasury", and must not count as an agent's speed). Empty for what pays nobody.
 */
export function proposalParties(db: DB, terms: Terms, createdBy: string, origin: Origin | null): Record<string, Json> {
  const agent = origin?.actor === "agent" ? origin.agent : createdBy.startsWith("ext:") ? createdBy : null;
  const t = terms as Record<string, unknown>, kind = String(terms.kind);
  const pays = !PAYS_NOBODY.has(kind) && !(kind === "mcp_firewall_call" && t.action !== "money_out");
  const payees = pays ? payeeNamesOf(db, terms) : [];
  return {
    ...(payees.length ? { payees } : {}),
    ...(payees.length && kind !== BATCH_KIND ? { eur: supplierPaymentEur(JSON.stringify(terms)) } : {}),
    ...(agent ? { agent } : {}),
  };
}
