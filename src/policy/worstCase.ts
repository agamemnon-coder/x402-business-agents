// The worst case of the limit agents pay alone (24 Dec 2026): before somebody sets or raises it, the most that code can decide if
// every payment is wrong and nobody looks. Worked out from the rules that code holds each payment to, never from a wish:
//   one payment   the limit itself (ap.alone_eur; src/policy/withinLimit.ts)
//   a day         the lowest of the cap for 24 hours, 24 times the cap for an hour, and 24 hours of the most payments an
//                 hour, each at the limit (src/policy/aloneCap.ts); a calendar day always fits in one such window
//   a month       31 of those days. No rule caps a month, and `month_rule` says so: it is a sum, not a setting
//   one supplier  the limit once per split window (src/policy/approvals.ts aloneToPayee)
// The caps count what code decides, when it decides: a payment decided on one day and held up (a failed call, a pause) can
// leave on a later one, on top of that day's own. So the page says "decide", and names this; it never says that no more can
// leave the bank on one day.
// Not in it, because other rules hold them: a task mandate in force has its own total (each is counted here by number), and
// so have agent cards and passports; the bank's fee comes on top. Reads only; it changes no limit and asks no signature.

import type { DB } from "../db/open.js";
import { SPLIT_DAYS } from "../config/checkNumbers.js";
import { ALONE_KEY, validLimit } from "../lib/aloneRule.js";
import { fromCents } from "../lib/money.js";
import { checkWindows } from "../world/settings.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_ALONE_MAX_PAYMENTS } from "../config/practice.js";
import { ALONE_COUNT_KEY, ALONE_DAY_KEY, ALONE_HOUR_KEY, capsFrom } from "./aloneCap.js";
import { aloneLimitInForce } from "./aloneLimit.js";
import { practiceLimitInForce } from "./practiceAlone.js";
import { policyValue } from "./rules.js";
import { listTaskMandates, mandateInForce, mandateSummary } from "./taskMandates.js";
import { plainCents } from "./withinLimit.js";

/** The policy keys the worst case depends on: a change of any of them shows it first. */
export const WORST_CASE_KEYS = [ALONE_KEY, ALONE_DAY_KEY, ALONE_HOUR_KEY, ALONE_COUNT_KEY] as const;
const MONTH_DAYS = 31;

export interface WorstCase {
  currency: "EUR"; one: string; day: string; month: string; month_rule: "none";
  supplier: { amount: string; days: number };
  /** Task mandates in force: each lets an agent pay out its own rest, beside this sum. */
  mandates: { id: string; currency: string; left: string }[];
}

/** The practice limit when it is the one in force (src/policy/practiceAlone.ts): test invoices Purser made itself, so many in all. */
export const practiceCase = (db: DB): { currency: string; one: string; payments: number } | null =>
  (practiceLimitInForce(db) ? { currency: PRACTICE_ALONE_LIMIT.currency, one: PRACTICE_ALONE_LIMIT.amount, payments: PRACTICE_ALONE_MAX_PAYMENTS } : null);

/** With `changes` applied over the policy in force; null when nothing may be paid alone then. Throws on a value that is no amount. */
export function worstCase(db: DB, asked: Readonly<Record<string, string>> = {}): WorstCase | null {
  const changes: Record<string, string> = {};
  for (const [k, v] of Object.entries(asked)) {
    if (!(WORST_CASE_KEYS as readonly string[]).includes(k)) throw new Error(`${k} is not a limit to pay alone`);
    if (v !== "" && !(k === ALONE_COUNT_KEY ? /^[1-9]\d{0,3}$/ : /^\d{1,9}(\.\d{1,2})?$/).test(v)) throw new Error(`${k}: not a plain amount`);
    // As the policy change writes it: with its two decimals.
    changes[k] = v === "" || k === ALONE_COUNT_KEY ? v : fromCents(Math.round(Number(v) * 100));
  }
  // The setting alone counts for nothing (src/policy/aloneLimit.ts): only the limit in force, or the one about to be signed.
  const limit = changes[ALONE_KEY] ?? aloneLimitInForce(db)?.amount ?? "";
  if (!validLimit(limit)) return null;
  const one = plainCents(limit)!, caps = capsFrom((k) => changes[k] ?? policyValue(db, k), { amount: limit });
  const day = Math.min(caps.dayCents, 24 * caps.hourCents, 24 * caps.hourCount * one), first = Math.min(one, caps.hourCents, caps.dayCents);
  const mandates = listTaskMandates(db).flatMap((m) => { const r = m.in_force ? mandateInForce(db, m.id) : null, s = r && mandateSummary(db, r); return s && s.state !== "expired" && s.state !== "revoked" ? [{ id: s.id, currency: r.mandate.currency, left: s.left }] : []; });
  return {
    currency: "EUR", one: fromCents(first), day: fromCents(day), month: fromCents(day * MONTH_DAYS), month_rule: "none",
    supplier: { amount: fromCents(first), days: checkWindows(db).splitDays ?? SPLIT_DAYS }, mandates,
  };
}
