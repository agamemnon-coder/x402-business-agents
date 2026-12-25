// Browser-confirmed approvals (Secure Payment Confirmation, src/passkey/spc.ts): the CFO's rule "payments above this
// amount must be approved in the browser's own payment confirmation". Above it, a passkey signature counts for a payment
// only when the browser itself showed the payee and the amount (clientDataJSON type "payment.get", its payee and total
// equal to the signed terms'); a plain passkey signature ("webauthn.get"), which a modified page could have asked for
// while showing another proposal, is refused: when it arrives (src/passkey/process.ts) and again by the execution guard
// before any money moves (src/policy/signedApproval.ts).
//
//   approval.browser_confirmed_eur  an amount in EUR; empty (the default): off. Off by default because Safari and Firefox
//                                   do not implement SPC (nor any browser on iOS): a CFO who sets it approves large
//                                   payments in Chrome or Edge, on a computer or an Android phone.
//
// Which proposals it covers: a payment to one payee (invoice, supplier, bank file, a payment the MCP approval firewall
// holds) and a batch of them, by what leaves in euros as four eyes reads it (src/policy/fourEyes.ts); an amount the terms
// state in no euro value counts as above. A batch in more than one currency cannot be shown as one total, so above the
// amount it cannot be approved at all (split it). Anything else (a policy change, an FX conversion between the company's
// own balances, a card's limit) pays no outside payee and is not covered. CFO policy: lower or on tightens; higher or off
// loosens (src/policy/loosens.ts).

import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { supplierPaymentEur } from "./fourEyes.js";
import { policyValue } from "./rules.js";
import { hasCountingLeg, pqLargeAbove, pqRequired } from "../passkey/pqLegGuard.js";
import { PQ_LARGE_KEY, PQ_REQUIRED_KEY } from "./pqPolicyRule.js";

export const BROWSER_CONFIRMED_KEY = "approval.browser_confirmed_eur";

const MONEY = /^\d+\.\d{2}$/;

/** One payment's outflow in euro cents as the threshold reads it; null when its terms state no euro value. */
function paymentEurCents(kind: string, terms: Record<string, unknown>): number | null {
  if (kind === "invoice_payment" || kind === "supplier_payment") {
    const eur = supplierPaymentEur(JSON.stringify(terms));
    if (eur !== null) return toCents(eur);
    return kind === "invoice_payment" && typeof terms.amount === "string" && MONEY.test(terms.amount) ? toCents(terms.amount) : null;
  }
  if (kind === "bank_file_payment") return terms.currency === "EUR" && typeof terms.amount === "string" && MONEY.test(terms.amount) ? toCents(terms.amount) : null;
  if (kind === "mcp_firewall_call") return terms.action === "money_out" && terms.currency === "EUR" && typeof terms.amount === "string" && MONEY.test(terms.amount) ? toCents(terms.amount) : null;
  return null;
}

const PAYMENT = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", "mcp_firewall_call"]);

/**
 * Whether a passkey approval of this proposal must be browser-confirmed (SPC) under the company's rule. Read from the
 * signed terms (the kind inside them, not the column beside them). `value`: the policy to read the amount from.
 */
export function browserConfirmRequired(db: DB, p: { kind: string; terms_json: string }, value: (key: string) => string = (key) => policyValue(db, key)): boolean {
  const v = value(BROWSER_CONFIRMED_KEY);
  if (v === "" || !MONEY.test(v)) return false;
  const threshold = toCents(v);
  let t: Record<string, unknown>;
  try {
    t = JSON.parse(p.terms_json) as Record<string, unknown>;
  } catch {
    return true; // unreadable terms: as if above (nothing approves them anyway)
  }
  const kind = typeof t.kind === "string" ? t.kind : p.kind;
  if (kind === "mcp_firewall_call" && t.action !== "money_out") return false;
  if (PAYMENT.has(kind)) {
    const c = paymentEurCents(kind, t);
    return c === null || c > threshold;
  }
  if (kind === "payment_batch") {
    let sum = 0;
    for (const l of Array.isArray(t.lines) ? (t.lines as { kind?: unknown; terms?: unknown }[]) : []) {
      const c = typeof l?.kind === "string" && l.terms && typeof l.terms === "object" ? paymentEurCents(l.kind, l.terms as Record<string, unknown>) : null;
      if (c === null) return true;
      sum += c;
    }
    return sum > threshold;
  }
  return false;
}

/** The words of a refusal of a passkey approval the browser did not confirm, above the company's amount. */
export function notBrowserConfirmed(db: DB): string {
  return `the company requires payments above EUR ${policyValue(db, BROWSER_CONFIRMED_KEY)} to be approved in the browser's own payment confirmation (Secure Payment Confirmation, ${BROWSER_CONFIRMED_KEY}), and this passkey signature was not: approve it in Chrome or Edge, on a computer or an Android phone`;
}

/**
 * The failure code of the one combination nothing can sign (integration, 4 Dec 2026): above approval.browser_confirmed_eur
 * a payment needs the browser's own payment dialog (SPC), and in a company with a post-quantum leg (pqRequired) every
 * approval needs that leg, whose worker key unlocks only with the passkey's PRF output, which SPC's payment dialog never
 * returns. Both on would leave nothing able to approve above the amount, so the combination is refused where either is
 * written; neither check is ever skipped at the guard.
 */
export const BROWSER_CONFIRMED_WITH_PQ_LEG = "browser_confirmed_with_pq_leg";

/** Why approval.browser_confirmed_eur may not be set to `to` in this company, or null. */
export function browserConfirmedRefusal(db: DB, to: string): string | null {
  if (to.trim() === "" || (!pqRequired(db) && pqLargeAbove(db) === null)) return null;
  return `${BROWSER_CONFIRMED_WITH_PQ_LEG}: this company approves with a post-quantum leg, which signs only through the passkey's own ceremony (with its PRF), never through the browser's payment dialog; requiring the browser's confirmation above ${to} EUR would leave nothing able to approve those payments, so it is refused`;
}

/** Why these changes may not switch a post-quantum requirement on while the browser's confirmation is (or would be) required, or null. */
export function pqRuleWithBrowserConfirmedRefusal(db: DB, changes: readonly { key: string; to: string }[]): string | null {
  const v = (changes.find((c) => c.key === BROWSER_CONFIRMED_KEY)?.to ?? policyValue(db, BROWSER_CONFIRMED_KEY)).trim();
  const on = changes.find((c) => (c.key === PQ_REQUIRED_KEY && c.to === "on") || (c.key === PQ_LARGE_KEY && c.to.trim() !== ""));
  if (v === "" || !on || !hasCountingLeg(db)) return null;
  return `${BROWSER_CONFIRMED_WITH_PQ_LEG}: this company requires the browser's own payment confirmation above ${v} EUR (${BROWSER_CONFIRMED_KEY}), which cannot carry a post-quantum leg's signature; with ${on.key} on as well nothing could approve those payments, so turn that setting off first`;
}

/** Why a first post-quantum leg may not be bound while the browser's confirmation is required, or null. */
export function pqLegWithBrowserConfirmedRefusal(db: DB): string | null {
  const v = policyValue(db, BROWSER_CONFIRMED_KEY);
  if (v === "" || pqRequired(db)) return null;
  return `${BROWSER_CONFIRMED_WITH_PQ_LEG}: this company requires the browser's own payment confirmation above ${v} EUR (${BROWSER_CONFIRMED_KEY}), which cannot carry a post-quantum leg's signature; turn that setting off before binding a post-quantum key`;
}
