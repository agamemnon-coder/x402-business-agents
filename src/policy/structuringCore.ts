// Structuring (salami) detection, the pure rule. Purser stops a single payment over the CFO's limit to pay alone, adds
// up what code paid alone to one payee in the split window (src/policy/approvals.ts aloneToPayee) and caps what it pays
// alone across all payees an hour and a day (src/policy/aloneCap.ts). What none of them sees: several payments, each just
// under the limit, to one payee or to a cluster of payees that are one payee in disguise, over a few days. Here:
//
//   the window   the CFO's ap.structuring_hours (default 72), on Purser's own clock: when each payment was approved
//   counted      every payment approved (by code or by a person) in the window, in the limit's currency, each at or
//                below the limit (the pattern: each one stays under it); not this payment itself
//   clusters     this payee itself; any payee paid to the same account (its stored account hash); and, when this
//                payee was added within the window, every other payee added within the window. Not a bank or branch:
//                an NL IBAN carries only the bank code, and a DE bank code or a UK sort code often names a whole bank or
//                a big branch, so every supplier at one bank would be one cluster and a normal week would go to the CFO.
//   the rule     when a cluster holds at least one counted payment and its total with this payment passes the limit,
//                this payment is not paid alone: the CFO signs it
//
// It can only send more payments to a person, never fewer: it answers a reason to hold, or null, and approveWithinLimit
// asks it after every other check has passed. Integer cents only. No database, no clock, no Node module: the runner and
// Purser Cloud's engine (which run approveWithinLimit over their own ledgers) ask the same function, and a test can feed
// it any history.

/** Who a payment is paid to, as far as clustering goes. */
export interface PayeeProfile {
  /** The SHA-256 the ledger keeps of the payee's account, or null when none is on file. */
  accountSha256: string | null;
  /** When the payee (or its current account) was added, in ms since the epoch; null when it predates the record. */
  addedAt: number | null;
}

/**
 * A payment already approved: whom, how much (integer cents, the limit's currency) and when it was approved (ms).
 * `samePayee`: whether it pays this payment's payee, by Purser's one rule for that (src/policy/secondKey.ts samePayee: the
 * beneficiary when both name one, else the supplier's name), decided by the caller that reads the terms.
 */
export interface WindowPayment extends PayeeProfile { samePayee: boolean; cents: number; at: number }

export type StructuringScope = "same_payee" | "shared_account" | "new_payees";

export interface StructuringFinding {
  scope: StructuringScope;
  /** The counted payments in the cluster (this one aside), and their total in cents. */
  count: number;
  windowCents: number;
  /** With this payment. */
  totalCents: number;
  limitCents: number;
}

export interface StructuringInput {
  payment: PayeeProfile & { cents: number };
  history: readonly WindowPayment[];
  limitCents: number;
  /** Purser's clock now, in ms. */
  now: number;
  windowMs: number;
}

const cents = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

/** The order clusters are asked in: the narrowest first, so the reason names the plainest pattern that holds it. */
export const SCOPES: readonly StructuringScope[] = ["same_payee", "shared_account", "new_payees"];

/**
 * The cluster that holds this payment for the CFO, or null. Pure: the same input always gives the same answer.
 * A payment or a limit that is not a whole number of cents above zero holds nothing here (approveWithinLimit refuses
 * such amounts before this is asked); a history row that is not is skipped.
 */
export function structuringFinding(a: StructuringInput): StructuringFinding | null {
  const p = a.payment;
  if (!cents(p.cents) || !cents(a.limitCents) || !Number.isSafeInteger(a.windowMs) || a.windowMs <= 0) return null;
  const from = a.now - a.windowMs;
  const recent = (t: number | null) => t !== null && t > from && t <= a.now;
  // In the window (after its start, up to now), each one within the limit: the parts of a structured whole.
  const counted = a.history.filter((h) => cents(h.cents) && h.cents <= a.limitCents && Number.isFinite(h.at) && h.at > from && h.at <= a.now);
  const inScope: Record<StructuringScope, (h: WindowPayment) => boolean> = {
    same_payee: (h) => h.samePayee,
    shared_account: (h) => p.accountSha256 !== null && h.accountSha256 === p.accountSha256,
    new_payees: (h) => recent(p.addedAt) && recent(h.addedAt),
  };
  for (const scope of SCOPES) {
    const mine = counted.filter(inScope[scope]);
    if (!mine.length) continue;
    const windowCents = mine.reduce((s, h) => s + h.cents, 0);
    const totalCents = windowCents + p.cents;
    if (totalCents > a.limitCents) return { scope, count: mine.length, windowCents, totalCents, limitCents: a.limitCents };
  }
  return null;
}

/** The scope in words, for the reason the CFO reads. */
export const SCOPE_WORDS: Record<StructuringScope, string> = {
  same_payee: "to the same payee",
  shared_account: "to payees paid to the same bank account",
  new_payees: "to payees all added within the window",
};
