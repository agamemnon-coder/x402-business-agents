// Hash first (security hardening, 19 November). An executor that moves money calls this before anything outside
// Purser: no balance read, no chain read, no login. The execution guard (beginExecution, src/policy/approvals.ts) checks
// the same again inside its write lock, together with expiry, the hub gate and the executor's own preconditions; this
// earlier check only makes sure a proposal whose stored terms no longer hash to what was signed, or that nobody
// approved, never reaches Airwallex or the chain at all. The Airwallex soak of 19 November found the invoice executor
// reading GET /balances/current before it refused a tampered proposal (docs/security/2026-11-19-hardening.md).

import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { audit } from "../audit/log.js";
import { REFUSED_UNSIGNED, resuming, unsignedRefusal } from "./approvals.js";
import { approvalSignatureRefusal, resumeRefusal } from "./signedApproval.js";
import { notaryRefusalDetail } from "../notary/guard.js";
import { recordBlocked } from "./blocked.js";
import { cooldownRefusal } from "./cooldown.js";
import { payeeCheckRefusal } from "./payeeCheck.js";
import { CANARY_CHECKED_AT_CREATE, canaryHold, tripCanary } from "./canary.js";

/**
 * Why the stored terms of `proposalId` are not the terms that were approved, or null when they are: an approval on
 * record, and the stored terms hashing to both the stored hash and the hash the approval records. Reads the ledger only.
 */
export function signedHashRefusal(db: DB, proposalId: string): string | null {
  const p = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; terms_sha256: string } | undefined;
  if (!p) return `no proposal ${proposalId}`;
  const a = db.prepare("SELECT approved_sha256, decision FROM approvals WHERE proposal_id = ?").get(proposalId) as { approved_sha256: string; decision: string } | undefined;
  if (!a || a.decision !== "APPROVED") return `${proposalId} has no approval`;
  let recomputed: string | null;
  try {
    recomputed = termsHash(JSON.parse(p.terms_json) as Terms);
  } catch {
    recomputed = null;
  }
  return recomputed !== null && recomputed === p.terms_sha256 && recomputed === a.approved_sha256 ? null : `${proposalId}: terms do not match the approved hash ${a.approved_sha256}`;
}

/**
 * Throws unless `proposalId` may run on the terms that were signed: approved (or a failed or interrupted run of an
 * approved one), with an approval on record, and stored terms that hash to the approved hash. Call it first, before
 * any outside call; the messages are the execution guard's own. `notaries: false`: every check but the notaries'
 * co-signatures, which askNotaries (src/notary/client.ts) runs before it asks any notary, so no terms or assertions leave
 * Purser for a payment this would stop (money-path review, 4 Dec, finding 2).
 */
export function hashFirst(db: DB, proposalId: string, now = new Date(), o: { notaries?: boolean } = {}): void {
  const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined;
  if (!p) throw new Error(`no proposal ${proposalId}`);
  // As in beginExecution: APPROVED or FAILED starts a run; EXECUTING only as a restart's resume.
  const runnable = p.status === "APPROVED" || p.status === "FAILED" || (p.status === "EXECUTING" && resuming.has(db, proposalId));
  if (!runnable) throw new Error(`${proposalId} is ${p.status}, not approved`);
  const why = signedHashRefusal(db, proposalId);
  // Outside audit 2.1: an APPROVED proposal refused here is recorded as blocked at execution (src/policy/blocked.ts).
  if (why) {
    recordBlocked(db, proposalId, why);
    throw new Error(why);
  }
  // The canary tripwire (./canary.ts): terms that carry a canary account, name a payee whose account is one, or pay a
  // document a canary was found in (also after they were filed), reach nothing outside Purser either; recorded, as the
  // execution guard records it. A restart's resume of a kind whose executor asks the same at every create
  // (CANARY_CHECKED_AT_CREATE) goes on, so its lookup by request id and adoption still run; a fresh send is refused there.
  const stored = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as { kind?: unknown };
  const canary = canaryHold(db, stored);
  if (canary) {
    const words = `${proposalId}: ${canary.hit ? tripCanary(db, { agent: "executor", where: "execution (before any outside call)", documentSha256: canary.doc, hit: canary.hit, subject: proposalId }, now) : canary.words}`;
    const lookUpOnly = p.status === "EXECUTING" && typeof stored.kind === "string" && CANARY_CHECKED_AT_CREATE.has(stored.kind);
    if (!lookUpOnly) {
      recordBlocked(db, proposalId, words);
      throw new Error(words);
    }
  }
  // 20 Nov (security review, finding 1): and the stored signatures behind the approval verify over these exact terms,
  // so an approval row nobody signed never reaches Airwallex or the chain either. The refusal is recorded, as the
  // execution guard records it. A restart's resume whose payout may be out goes on, to look it up (resumeRefusal).
  if (p.status === "EXECUTING") {
    const why = resumeRefusal(db, proposalId);
    if (!why) return;
    db.transaction(() => { audit(db, "system", REFUSED_UNSIGNED, proposalId, { reason: why.slice(0, 400), at: "on a restart, before any outside call", check: "unsigned" }); }).immediate();
    throw new Error(unsignedRefusal(why));
  }
  // 30 Nov (layer 4): a payment in the CFO's cancel window reaches nothing outside Purser either; a wait, not recorded.
  const waiting = p.status === "APPROVED" ? cooldownRefusal(db, proposalId, now) : null;
  if (waiting) throw new Error(waiting);
  // v1.7.0: a payee check the CFO signed (terms v2) that says no_match, or is older than the policy allows, reaches
  // nothing outside Purser either (src/policy/payeeCheck.ts); recorded as blocked, as the execution guard records it.
  const signedTerms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as { schema?: unknown; payee_check?: unknown };
  const payee = payeeCheckRefusal(db, signedTerms, now);
  if (payee) {
    recordBlocked(db, proposalId, `${proposalId}: ${payee}`);
    throw new Error(`${proposalId}: ${payee}`);
  }
  // 4 Dec: and, above the first tier of the company's notary policy, enough approval notaries' co-signatures (src/notary/guard.ts).
  const sig = approvalSignatureRefusal(db, proposalId);
  const notary = sig || o.notaries === false ? null : notaryRefusalDetail(db, proposalId, now);
  const unsigned = sig ?? notary?.reason ?? null;
  if (unsigned) {
    db.transaction(() => { audit(db, "system", REFUSED_UNSIGNED, proposalId, { reason: unsigned.slice(0, 400), at: "before any outside call", check: sig ? "unsigned" : notary!.check }); }).immediate();
    recordBlocked(db, proposalId, unsignedRefusal(unsigned), new Date(), sig ? "unsigned" : notary!.check);
    throw new Error(unsignedRefusal(unsigned));
  }
}
