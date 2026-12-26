// A company-wide cap on what code pays alone (security review, 30 November, finding 3). The split check adds up what code
// approved alone per payee (src/policy/approvals.ts aloneToPayee), and velocity limits (src/policy/velocity.ts) watch the
// metal and card rails only; so an agent could pay many payees, each within the CFO's limit to pay alone, as fast as it
// liked, by bank payout. Here every supplier payment code would approve alone also counts against totals across ALL
// payees, on Purser's own clock (when code approved each one), in the limit's currency:
//   ap.alone_hour_eur    at most this much approved alone in any hour (empty: 2x the limit to pay alone)
//   ap.alone_day_eur     at most this much approved alone in any 24 hours (empty: 3x the limit to pay alone)
//   ap.alone_hour_count  at most this many payments approved alone in any hour: the bank payouts' velocity (default 5)
// Over any of them the payment is not approved alone: it goes to the CFO with the reason (approveWithinLimit), and the
// hold is recorded (payment.alone_cap_held). CFO policy: raising or removing a cap loosens (src/policy/loosens.ts).
// Where the bank is reached through the gateway (useGatewayAloneCap), its own ceiling for a payment without a signature
// stands beside these, whatever limit the CFO signed (gatewayAloneRefusal): above it the gateway would refuse the call.
// A payment approved alone that may still move money counts: approved, executing, executed or failed (as the split check).

import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { policyValue } from "./rules.js";
import { POLICY_METHOD } from "./signedApproval.js";
import { ALONE_DAY, ALONE_MAX, plainCents } from "./withinLimit.js";

export const ALONE_HOUR_KEY = "ap.alone_hour_eur";
export const ALONE_DAY_KEY = "ap.alone_day_eur";
export const ALONE_COUNT_KEY = "ap.alone_hour_count";
/** The defaults, as multiples of the limit to pay alone, and the count. */
export const ALONE_HOUR_MULTIPLE = 2;
export const ALONE_DAY_MULTIPLE = 3;
export const ALONE_COUNT_DEFAULT = "5";
/** The audit row of a payment the caps sent to the CFO. */
export const ALONE_CAP_HELD = "payment.alone_cap_held";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface AloneCaps { hourCents: number; dayCents: number; hourCount: number }

/** The caps in force for a limit to pay alone: the CFO's values, else the defaults derived from the limit. */
export function aloneCaps(db: DB, limit: { amount: string }): AloneCaps {
  const base = plainCents(limit.amount) ?? 0;
  const money = (key: string, multiple: number) => plainCents(policyValue(db, key)) ?? multiple * base;
  const count = Number(policyValue(db, ALONE_COUNT_KEY));
  return { hourCents: money(ALONE_HOUR_KEY, ALONE_HOUR_MULTIPLE), dayCents: money(ALONE_DAY_KEY, ALONE_DAY_MULTIPLE), hourCount: Number.isInteger(count) && count >= 1 ? count : Number(ALONE_COUNT_DEFAULT) };
}

/** What code approved alone across all payees in the currency, in (now - span, now], this payment aside. */
function approvedAlone(db: DB, self: string, currency: string, span: number, now: Date): { cents: number; count: number } {
  const rows = db.prepare(`SELECT p.terms_json FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id
    WHERE a.method = ? AND a.decision = 'APPROVED' AND a.created_at > ? AND a.created_at <= ? AND p.proposal_id != ?
      AND p.kind IN ('invoice_payment', 'supplier_payment') AND p.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED')`)
    .all(POLICY_METHOD, new Date(now.getTime() - span).toISOString(), now.toISOString(), self) as { terms_json: string }[];
  let cents = 0, count = 0;
  for (const r of rows) {
    let t: { amount?: unknown; currency?: unknown };
    try { t = JSON.parse(r.terms_json) as typeof t; } catch { continue; }
    count++;
    if (t.currency === currency) cents += plainCents(String(t.amount)) ?? 0;
  }
  return { cents, count };
}

/**
 * Why this payment may not be approved alone under the company-wide caps, in words; null when it may. `amount` is in
 * the limit's currency (approveWithinLimit has checked that already).
 */
export function aloneCapRefusal(db: DB, a: { proposalId: string; amount: string; limit: { currency: string; amount: string } }, now: Date): string | null {
  const caps = aloneCaps(db, a.limit);
  const cents = plainCents(a.amount) ?? 0;
  const cur = a.limit.currency;
  const hour = approvedAlone(db, a.proposalId, cur, HOUR, now);
  if (hour.count + 1 > caps.hourCount) return `${hour.count + 1} payments approved alone within an hour, the company's limit is ${caps.hourCount} (bank payout velocity): the CFO signs it`;
  if (hour.cents + cents > caps.hourCents) return `${cur} ${fromCents(hour.cents + cents)} approved alone in the last hour across all payees, above the company's ${cur} ${fromCents(caps.hourCents)} an hour: the CFO signs it`;
  const day = approvedAlone(db, a.proposalId, cur, DAY, now);
  if (day.cents + cents > caps.dayCents) return `${cur} ${fromCents(day.cents + cents)} approved alone in the last 24 hours across all payees, above the company's ${cur} ${fromCents(caps.dayCents)} a day: the CFO signs it`;
  return null;
}

const viaGateway = new WeakMap<DB, () => boolean>();
/** Told by the host whose bank calls go through the gateway: whether the payment being planned does (Purser Cloud's engine). */
export const useGatewayAloneCap = (db: DB, on: () => boolean): void => { viaGateway.set(db, on); };

/**
 * Why the bank gateway would not let this payment out without a signature, in words; null when it would, or when no
 * gateway is asked. Its day is a calendar day; the 24 hours before now hold today's.
 */
export function gatewayAloneRefusal(db: DB, proposalId: string, amount: string, currency: string, now: Date): string | null {
  if (!viaGateway.get(db)?.()) return null;
  const cents = plainCents(amount) ?? 0, one = cents > ALONE_MAX;
  return one || approvedAlone(db, proposalId, currency, DAY, now).cents + cents > ALONE_DAY
    ? `the bank gateway lets no more than ${currency} ${fromCents(one ? ALONE_MAX : ALONE_DAY)} a ${one ? "payment" : "day"} through without a signature: the CFO signs it` : null;
}
