// Structuring (salami) detection over a company's ledger: what src/policy/structuringCore.ts's pure rule is fed, read from
// the proposals, approvals and payees on file, and the CFO's window. Asked by approveWithinLimit (src/policy/approvals.ts),
// the one place code approves a payment without a person, on the runner and in Purser Cloud's engine alike (each over its
// own company's ledger: one Durable Object, one SQLite, per company, so another company's payments are never read).
//
// CFO policy: ap.structuring_hours, the window in hours (24, 48, 72, 168, 336 or 720; default 72). A shorter window
// loosens (src/policy/loosens.ts), so the phone may only lengthen it; shortening it is a change the CFO signs.

import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { policyValue } from "./rules.js";
import { paymentOf } from "./paymentOf.js";
import { samePayee, type PaymentTerms } from "./secondKey.js";
import { SCOPE_WORDS, structuringFinding, type PayeeProfile, type StructuringScope, type WindowPayment } from "./structuringCore.js";
import { STRUCTURING_HOURS_CHOICES, STRUCTURING_HOURS_DEFAULT, STRUCTURING_KEY } from "./structuringRule.js";
import { plainCents } from "./withinLimit.js";

/** The audit row of a payment the structuring check sent to the CFO. */
export const STRUCTURING_HELD = "payment.structuring_held";

const HOUR = 3_600_000;

/** The CFO's window in hours: a choice the policy allows, else the default (an unreadable value never shortens it). */
export function structuringHours(db: DB): number {
  const v = policyValue(db, STRUCTURING_KEY);
  return Number(STRUCTURING_HOURS_CHOICES.includes(v) ? v : STRUCTURING_HOURS_DEFAULT);
}

interface Beneficiary { beneficiary_id: string; iban_sha256: string; details_json: string | null }

/** A payment's payee as the pure rule clusters payees (its account and when it was added); read from the payees on file. */
export function payeeProfile(db: DB, t: PaymentTerms, cache = new Map<string, PayeeProfile>()): PayeeProfile {
  const key = t.beneficiary_id ?? "";
  const known = key ? cache.get(key) : undefined;
  if (known) return known;
  const out: PayeeProfile = { accountSha256: null, addedAt: null };
  try {
    const b = t.beneficiary_id ? db.prepare("SELECT beneficiary_id, iban_sha256, details_json FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as Beneficiary | undefined : undefined;
    if (b) {
      let details: { account_key_sha256?: unknown } = {};
      try { details = b.details_json ? JSON.parse(b.details_json) as typeof details : {}; } catch { details = {}; }
      out.accountSha256 = typeof details.account_key_sha256 === "string" ? details.account_key_sha256 : b.iban_sha256;
      const added = db.prepare("SELECT ts FROM audit_log WHERE event IN ('payee.added', 'payee.changed') AND json_extract(payload_json, '$.beneficiary_id') = ? ORDER BY seq DESC LIMIT 1").get(b.beneficiary_id) as { ts: string } | undefined;
      const at = added ? Date.parse(added.ts) : NaN;
      out.addedAt = Number.isFinite(at) ? at : null;
    }
  } catch { /* a ledger without the payee tables: the payee is its own cluster */ }
  if (key) cache.set(key, out);
  return out;
}

/**
 * Every payment approved (by code or by a person) within the window before `now`, in the currency, each read as whom it
 * pays and when it was approved; this payment aside. A payment approved that may still move money counts: approved,
 * executing, executed or failed (a failed payout can be replaced under the same approval). Whether each pays this
 * payment's payee is samePayee's answer (src/policy/secondKey.ts), as for the split check (approvals.ts aloneToPayee).
 * Only the limit's currency is summed.
 */
export function approvedInWindow(db: DB, self: string, mine: PaymentTerms, currency: string, windowMs: number, now: Date): WindowPayment[] {
  // A file for the company's own bank counts too (22 Dec 2026), its creditor read as the payee (paymentOf.ts).
  const rows = db.prepare(`SELECT p.kind, p.terms_json, MIN(a.created_at) AS at FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED'
    WHERE a.created_at > ? AND a.created_at <= ? AND p.proposal_id != ?
      AND p.kind IN ('invoice_payment', 'supplier_payment', 'bank_file_payment') AND p.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED')
    GROUP BY p.proposal_id`).all(new Date(now.getTime() - windowMs).toISOString(), now.toISOString(), self) as { kind: string; terms_json: string; at: string }[];
  const cache = new Map<string, PayeeProfile>();
  const out: WindowPayment[] = [];
  for (const r of rows) {
    let t: PaymentTerms | null;
    try { t = paymentOf(r.kind, JSON.parse(r.terms_json) as Record<string, unknown>); } catch { continue; }
    if (!t) continue;
    const c = typeof t.amount === "string" ? plainCents(t.amount) : null;
    if (t.currency !== currency || c === null) continue;
    out.push({ ...payeeProfile(db, t, cache), samePayee: samePayee(t, mine), cents: c, at: Date.parse(r.at) });
  }
  return out;
}

/**
 * Why this payment, within the limit to pay alone, still goes to the CFO as part of a structured whole; null when it
 * does not. `amount` is in the limit's currency (approveWithinLimit has checked that already).
 */
export function structuringRefusal(db: DB, a: { proposalId: string; terms: PaymentTerms; amount: string; limit: { currency: string; amount: string } }, now: Date): { scope: StructuringScope; reason: string } | null {
  const hours = structuringHours(db);
  const windowMs = hours * HOUR;
  const limitCents = plainCents(a.limit.amount);
  const c = plainCents(a.amount);
  if (limitCents === null || c === null) return null;
  const f = structuringFinding({
    payment: { ...payeeProfile(db, a.terms), cents: c },
    history: approvedInWindow(db, a.proposalId, a.terms, a.limit.currency, windowMs, now),
    limitCents, now: now.getTime(), windowMs,
  });
  if (!f) return null;
  const cur = a.limit.currency;
  return {
    scope: f.scope,
    reason: `structuring: ${f.count} payment${f.count === 1 ? "" : "s"} each within the limit ${SCOPE_WORDS[f.scope]} in the last ${hours} hours (${cur} ${fromCents(f.windowCents)}), with this one ${cur} ${fromCents(f.totalCents)}, above the ${cur} ${fromCents(f.limitCents)} the agent may pay alone: the CFO signs it`,
  };
}
