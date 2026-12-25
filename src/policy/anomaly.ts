// The anomaly hold (governance, 26 Nov: "people approve what is sensitive"). A supplier payment far outside what its payee
// normally receives goes to the CFO, even within the limit the agent may pay alone up to. CFO policy (src/policy/rules.ts),
// changed only through a policy change approved with Face ID, loosening judged by src/policy/loosens.ts:
//   approval.anomaly_multiple   more than this many times the median of the payee's last paid invoices (default 3; off)
//   approval.anomaly_history    the median is over the payee's last this many paid invoices (default 5)
//   approval.anomaly_first_eur  a first payment to a payee above this many euros (default EUR 250.00 since 30 Nov; off)
//   approval.anomaly_new_payee_eur  a payment above this many euros to a payee first paid less than NEW_PAYEE_DAYS ago
//                               (default EUR 1,000.00 since 30 Nov; off)
// Secure defaults (30 Nov, security review findings 2 and 4): a payee with little history is exactly where the median
// says nothing, so the first-payment and new-payee rules are on by default; and the median is measured against where a
// rising run started (src/policy/usualAmount.ts usualBaseline), so just-under-the-multiple payments cannot move it.
// What this adds to the Checker's unusual_amount (src/ap/checkerCore.ts, invoices received, fixed factors): it reads
// what was actually PAID (executed payments, as the second key's new-payee rule does: src/policy/secondKey.ts), its
// thresholds are the CFO's, it covers a payee's first payment, and it is enforced where code approves a payment alone
// (approveWithinLimit, src/policy/approvals.ts), whichever path filed it. It holds nothing the CFO signs.

import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { supplierPaymentEur } from "./fourEyes.js";
import { policyValue } from "./rules.js";
import { NEW_PAYEE_DAYS, paidBefore, samePayee, sameSupplierAs, type Paid, type PaymentTerms } from "./secondKey.js";
import { USUAL_WINDOW_DAYS, usualBaseline } from "./usualAmount.js";
import { plainCents } from "./withinLimit.js";

export const ANOMALY_HELD = "payment.anomaly_held";
/**
 * The anomaly's score beside the hold (Sentinel Guard's anomaly-score detector, src/guard/detectors.ts): a proposal id,
 * the agent, the rule codes that fired and a score in [0, 1]. Ids and codes only, never the payee's name or an amount.
 * Today the score is the rules' (anomalyScore below); the fraud-defense model, when it is merged, writes its own score
 * into the same event.
 */
export const ANOMALY_SCORED = "anomaly.scored";
export type AnomalyCode = "first_payment" | "new_payee" | "unusual_amount" | "amount_unreadable";

/** The rule codes of anomalyReasonsFrom's words (one per reason, in order). */
export function anomalyCodes(reasons: readonly string[]): AnomalyCode[] {
  return reasons.map((r) => (r === "amount unreadable" ? "amount_unreadable" : r.startsWith("first payment") ? "first_payment" : r.startsWith("new payee") ? "new_payee" : "unusual_amount"));
}

/** The rules' score: 0 when none fired; 0.8 for one rule; 0.9 for two or more; 0.95 for an amount that cannot be read. */
export function anomalyScore(codes: readonly AnomalyCode[]): number {
  if (!codes.length) return 0;
  if (codes.includes("amount_unreadable")) return 0.95;
  return codes.length > 1 ? 0.9 : 0.8;
}

/** The thresholds in force (the rules' fallbacks are the defaults): a multiple (null: off), how many paid invoices, a first-payment amount in cents (null: off). */
export function anomalyThresholds(db: DB): AnomalyThresholds {
  return anomalyThresholdsFrom((key) => policyValue(db, key));
}
export interface AnomalyThresholds { multiple: number | null; history: number; firstEurCents: number | null; newPayeeEurCents: number | null }

/** The thresholds from any policy lookup: the one in force, or one proposed (the policy simulator, src/policy/simulate.ts). */
export function anomalyThresholdsFrom(value: (key: string) => string): AnomalyThresholds {
  const m = Number(value("approval.anomaly_multiple"));
  const h = Number(value("approval.anomaly_history"));
  return { multiple: m >= 2 ? m : null, history: h >= 1 ? h : 5, firstEurCents: plainCents(value("approval.anomaly_first_eur")) || null, newPayeeEurCents: plainCents(value("approval.anomaly_new_payee_eur")) || null };
}

/**
 * Why a supplier payment is unusual for its payee, in words; empty when it is not (or the rule is off). The payee's
 * history is its executed payments (by beneficiary, else by vendor); the payment itself is not executed yet.
 */
export function anomalyReasons(db: DB, p: { kind: string; terms_json: string }, now = new Date()): string[] {
  return anomalyReasonsFrom(anomalyThresholds(db), p, paidBefore(db), now);
}

/**
 * The same rule over given thresholds and a given history of paid payments (oldest first): pure. The simulator replays a
 * past payment with the history as it stood then (src/policy/simulate.ts).
 */
export function anomalyReasonsFrom(th: AnomalyThresholds, p: { kind: string; terms_json: string }, paid: Paid[], now?: Date): string[] {
  const t = JSON.parse(p.terms_json) as PaymentTerms & { beneficiary_name?: string };
  const amount = plainCents(String(t.amount));
  // Not a plain amount: no history can explain it.
  if (amount === null) return ["amount unreadable"];
  const mine = paid.filter((x) => samePayee(x, t));
  const who = t.beneficiary_name || t.vendor;
  const out: string[] = [];
  if (!mine.length && th.firstEurCents) {
    const eur = supplierPaymentEur(p.terms_json);
    // No euro value in the terms counts as over, as four eyes does.
    if (eur === null || plainCents(eur)! > th.firstEurCents) out.push(`first payment to ${who} above EUR ${fromCents(th.firstEurCents)}`);
  }
  // A new payee (first paid less than NEW_PAYEE_DAYS ago, on Purser's clock): above the CFO's amount, a person signs.
  const first = mine[0]?.first_at;
  if (mine.length && th.newPayeeEurCents && now && first && now.getTime() - Date.parse(first) < NEW_PAYEE_DAYS * 86_400_000) {
    const eur = supplierPaymentEur(p.terms_json);
    if (eur === null || plainCents(eur)! > th.newPayeeEurCents) out.push(`new payee (first paid less than ${NEW_PAYEE_DAYS} days ago) above EUR ${fromCents(th.newPayeeEurCents)}`);
  }
  // Twice the median, so no half cent is rounded away; against where a rising run started, once three were paid before
  // the current window (usualBaseline). The payee's own history, then the supplier's under every id: only ever stricter.
  const unusual = (history: Paid[]): string | null => {
    const same = history.filter((x) => x.currency === t.currency).map((x) => ({ cents: plainCents(String(x.amount)), at: x.first_at })).filter((c): c is { cents: number; at: string } => c.cents !== null);
    const base = th.multiple ? usualBaseline(same, { last: th.history, min: 1 }) : null;
    const older = base && now ? usualBaseline(same.filter((x) => Date.parse(x.at) < now.getTime() - USUAL_WINDOW_DAYS * 86_400_000), { last: th.history, min: 3 }) : null;
    const usual = base && older && older.med2 < base.med2 ? older : base;
    return th.multiple && usual && 2 * amount > th.multiple * usual.med2 ? `unusual amount: over ${th.multiple}x ${who}'s median of ${t.currency} ${fromCents(usual.med2 >> 1)} (last ${usual.of} paid${usual === older ? ` before the last ${USUAL_WINDOW_DAYS} days` : ""})` : null;
  };
  const odd = unusual(mine) ?? unusual(paid.filter(sameSupplierAs(t)));
  if (odd) out.push(odd);
  return out;
}
