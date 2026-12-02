// One payment's terms as the payment rules read them, whichever rail filed it (2 Dec). The second key
// (src/policy/secondKey.ts), the unusual amount (src/policy/usualAmount.ts) and the payee's paid history read every kind
// that pays a supplier one payment through this, so a bank file or a firewall call asks what an invoice payment of the
// same money asks. A leaf module (types only): secondKey, fourEyes and usualAmount import each other.

import type { PaymentTerms } from "./secondKey.js";

/**
 * The kinds that pay a supplier one payment, whatever the rail: an invoice payment and a supplier payment (Airwallex), a
 * bank file payment (src/payouts/bankFile.ts, 2 Dec: it asked less than the CFO's policy asked of the same money), and a
 * call the MCP approval firewall holds as a payment (src/mcpFirewall/firewall.ts, action money_out). The second key,
 * the unusual amount (src/policy/usualAmount.ts) and the payee's history read each of them as one payment (paymentOf).
 */
export const PAYMENT_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "mcp_firewall_call"]);

/**
 * One payment's terms as the payment rules read them (vendor, beneficiary, amount, currency, bank details), whichever
 * kind filed it; null for anything that is no payment (a firewall call that changes a payee). The signed fields stay as
 * they are (two_people included); only the payee's and the account's names are read where the kind keeps them:
 *   bank_file_payment  the creditor on file (beneficiary_id, iban_last4, bic), so a bank file and an invoice payment to
 *                      the same beneficiary are one payee;
 *   mcp_firewall_call  the payee fields the call names, on the upstream they were sent to: an upstream's payee is its own.
 */
export function paymentOf(kind: string, terms: Record<string, unknown>): (PaymentTerms & Record<string, unknown>) | null {
  if (kind === "invoice_payment" || kind === "supplier_payment") return { ...terms, kind };
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (kind === "bank_file_payment") {
    const c = (terms.creditor ?? {}) as Record<string, unknown>;
    return { ...terms, kind, beneficiary_id: str(c.beneficiary_id), iban_last4: str(c.iban_last4), bic: str(c.bic) };
  }
  if (kind === "mcp_firewall_call") {
    if (terms.action !== "money_out") return null;
    return { ...terms, kind, vendor: `mcp:${String(terms.upstream_sha256 ?? "")}:${String(terms.payee ?? "")}`, beneficiary_id: undefined, iban_last4: undefined, bic: undefined };
  }
  return null;
}
