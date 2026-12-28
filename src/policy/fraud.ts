// Invoice fraud (business email compromise), tier 3 item 7. Code decides, from the ledger: an invoice whose bank
// details differ from the allowlisted ones, whose vendor only looks like an allowlisted name, or whose account
// holder is someone else is blocked before Airwallex is called. Opus may explain the finding; it cannot clear it.
// Nothing in the agents can change an allowlisted beneficiary: a person verifies with the supplier, out of band.

import { bicsPrinted } from "../ap/bic.js";
import { accountMark } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { ibanSha, type Invoice } from "../agents/invoice.js";

export { editDistance, skeleton, type FraudFinding } from "./fraudCore.js";
import { assessAgainst, type Beneficiary, type FraudFinding } from "./fraudCore.js";

/**
 * The BIC on file for exactly this IBAN, for an invoice that prints none; "" when nothing, or more than one, is on file for it,
 * or when the text prints a BIC after all (then a person looks). It says nothing about who asks to be paid: assessInvoice does.
 */
export function bicOnFile(db: DB, iban: string, text: string): string {
  if (!iban || bicsPrinted(text).length) return "";
  const mark = accountMark(db, ibanSha(iban));
  const bics = [...new Set((db.prepare("SELECT bic FROM beneficiaries WHERE currency = 'EUR' AND status = 'ACTIVE' AND iban_sha256 = ?").all(mark) as { bic: string }[]).map((r) => r.bic).filter(Boolean))];
  return bics.length === 1 ? bics[0]! : "";
}

/** Everything the code can tell about an invoice's payee, from the ledger's allowlist and the document itself. */
export function assessInvoice(db: DB, inv: Invoice, text: string): FraudFinding {
  const all = db.prepare("SELECT beneficiary_id, name, iban_last4, iban_sha256, bic FROM beneficiaries WHERE currency = 'EUR' AND status = 'ACTIVE' ORDER BY name").all() as Beneficiary[];
  return assessAgainst(all, inv, text, accountMark(db, ibanSha(inv.iban)));
}
