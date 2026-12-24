// The practice limit (23 Dec 2026): a pilot should see a small invoice paid with nobody touching it, and a big one wait
// for Face ID, on its first day and before its CFO signs a limit of their own. Whoever approves in a sandbox company switches it
// on (cloud/src/sandboxRoutes.ts), and from then on code pays a practice invoice up to EUR 500.00 alone.
//
// It is a limit for practice invoices only. What makes an invoice one is Purser's own record, as for the payment that
// goes out at once (./practiceNow.ts): the engine wrote PRACTICE_MADE when it made the document itself, with its SHA-256,
// and PRACTICE_PLANNED when it planned the payment at the made-up bank, with the terms' SHA-256. An invoice somebody
// uploaded, mailed or typed in, one a person corrected or let go, one ever held, one planned at Airwallex: none is
// covered, and the CFO signs it, exactly as in a company with no limit at all. Any doubt is no.
//
// Asked in three places: before code decides (src/ap/pay.ts payAlone), by the last check on the filed terms
// (./approvals.ts approveWithinLimit) and by the execution guard (./signedApproval.ts policyApprovalCheck). The rail
// refuses to send such a payment to Airwallex (cloud/src/engine/awxWire.ts companyStop).
//
// It is not the company's limit to pay alone (./aloneLimit.ts, ap.alone_eur): it writes no setting, so every page, agent
// and check that asks for that limit goes on seeing none. Once a CFO signed anything about that limit, theirs stands and
// this one is over.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_ALONE_MAX_PAYMENTS } from "../config/practice.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { ALONE_KEY, aloneLimitInForce, type AloneRecord } from "./aloneLimit.js";
import { cents, only, practiceOf, PRACTICE_MADE, PRACTICE_PLANNED, recordPracticePlanned } from "./practiceNow.js";

/** The audit row of the approver switching it on: the only thing that puts it in force. And of switching it off again. */
export const PRACTICE_LIMIT_ON = "practice.limit_on";
export const PRACTICE_LIMIT_OFF = "practice.limit_off";
/** How the record of a payment names it, in words. */
export const PRACTICE_LIMIT_SOURCE = "the practice limit switched on by who approves in a sandbox company: only for practice invoices Purser made itself, at the made-up bank, not signed by the CFO";

/**
 * The practice limit as it stood just before audit row `beforeSeq` (now, when omitted); null when nobody switched it on,
 * it was switched off since,
 * or a policy change of the company's own limit was signed since.
 */
export function practiceLimit(db: DB, beforeSeq = Number.MAX_SAFE_INTEGER): AloneRecord | null {
  const last = db.prepare("SELECT seq, event FROM audit_log WHERE ((event IN (?, ?) AND subject = ?) OR (event = 'policy.changed' AND subject = ?)) AND seq < ? ORDER BY seq DESC LIMIT 1")
    .get(PRACTICE_LIMIT_ON, PRACTICE_LIMIT_OFF, PRACTICE_SUBJECT, ALONE_KEY, beforeSeq) as { seq: number; event: string } | undefined;
  return last?.event === PRACTICE_LIMIT_ON ? { currency: PRACTICE_ALONE_LIMIT.currency, amount: PRACTICE_ALONE_LIMIT.amount, source: { kind: "system_default", label: PRACTICE_LIMIT_SOURCE }, seq: last.seq } : null;
}
const PRACTICE_SUBJECT = "practice";
/** In force now, for a company with no limit of its own. */
export const practiceLimitInForce = (db: DB): AloneRecord | null => (aloneLimitInForce(db) ? null : practiceLimit(db));

/** Who that account is, as their own approval passkey is labelled (name and role), for the record; nothing when they have none. */
function namedBy(db: DB, account: string): { approver?: string } {
  try {
    const k = db.prepare("SELECT k.label FROM engine_passkey_people p JOIN passkeys k ON k.credential_id = p.credential_id WHERE p.person = ? AND k.status = 'ACTIVE' ORDER BY k.enrolled_at DESC LIMIT 1").get(account) as { label: string } | undefined;
    return k?.label ? { approver: k.label } : {};
  } catch { return {}; }
}

/**
 * The approver switches the practice limit on. "on" when it is (now or already); "own_limit" when the company has, or ever
 * had, a limit its CFO decided about: that one stands, and this changes nothing.
 */
export function switchPracticeLimitOn(db: DB, by: string, now: Date): "on" | "own_limit" {
  if (practiceLimitInForce(db)) return "on";
  if (aloneLimitInForce(db) || db.prepare("SELECT 1 FROM audit_log WHERE event = 'policy.changed' AND subject = ? LIMIT 1").get(ALONE_KEY)) return "own_limit";
  audit(db, "human", PRACTICE_LIMIT_ON, PRACTICE_SUBJECT, { by, ...namedBy(db, by), amount: PRACTICE_ALONE_LIMIT.amount, currency: PRACTICE_ALONE_LIMIT.currency }, now);
  return "on";
}

/** And off again: every payment not yet approved asks for the signature from here on (one code approved before stands). Nothing is written when it was not on. */
export function switchPracticeLimitOff(db: DB, by: string, now: Date): "off" {
  if (practiceLimit(db)) audit(db, "human", PRACTICE_LIMIT_OFF, PRACTICE_SUBJECT, { by }, now);
  return "off";
}

/** How many payments code approved alone under the practice limit, this one aside. */
const paidAlone = (db: DB, self: string): number =>
  (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.within_limit' AND subject != ? AND json_extract(payload_json, '$.limit_source') = ?").get(self, PRACTICE_LIMIT_SOURCE) as { n: number }).n;

/** The payment just filed for this invoice is one the practice limit covers: written down as planned at `bank`, or no. */
export function planPracticeAlone(db: DB, proposalId: string, invoiceId: string, bank: string | null, now: Date): boolean {
  return recordPracticePlanned(db, proposalId, bank, now, invoiceId) && practiceAloneRefusal(db, proposalId) === null;
}

/** Why the practice limit does not cover this payment, before code approves it; null when it does. */
export function practiceAloneRefusal(db: DB, proposalId: string): string | null {
  const no = "the practice limit covers only an invoice Purser made itself, as it was made, at the made-up bank";
  try {
    const plan = only(db, PRACTICE_PLANNED, proposalId);
    if (typeof plan?.invoice_id !== "string") return no;
    const x = practiceOf(db, proposalId, plan.invoice_id);
    if (!x || plan.terms_sha256 !== x.terms_sha256 || plan.doc_sha256 !== x.doc_sha256) return no;
    if (paidAlone(db, proposalId) >= PRACTICE_ALONE_MAX_PAYMENTS) return `${PRACTICE_ALONE_MAX_PAYMENTS} practice invoices were paid alone, the most for one company`;
    return practiceRecordRefusal(db, proposalId);
  } catch { return no; }
}

/**
 * The same from the rows nobody rewrites (the hash-chained log), for the execution guard and for whoever verifies the
 * payment later: Purser made the document, printed exactly these terms on it, and planned exactly them at the made-up
 * bank. What a person did to the invoice since is the guard's other checks' to stop, as for every payment.
 */
export function practiceRecordRefusal(db: DB, proposalId: string): string | null {
  const no = "it stands on the practice limit, and the record does not show an invoice Purser made itself, planned at the made-up bank";
  try {
    const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
    const plan = only(db, PRACTICE_PLANNED, proposalId);
    if (!p || p.kind !== "invoice_payment" || !plan || typeof plan.invoice_id !== "string") return no;
    const t = JSON.parse(p.terms_json) as Terms & Record<string, unknown>, made = only(db, PRACTICE_MADE, plan.invoice_id), amount = cents(t.amount);
    if (!made || plan.bank !== "simulated" || plan.terms_sha256 !== p.terms_sha256 || termsHash(t) !== p.terms_sha256 || plan.doc_sha256 !== made.doc_sha256) return no;
    if (t.vendor !== made.vendor || t.reference !== made.invoice_no || t.amount !== made.amount || t.currency !== made.currency) return no;
    return t.currency === PRACTICE_ALONE_LIMIT.currency && amount !== null && amount > 0 && amount <= PRACTICE_ALONE_LIMIT.cents ? null : no;
  } catch { return no; }
}

/** The payment whose create carries this request id was approved under the practice limit: the made-up bank only. */
export function practiceAloneRequest(db: DB, requestId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM proposals p JOIN audit_log a ON a.subject = p.proposal_id AND a.event = 'proposal.within_limit'
    WHERE (json_extract(p.terms_json, '$.transfer_request_id') = ? OR json_extract(p.terms_json, '$.conversion.request_id') = ?)
      AND json_extract(a.payload_json, '$.limit_source') = ? LIMIT 1`).get(requestId, requestId, PRACTICE_LIMIT_SOURCE);
}
