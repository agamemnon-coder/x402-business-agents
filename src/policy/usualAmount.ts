// A second person for an unusual amount (30 Nov; the open risk "no limit per invoice", docs/zero-trust.md). Invoice fraud
// and CEO fraud in practice: a real supplier on file, its real bank details on file, an inflated amount. Until now that
// waited only for the CFO's signature, unless the CFO had set a four-eyes threshold below it. Now a supplier payment
// (invoice_payment, supplier_payment) for more than the CFO's multiple of what its payee is usually paid needs two
// different people's passkeys (four eyes, src/policy/fourEyes.ts), whatever the four-eyes threshold:
//   approval.two_people_multiple  more than this many times the usual amount (default 3; off). CFO policy: lower or on
//                                 tightens (the phone may), higher or off loosens (src/policy/loosens.ts: Face ID on the runner)
// "Usual" is the median of the payee's last USUAL_LAST_PAID paid payments (EXECUTED, src/policy/secondKey.ts paidBefore)
// in the payment's own currency, by beneficiary, else by vendor; with fewer than USUAL_MIN_PAID paid, the rule says
// nothing (too little to say what is usual).
//
// Where it holds: createProposal writes the requirement and its numbers into the terms (two_people), inside its write
// lock, before they are hashed; the passkeys sign that hash, so whoever edits a row (the policy, the history, the terms)
// cannot drop it without the signatures failing. fourEyes() reads it from the signed terms, at decide() and in the
// execution guard (src/policy/signedApproval.ts counts the verifying signatures); code never approves such terms alone
// (approveWithinLimit, and policyApprovalCheck at execution). For terms filed without it (before this rule, or before the
// CFO tightened the multiple) fourEyes() also reads the rule live, with the policy and history in force.
//
// What it does not do: an amount within the multiple, a payee with too little history (a first invoice), or a
// colluding second person still pass; the reserve floors and the rails' own controls still hold.

import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { twoPeopleWords } from "../approve/client.js";
import { policyValue } from "./rules.js";
import { paidBefore, samePayee, type Paid, type PaymentTerms } from "./secondKey.js";
import { plainCents } from "./withinLimit.js";

export const TWO_PEOPLE_KEY = "approval.two_people_multiple";
/** The default multiple (the rule's fallback in src/policy/rules.ts). */
export const TWO_PEOPLE_MULTIPLE = "3";
/** The median is over the payee's last this many paid payments in the currency. */
export const USUAL_LAST_PAID = 6;
/** With fewer paid payments than this in the currency, nothing is usual yet and the rule does not apply. */
export const USUAL_MIN_PAID = 4;
/** The kinds the rule covers: a supplier's payment. */
export const USUAL_KINDS = new Set(["invoice_payment", "supplier_payment"]);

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
 */
export function usualAmountRule(t: PaymentTerms & { proposal_id?: string }, paid: Paid[], multiple: number | null): TwoPeople | null {
  if (multiple === null || typeof t.currency !== "string") return null;
  const amount = plainCents(String(t.amount));
  if (amount === null) return null;
  const same = paid
    .filter((x) => samePayee(x, t) && x.currency === t.currency && (x as { proposal_id?: unknown }).proposal_id !== t.proposal_id)
    .map((x) => plainCents(String(x.amount))).filter((c): c is number => c !== null)
    .slice(-USUAL_LAST_PAID).sort((a, b) => a - b);
  if (same.length < USUAL_MIN_PAID) return null;
  // Twice the median, so no half cent is rounded away (as src/policy/anomaly.ts).
  const mid = same.length >> 1;
  const med2 = same.length % 2 ? 2 * same[mid]! : same[mid - 1]! + same[mid]!;
  if (med2 <= 0 || 2 * amount <= multiple * med2) return null;
  return { rule: "unusual_amount", usual: fromCents(med2 >> 1), currency: t.currency, multiple: String(multiple), median_of: String(same.length) };
}

/** Whether signed terms carry the requirement. Any value but none counts (fail closed): only code writes it. */
export function signedTwoPeople(t: { two_people?: unknown }): boolean {
  return t.two_people !== undefined && t.two_people !== null;
}

/**
 * Why a proposal needs two people for its amount: the requirement in its signed terms, else the rule read live with the
 * policy (`value`) and the payee's paid history in force; null when neither says so, or for any other kind.
 */
export function twoPeopleReason(db: DB, p: { kind: string; terms_json: string }, value: (key: string) => string = (key) => policyValue(db, key)): TwoPeople | true | null {
  if (!USUAL_KINDS.has(p.kind)) return null;
  const t = JSON.parse(p.terms_json) as PaymentTerms & { proposal_id?: string; two_people?: unknown };
  if (signedTwoPeople(t)) return isTwoPeople(t.two_people) ? t.two_people : true;
  return usualAmountRule(t, paidBefore(db), twoPeopleMultiple(value));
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
export function withTwoPeople<T extends { kind?: unknown; two_people?: unknown }>(db: DB, terms: T): T {
  if (typeof terms.kind !== "string" || !USUAL_KINDS.has(terms.kind) || signedTwoPeople(terms)) return terms;
  const why = usualAmountRule(terms as PaymentTerms, paidBefore(db), twoPeopleMultiple((key) => policyValue(db, key)));
  return why ? { ...terms, two_people: why } : terms;
}

/** Why, in words (the confirm screen's own, src/approve/client.ts), for refusals and messages; null when not needed. */
export function twoPeopleWhy(db: DB, p: { kind: string; terms_json: string }, value?: (key: string) => string): string | null {
  const why = twoPeopleReason(db, p, value);
  if (!why) return null;
  const t = JSON.parse(p.terms_json) as Record<string, unknown>;
  return twoPeopleWords(why === true ? t : { ...t, two_people: why });
}
