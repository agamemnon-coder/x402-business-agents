// A second person for an unusual amount (30 Nov; the open risk "no limit per invoice", docs/zero-trust.md). Invoice fraud
// and CEO fraud in practice: a real supplier on file, its real bank details on file, an inflated amount. Until now that
// waited only for the CFO's signature, unless the CFO had set a four-eyes threshold below it. Now a supplier payment
// (invoice_payment, supplier_payment) for more than the CFO's multiple of what its payee is usually paid needs two
// different people's passkeys (four eyes, src/policy/fourEyes.ts), whatever the four-eyes threshold:
//   approval.two_people_multiple  more than this many times the usual amount (default 3; off). CFO policy: lower or on
//                                 tightens (the phone may), higher or off loosens (src/policy/loosens.ts: Face ID on the runner)
// "Usual" is the median of the payee's last USUAL_LAST_PAID paid payments (EXECUTED, src/policy/secondKey.ts paidBefore)
// in the payment's own currency, by beneficiary, else by vendor, and again over every id a supplier of the same name was
// paid by (a changed account is a new id): the lower answer stands, so that only asks for more. With fewer than USUAL_MIN_PAID paid, the rule says
// nothing (too little to say what is usual).
//
// Where it holds: createProposal writes the requirement and its numbers into the terms (two_people), inside its write
// lock, before they are hashed; the passkeys sign that hash, so whoever edits a row (the policy, the history, the terms)
// cannot drop it without the signatures failing. fourEyes() reads it from the signed terms, at decide() and in the
// execution guard (src/policy/signedApproval.ts counts the verifying signatures); code never approves such terms alone
// (approveWithinLimit, and policyApprovalCheck at execution). For terms filed without it (before this rule, or before the
// CFO tightened the multiple) fourEyes() also reads the rule live until the payment runs, with the policy in force and
// what was paid before its approval; a payment that ran is judged by its signed terms alone.
//
// A rising trend (30 Nov, security review finding 4): payments each just under the multiple, paid one after the other,
// raised the median until the multiple of it was many times what the payee was first paid. Now "usual" is the lower of
// the median of the last paid and the median of those paid before the current USUAL_WINDOW_DAYS (when that older set is
// long enough to speak), so a run of inflated payments is measured against where it started (usualBaseline).
//
// What it does not do: an amount within the multiple, a payee with too little history (a first invoice: the
// first-payment and new-payee rules of src/policy/anomaly.ts send that to a person when code would pay it alone, and
// the CFO signs it otherwise), or a colluding second person still pass; the reserve floors and the rails' own controls
// still hold.

import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { approvedBeforeParts, splitWhy, type EarlierRead } from "./fourEyes.js";
import { twoPeopleWords } from "./twoPeopleWords.js";
import { policyValue } from "./rules.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { paidBefore, samePayee, sameSupplierAs, type Paid, type PaymentTerms } from "./secondKey.js";
import { plainCents } from "./withinLimit.js";

export const TWO_PEOPLE_KEY = "approval.two_people_multiple";
/** The median is over the payee's last this many paid payments in the currency. */
export const USUAL_LAST_PAID = 6;
/** With fewer paid payments than this in the currency, nothing is usual yet and the rule does not apply. */
export const USUAL_MIN_PAID = 4;
/** The current window: payments approved within this many days do not move the baseline they are measured against. */
export const USUAL_WINDOW_DAYS = 30;

/**
 * Twice the usual amount (no half cent rounded away) of a payee's paid amounts in one currency, oldest first, and how
 * many it is the median of: the median of the last `last`; or, when at least `min` were paid before the current window
 * (now - USUAL_WINDOW_DAYS) and their median (of their last `last`) is lower, that one. Null with fewer than `min` paid.
 */
export function usualBaseline(paid: { cents: number; at: string | undefined }[], o: { last: number; min: number; now?: Date }): { med2: number; of: number } | null {
  const median2 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const mid = s.length >> 1; return s.length % 2 ? 2 * s[mid]! : s[mid - 1]! + s[mid]!; };
  const recent = paid.slice(-o.last).map((x) => x.cents);
  if (recent.length < o.min) return null;
  let best = { med2: median2(recent), of: recent.length };
  if (o.now) {
    const edge = o.now.getTime() - USUAL_WINDOW_DAYS * 86_400_000;
    const before = paid.filter((x) => x.at !== undefined && Date.parse(x.at) < edge).slice(-o.last).map((x) => x.cents);
    if (before.length >= o.min) {
      const m = median2(before);
      if (m < best.med2) best = { med2: m, of: before.length };
    }
  }
  return best;
}

/**
 * The kinds the rule covers: a supplier's payment on any rail (src/policy/secondKey.ts PAYMENT_KINDS): an invoice or
 * supplier payment, a bank file payment, and a call the MCP approval firewall holds as a payment (2 Dec: the bank file
 * and the firewall asked one passkey where an invoice payment of the same money asked two people). Each is read as one
 * payment (paymentOf), against one payee history across the rails.
 */
export const USUAL_KINDS: ReadonlySet<string> = PAYMENT_KINDS;

/** The requirement as the signed terms carry it: strings only (the terms are canonical JSON without numbers). */
export interface TwoPeople { rule: "unusual_amount"; usual: string; currency: string; multiple: string; median_of: string }

/** The multiple in force from a policy lookup; null when the rule is off (or the value is not a whole number from 2). */
export function twoPeopleMultiple(value: (key: string) => string): number | null {
  const v = value(TWO_PEOPLE_KEY);
  return /^\d+$/.test(v) && Number(v) >= 2 ? Number(v) : null;
}

/**
 * The rule over given terms, a given history of paid payments (oldest first) and a multiple: pure. Null when the payment
 * is within it, the amount is unreadable, or the payee has fewer than USUAL_MIN_PAID paid payments in its currency.
 * `wide: false`: by the payee's own history alone, as a payment approved before 24 Dec 2026 was judged.
 */
export function usualAmountRule(t: PaymentTerms & { proposal_id?: string }, paid: Paid[], multiple: number | null, now?: Date, wide = true): TwoPeople | null {
  if (multiple === null || typeof t.currency !== "string") return null;
  const amount = plainCents(String(t.amount));
  if (amount === null) return null;
  const currency = t.currency;
  const over = (is: (x: PaymentTerms) => boolean): TwoPeople | null => {
    const same = paid
      .filter((x) => is(x) && x.currency === currency && (x as { proposal_id?: unknown }).proposal_id !== t.proposal_id)
      .map((x) => ({ cents: plainCents(String(x.amount)), at: x.first_at })).filter((c): c is { cents: number; at: string } => c.cents !== null);
    // Twice the median, so no half cent is rounded away (as src/policy/anomaly.ts); measured against where a rising run started.
    const base = usualBaseline(same, { last: USUAL_LAST_PAID, min: USUAL_MIN_PAID, ...(now ? { now } : {}) });
    if (!base || base.med2 <= 0 || 2 * amount <= multiple * base.med2) return null;
    return { rule: "unusual_amount", usual: fromCents(base.med2 >> 1), currency, multiple: String(multiple), median_of: String(base.of) };
  };
  // The payee's own history, then the supplier's under every id it was paid by: the second only ever asks for more.
  return over((x) => samePayee(x, t)) ?? (wide ? over(sameSupplierAs(t)) : null);
}

/** Whether signed terms carry the requirement. Any value but none counts (fail closed): only code writes it. */
export function signedTwoPeople(t: { two_people?: unknown }): boolean {
  return t.two_people !== undefined && t.two_people !== null;
}

/**
 * Why a proposal needs two people for its amount: the requirement in its signed terms, else the rule read live with the
 * policy (`value`) and the payee's paid history; null when neither says so, or for any other kind. `ran`: it was paid, or
 * its payout may be out, so only its signed terms speak: what was paid since does not judge it again. `paid`: a dossier
 * asks as of the approval (`now`), with what had been paid by then (./ruleAtApproval.ts).
 */
export function twoPeopleReason(db: DB, p: { kind: string; terms_json: string }, value: (key: string) => string = (key) => policyValue(db, key), now = new Date(), ran = false, paid?: Paid[]): TwoPeople | true | null {
  if (!USUAL_KINDS.has(p.kind)) return null;
  const t = paymentOf(p.kind, JSON.parse(p.terms_json) as Record<string, unknown>) as (PaymentTerms & { proposal_id?: string; two_people?: unknown }) | null;
  if (!t) return null;
  if (signedTwoPeople(t)) return isTwoPeople(t.two_people) ? t.two_people : true;
  // An approval from before 24 Dec 2026 is judged as it was asked then: by the payee's last paid alone, without the older baseline.
  const id = String(t.proposal_id ?? ""), as = (at: Date, by: Paid[]) => { const old = approvedBeforeParts(db, id); return usualAmountRule(t, by, twoPeopleMultiple(value), old ? undefined : at, !old); };
  if (paid) return as(now, paid);
  if (ran) return null;
  // Once approved: as of its approval, with what was approved before it.
  const mine = db.prepare("SELECT created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(id) as { created_at: string } | undefined;
  if (!mine) return usualAmountRule(t, paidBefore(db), twoPeopleMultiple(value), now);
  return as(new Date(mine.created_at), paidBefore(db).filter((x) => x.first_at <= mine.created_at));
}

/** The requirement read back from terms, in its one written form. */
function isTwoPeople(v: unknown): v is TwoPeople {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return o.rule === "unusual_amount" && ["usual", "currency", "multiple", "median_of"].every((k) => typeof o[k] === "string");
}

/**
 * The terms to file (createProposal, inside its write lock): a supplier payment over the rule gets the requirement and
 * its numbers (two_people), signed with the rest; anything else, or terms that already carry it, unchanged.
 */
export function withTwoPeople<T extends { kind?: unknown; two_people?: unknown }>(db: DB, terms: T, now?: Date): T {
  if (typeof terms.kind !== "string" || !USUAL_KINDS.has(terms.kind) || signedTwoPeople(terms)) return terms;
  const t = paymentOf(terms.kind, terms as Record<string, unknown>);
  if (!t) return terms;
  const why = usualAmountRule(t, paidBefore(db), twoPeopleMultiple((key) => policyValue(db, key)), now);
  return why ? { ...terms, two_people: why } : terms;
}

/**
 * Why, in words (the confirm screen's own, src/approve/client.ts), for refusals and messages; null when not needed. The
 * unusual amount first, else the earlier payments to the same payee that take it above the threshold (./fourEyes.ts).
 */
export function twoPeopleWhy(db: DB, p: { kind: string; terms_json: string }, value?: (key: string) => string, now = new Date(), seen?: EarlierRead): string | null {
  const why = twoPeopleReason(db, p, value, now);
  if (!why) return splitWhy(db, p, value, now, seen);
  const t = JSON.parse(p.terms_json) as Record<string, unknown>;
  return twoPeopleWords(why === true ? t : { ...t, two_people: why });
}
