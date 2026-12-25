// The submit seal (21 Dec 2026, red team "IBAN swap mid-flow"; docs/security/sentinel-guard.md, docs/assurance.md):
// a second, independent check of the signed terms at the last moment before a create at the bank, on top of hashFirst
// (before anything outside Purser) and the execution guard (beginExecution, inside its write lock).
//
// Between the execution guard and the create there are awaits: the bank's look-up of the bill's next attempts, the
// conversion, a fee retry's wait. The guard checked the ledger then; the seal checks, now:
//   1. that the terms object about to be sent still hashes to the hash the CFO signed (nothing in the process changed a
//      field of it after the guard hashed it: a precondition, a step, a bug);
//   2. that the ledger still says so: the proposal is EXECUTING with those terms, and its approval is APPROVED over that
//      same hash (an approval replaced, revoked or rewritten during the awaits stops the payout);
//   3. that the payee the terms name is still the supplier's ACTIVE account on file, with the signed last four of its
//      IBAN (a bank-detail change applied, or the account swapped in place, while the payout was under way).
// It runs right before EVERY send: the first create, a fee retry's resend after its wait, the resend after a lost answer,
// a replacement of a failed payout (src/executors/replaceFailed.ts) and a batch's submit (src/executors/airwallexBatch.ts).
// After an earlier send whose answer was lost, a refusal leaves the payout row SUBMITTING, to be looked up (invariant 3).
// It reads the ledger only, calls nothing outside and never approves, releases or changes anything: it can only refuse.

import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { secureTimes } from "../time/secureClock.js";

/** The code of a seal refusal: in the refusal's words and in the audit row (transfer.held_before_create, code). */
export const SUBMIT_SEAL = "submit_seal";

/** What the seal reads of the terms about to be sent: the proposal, and the payee when the kind names one. */
export type SealedTerms = Terms & { proposal_id: string; beneficiary_id?: unknown; iban_last4?: unknown };

/** Why the create must not be sent, or null when the terms about to be sent are exactly the signed ones, still. */
export function submitSealRefusal(db: DB, t: SealedTerms, sha: string, o: { statuses?: readonly string[] } = {}): string | null {
  const no = (why: string) => `${SUBMIT_SEAL}: ${why}; nothing is sent, a person looks first`;
  let now: string;
  try { now = termsHash(t); } catch (e) { return no(`the terms about to be sent cannot be hashed (${(e as Error).message.slice(0, 80)})`); }
  if (!/^[0-9a-f]{64}$/.test(sha) || now !== sha) return no(`the terms about to be sent no longer hash to the signed ${sha.slice(0, 12)}`);
  const p = db.prepare("SELECT status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(t.proposal_id) as { status: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p) return no(`no proposal ${t.proposal_id} in the ledger`);
  // EXECUTING for a payout of its own; a replacement of a failed payout and a batch line name the states their own guard allows.
  const statuses = o.statuses ?? ["EXECUTING"];
  if (!statuses.includes(p.status)) return no(`${t.proposal_id} is ${p.status}, not ${statuses.length === 1 ? "executing" : statuses.join(" or ").toLowerCase()}`);
  let stored: string | null;
  try { stored = termsHash(JSON.parse(p.terms_json) as Terms); } catch { stored = null; }
  if (p.terms_sha256 !== sha || stored !== sha) return no(`the ledger's terms of ${t.proposal_id} are not the signed ones any more`);
  const a = db.prepare("SELECT decision, approved_sha256 FROM approvals WHERE proposal_id = ?").get(t.proposal_id) as { decision: string; approved_sha256: string } | undefined;
  if (!a || a.decision !== "APPROVED" || a.approved_sha256 !== sha) return no(`the approval of ${t.proposal_id} is no longer an approval of these exact terms`);
  if (typeof t.beneficiary_id === "string") {
    const b = db.prepare("SELECT status, iban_last4 FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as { status: string; iban_last4: string } | undefined;
    if (!b) return no(`the signed payee ${t.beneficiary_id} is not on file`);
    if (b.status !== "ACTIVE") return no(`the signed payee ${t.beneficiary_id} is no longer the active account on file (${b.status})`);
    if (typeof t.iban_last4 === "string" && b.iban_last4 !== t.iban_last4) return no(`the account on file for ${t.beneficiary_id} no longer ends in the signed ${t.iban_last4}`);
  }
  return null;
}

/** Why a payment whose approval window ended while it was being prepared (a read, a conversion) is not sent, or null: on the clock beginExecution judges it by, so a host clock set back meanwhile does not lengthen it. */
export const windowOver = (db: DB, t: { expires_at: string }, at: Date): string | null => (Date.parse(t.expires_at) > secureTimes(db, at).expiry.getTime() ? null : `the approved terms expired at ${t.expires_at}; nothing is sent, it needs a new approval`);
