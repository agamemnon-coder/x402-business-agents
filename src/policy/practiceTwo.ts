// "Practise with two people" (24 Dec 2026): one practice copy (src/engine/host.ts practiceCopy) whose payment needs the
// passkeys of two different people, whatever its amount. A practice copy is at most 5,000 and four eyes usually starts
// higher, so a company whose real bills need two signatures could not try that. It only adds a signature, for that one
// copy: no setting is read or written, and the CFO's signed policy stays as it is.
//
// Where it holds, as the rule for an unusual amount does (./usualAmount.ts): createProposal writes `two_people` into the
// terms before they are hashed, so both passkeys sign it and the execution guard counts them (./signedApproval.ts); code
// never pays such terms alone. The copy's own audit row asks for two as well, should its terms not say so.
import { AsyncLocalStorage } from "node:async_hooks";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const PRACTICE_TWO = "ap.practice_two";
/** The requirement as the signed terms carry it. */
export const PRACTICE_TWO_TERMS = { rule: "practice_two" } as const;

/** Whether this invoice is a practice copy that asks for two people. */
export function practiceTwoAsked(db: DB, invoiceId: string): boolean {
  return !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PRACTICE_TWO, invoiceId);
}

/** The same, from the payment: the practice copy this proposal was filed for asks for two people. */
export function practiceTwoOf(db: DB, proposalId: string): boolean {
  return !!db.prepare("SELECT 1 FROM ap_invoices i JOIN audit_log a ON a.subject = i.id AND a.event = ? WHERE i.proposal_id = ? LIMIT 1").get(PRACTICE_TWO, proposalId);
}

export const COPY_FILED = "the payment of this practice copy is filed already, so it stays as it is: use another invoice to practise with two people";
/** Whether a payment of this invoice was filed or made (or there is no such invoice): then its rule no longer changes. */
export function practiceFiled(db: DB, invoiceId: string): boolean {
  const r = db.prepare("SELECT proposal_id, status FROM ap_invoices WHERE id = ?").get(invoiceId) as { proposal_id: string | null; status: string } | undefined;
  return !r || r.proposal_id !== null || r.status === "paid";
}

/** Marks a practice copy, once. There is no way to take the mark off. Throws for any other invoice, and once its payment is filed. */
export function recordPracticeTwo(db: DB, copyId: string, by: string, now: Date): void {
  const made = db.prepare("SELECT json_extract(payload_json, '$.of') AS of FROM audit_log WHERE event = 'ap.practice_copy' AND subject = ? LIMIT 1").get(copyId) as { of: string } | undefined;
  if (!made) throw new Error(`${copyId} is not a practice copy: two people cannot be asked for it here`);
  if (practiceTwoAsked(db, copyId)) return;
  if (practiceFiled(db, copyId)) throw new Error(COPY_FILED);
  audit(db, "human", PRACTICE_TWO, copyId, { of: made.of, by }, now);
}

const asked = new AsyncLocalStorage<true>();
/** Runs fn, the planning and filing of one invoice's payment; when `two`, what createProposal files inside it asks for two people. */
export function withPracticeTwo<T>(two: boolean, fn: () => T): T {
  return two ? asked.run(true, fn) : asked.exit(fn);
}
/** Whether the payment being filed now is of such a copy (createProposal). */
export const practiceTwoInside = (): boolean => asked.getStore() === true;
