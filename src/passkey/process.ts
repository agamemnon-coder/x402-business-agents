// What the runner does with each submission the relay hands it (tier 2 item 5). Nothing here trusts the relay:
// a body is hostile input until parsed, every signature is verified against the pinned public key, and only then
// does decide() run, in one transaction with the counter update and the stored signature.

import { BATCH_KIND, batchRemovalSha256, removeBatchLine } from "../policy/batch.js";
import { passkeyOwnersOn } from "../config/agents.js";
import { approvalHashOf, OWNERS_EXECUTE, ownerSignerOf, type OwnersExecuteTerms } from "../metal/ownersExecute.js";
import { loosens } from "../policy/rules.js";
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { countFailure, type FailureCode } from "./failures.js";
import { canonicalTerms, rejectionSha256, termsHash, type Terms } from "../lib/terms.js";
import { checkChanges, type PolicyChangeTerms } from "../executors/policyChange.js";
import { approvedAlternative, createProposal, decide, expireDue, type ProposalRow } from "../policy/approvals.js";
import { codeSha256, isEs256CoseKey, openWindow, OWNER_NEEDS_ES256, passkeyById, pendPasskey } from "./ledger.js";
import { sealRefusal } from "./seal.js";
import { takeCounter } from "./counter.js";
import { ML_DSA_COSE } from "./mlDsa.js";
import { carriesPrfOutput, PRF_OUTPUT_SENT } from "./pqLegGuard.js";
import { approvalRule, assertionSha256, verifyApprovalSignature, verifyEnrolmentResponse } from "./webauthn.js";
import { stoppedModelRefusal } from "./modelStatus.js";
import { securityKeyById } from "./securityKey.js";
import { ensureSecondKeyTables, factorsOf, secondKeyMessage, secondKeyReasons } from "../policy/secondKey.js";
import { personName } from "../lib/personName.js";
import { accountOf } from "../policy/samePeople.js";
import { deviceBoundRefusal, enrolmentRefusal } from "../policy/deviceBound.js";
import { browserConfirmRequired, notBrowserConfirmed } from "../policy/browserConfirmed.js";
import { isSpcAssertion } from "./spc.js";

/** One submission as the relay queued it. Only `ticket` and `body` are used; the body is checked from scratch. */
export interface InboxItem {
  ticket: string;
  kind: "assertion" | "registration" | "policy" | "policy_text" | "ask";
  proposal_id: string | null;
  body: string;
  received_at: string;
}

const B64URL = z.string().regex(/^[A-Za-z0-9_-]+$/);
/** The longest passkey signature, base64url: ML-DSA-87's 4627 bytes (src/passkey/mlDsa.ts). */
const SIGNATURE_B64_MAX = Math.ceil((ML_DSA_COSE[-50]!.signature * 4) / 3);
const CREDENTIAL = {
  id: B64URL.max(1024),
  rawId: B64URL.max(1024),
  type: z.literal("public-key"),
  clientExtensionResults: z.record(z.string(), z.unknown()),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
};
const AssertionBody = z.object({
  proposal_id: z.string().regex(/^(P-\d{4,}|C-[0-9a-f]{8})$/),
  terms_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Absent means approve (the phone pages before rejections never sent it). */
  decision: z.enum(["APPROVED", "REJECTED", "REMOVE_LINE"]).default("APPROVED"),
  /** REMOVE_LINE only: the line taken out of the batch (the passkey signs batchRemovalSha256(batch hash, line)). */
  line: z.string().regex(/^P-\d{4,}$/).optional(),
  /** The approval page's automation-bias signal (26 Nov): whether "Details" was opened before signing. Not signed. */
  rationale_viewed: z.boolean().optional(),
  credential: z.object({
    ...CREDENTIAL,
    response: z.object({
      // A signature is at most ML-DSA-87's, 4627 bytes: 6170 base64url characters (an ES256 one is about 96).
      clientDataJSON: B64URL.max(8192), authenticatorData: B64URL.max(8192), signature: B64URL.max(SIGNATURE_B64_MAX), userHandle: B64URL.max(512).optional(),
    }),
  }),
});
const RegistrationBody = z.object({
  code: z.string().max(32),
  credential: z.object({
    ...CREDENTIAL,
    response: z.object({
      clientDataJSON: B64URL.max(8192), attestationObject: B64URL.max(16384), transports: z.array(z.string().max(32)).max(8).optional(),
    }),
  }),
});

function parse<T>(schema: z.ZodType<T>, body: string): T | null {
  try {
    const r = schema.safeParse(JSON.parse(body));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export interface AssertionOutcome {
  /** cosigned: the first of two people's approvals (E1, four eyes); the proposal waits for a second person.
   *  second_key: one of the two keys of a high-risk payment (src/policy/secondKey.ts); it waits for the other. */
  status: "approved" | "cosigned" | "second_key" | "rejected" | "too_late" | "already" | "refused" | "removed";
  proposalId: string | null;
  message: string;
  /** For "already": the verdict the phone should see, the first outcome of this very signature if it was handled. */
  ack?: "approved" | "cosigned" | "rejected" | "executed" | "failed" | "too_late" | "already";
  /** For "removed": the batch of the other lines, filed anew; null when none is left. */
  nextBatch?: string | null;
  /** For a refused approval: why, as its code (./failures.ts). */
  failure?: FailureCode;
}

const DECIDED = new Set(["APPROVED", "EXECUTING", "EXECUTED", "FAILED"]);

/**
 * Automation bias (EU AI Act Art. 14(4)(b), 26 Nov): with a passkey approval the approval page reports whether the
 * person opened "Details" (the agent's reasons, the review, the exact terms) before signing (src/approve/client.ts
 * watchRationale). Once the signature is verified, and in the same transaction as the decision, the runner records it
 * as one of these two rows just before `proposal.approved` (or `proposal.cosigned`). It is what the page said, not
 * signed and not checked: a signal for the compliance evidence (PC-26), never a condition. A submission that does not
 * say (an older page, a rejection) records neither.
 */
export const RATIONALE_VIEWED = "approval.rationale_viewed";
export const RATIONALE_NOT_VIEWED = "approval.rationale_not_viewed";

/**
 * A passkey approval: verified against the proposal's own hash, then decide() with method passkey. `withPasskey` runs in
 * the same transaction, right after a passkey's counted signature is stored (approved, or one of several still to come):
 * what must be kept beside it (the post-quantum leg's signature, src/engine/host.ts approve) is kept with it or not at all.
 */
export async function processAssertion(db: DB, item: InboxItem, now = new Date(), withPasskey?: (proposalId: string) => void): Promise<AssertionOutcome> {
  // Anyone can post to the relay, so a submission whose signature was not verified never reaches the hash-chained
  // audit log (it would let strangers fill it, with their own text). The phone still gets the reason.
  const refuse = (code: FailureCode, proposalId: string | null, reason: string): AssertionOutcome => { countFailure(db, code, now); return { status: "refused", proposalId, message: reason, failure: code }; };
  // Refusals that say something about the ledger or about a verified signature are audited, in our own words.
  const refuseAudited = (code: FailureCode, proposalId: string, reason: string, credentialId?: string): AssertionOutcome => {
    audit(db, "system", "passkey.refused", proposalId, { reason, ticket: item.ticket, credential: credentialId ? credentialId.slice(0, 8) : null }, now);
    return refuse(code, proposalId, reason);
  };
  const body = parse(AssertionBody, item.body);
  if (!body) return refuse("malformed", null, "malformed submission");
  // The passkey's PRF output unlocks a post-quantum key (src/passkey/pqLegGuard.ts): it never leaves the browser, never stored here.
  if (carriesPrfOutput(body.credential)) return refuse("prf_output_sent", null, PRF_OUTPUT_SENT);
  const response = body.credential as AuthenticationResponseJSON;
  const sha = assertionSha256(response);
  const getProposal = (id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as ProposalRow | undefined;

  ensureSecondKeyTables(db);
  const seen = (db.prepare("SELECT proposal_id, outcome FROM passkey_assertions WHERE assertion_sha256 = ?").get(sha)
    ?? db.prepare("SELECT proposal_id, 'APPROVED' AS outcome FROM security_key_assertions WHERE assertion_sha256 = ?").get(sha)) as { proposal_id: string; outcome: string } | undefined;
  if (seen) {
    // Handled before (a restart, a resend): report what came of it; nothing runs again.
    const now_ = getProposal(seen.proposal_id)?.status;
    const ack = seen.outcome === "TOO_LATE" ? "too_late" : seen.outcome === "REJECTED" ? "rejected"
      : now_ === "EXECUTED" ? "executed" : now_ === "FAILED" ? "failed" : now_ === "PENDING_APPROVAL" ? "cosigned"
      // Closed since (sent back for a new signature, expired, superseded): its approval stands no more, so "approved" would be untrue.
      : now_ === "APPROVED" || now_ === "EXECUTING" ? "approved" : "already";
    return { status: "already", ack, proposalId: seen.proposal_id, message: `this signature was already handled: ${seen.proposal_id} is ${now_}` };
  }

  const p = getProposal(body.proposal_id);
  if (!p) return refuse("unknown_proposal", null, `no proposal ${body.proposal_id}`);
  if (body.decision === "REJECTED") return processRejection(db, item, p, response, sha, now);
  if (body.decision === "REMOVE_LINE") return processLineRemoval(db, item, p, body.line, response, sha, now);
  if (DECIDED.has(p.status)) return { status: "already", proposalId: p.proposal_id, message: `${p.proposal_id} is already ${p.status}` };
  // An EXPIRED proposal still gets its signature checked, so a late approval is recorded as too late (F1).
  if (p.status !== "PENDING_APPROVAL" && p.status !== "EXPIRED") return refuse("not_pending", p.proposal_id, `${p.proposal_id} is ${p.status}, not waiting for approval`);
  let intact: boolean;
  try {
    intact = termsHash(JSON.parse(p.terms_json) as Terms) === p.terms_sha256;
  } catch {
    intact = false;
  }
  if (!intact) return refuseAudited("terms_tampered", p.proposal_id, `the stored terms of ${p.proposal_id} no longer match their hash`);
  // The body names the terms it approves; one that names other terms than this proposal's is no approval, whatever was
  // signed (red team, 5 Dec 2026, PASSKEY-T14). Every page sends the proposal's own hash.
  if (body.terms_sha256 !== p.terms_sha256) return refuse("terms_hash_mismatch", p.proposal_id, `the approval names other terms than ${p.proposal_id}'s`);
  const alternative = approvedAlternative(db, p);
  if (alternative) return refuse("other_option_approved", p.proposal_id, `another option, ${alternative}, was already approved`);

  // A passkey, or a person's security key: the second key of a high-risk payment, never a key on its own.
  const asPasskey = passkeyById(db, response.id);
  const sk = asPasskey ? null : securityKeyById(db, response.id);
  const pk = asPasskey ?? sk;
  if (!pk) return refuse("unknown_passkey", p.proposal_id, "this passkey is not enrolled");
  if (pk.status !== "ACTIVE") return refuse("revoked_passkey", p.proposal_id, "this passkey was revoked");
  // A passkey row the enrolment ceremony did not seal (written straight into the ledger) decides nothing (finding 1.3).
  const unsealed = asPasskey ? sealRefusal(db, asPasskey) : null;
  if (unsealed) return refuse("unsealed_passkey", p.proposal_id, unsealed);
  if (sk && p.kind === OWNERS_EXECUTE) return refuse("not_owner", p.proposal_id, "a security key does not sign on chain");
  // Block 1: an owners_execute approval signs the account's Execute digest (checked against the terms), and only an
  // owner of that account counts; every other proposal signs its terms hash.
  let signedHash: string;
  try {
    signedHash = approvalHashOf(p);
  } catch (e) {
    return refuseAudited("verify_error", p.proposal_id, (e as Error).message.slice(0, 240));
  }
  if (p.kind === OWNERS_EXECUTE) {
    if (!passkeyOwnersOn()) return refuse("owner_signing_off", p.proposal_id, "on-chain owner signing is off (KIT11_PASSKEY_OWNERS)");
    // The account in the terms must be the one this world created with the two passkeys, not one a proposer named.
    const made = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'owners.account_created' ORDER BY seq DESC LIMIT 1").get() as { payload_json: string } | undefined;
    const account = made ? String((JSON.parse(made.payload_json) as { account?: unknown }).account ?? "") : "";
    if (account.toLowerCase() !== String((JSON.parse(p.terms_json) as { account?: unknown }).account ?? "").toLowerCase()) return refuse("wrong_account", p.proposal_id, "the account in these terms is not the passkey account this world created");
    let owner: string | null;
    try { owner = ownerSignerOf(JSON.parse(p.terms_json) as OwnersExecuteTerms, pk.public_key); } catch { owner = null; }
    if (!owner) return refuse("not_owner", p.proposal_id, "this passkey is not an owner of the account, so it cannot sign this on chain");
  }
  // With the signed terms, so a browser-confirmed (SPC) signature is checked against their payee and amount (src/passkey/spc.ts).
  const v = await verifyApprovalSignature(response, signedHash, pk, pk.counter, approvalRule(p.kind, undefined, JSON.parse(p.terms_json) as unknown));
  if (!v.ok) return refuse("bad_signature", p.proposal_id, v.reason);
  // A synced passkey approves nothing where the company requires device-bound approval keys (30 Nov, finding 5).
  const synced = deviceBoundRefusal(db, pk, v.backupEligible);
  if (synced) return refuseAudited("not_device_bound", p.proposal_id, synced, pk.credential_id);
  // A key of a model the FIDO Metadata Service reports revoked or compromised approves nothing new (P08-007).
  const stoppedModel = stoppedModelRefusal(db, pk.aaguid);
  if (stoppedModel) return refuseAudited("model_revoked", p.proposal_id, stoppedModel, pk.credential_id);
  // Above the company's amount, only a passkey signature the browser itself confirmed (SPC) approves a payment; a
  // security key, which cannot do SPC, is the second key of a high-risk payment and never the first (src/policy/browserConfirmed.ts).
  if (!sk && !isSpcAssertion(response) && browserConfirmRequired(db, p)) return refuseAudited("not_browser_confirmed", p.proposal_id, notBrowserConfirmed(db), pk.credential_id);

  const approver = `${pk.label} (${sk ? "security key" : "passkey"} ${pk.credential_id.slice(0, 8)})`;
  const passkey = { credentialId: pk.credential_id, assertionSha256: sha, factor: sk ? "security_key" as const : "passkey" as const };
  try {
    return db.transaction((): AssertionOutcome => {
      // First, and it decides: the key is still active and its counter still goes up (./counter.ts).
      const stopped = takeCounter(db, sk ? "security_keys" : "passkeys", pk.credential_id, v.newCounter);
      if (stopped) return refuse(stopped.code, p.proposal_id, stopped.reason);
      const current = getProposal(p.proposal_id)!;
      let result: "APPROVED" | "COSIGNED" | "EXPIRED";
      if (current.status === "EXPIRED") {
        audit(db, "human", "approval.too_late", p.proposal_id,
          { terms_sha256: p.terms_sha256, approver, method: "passkey", expires_at: p.expires_at, passkey: { credential_id: pk.credential_id, assertion_sha256: sha } }, now);
        result = "EXPIRED";
      } else {
        if (body.rationale_viewed !== undefined) {
          audit(db, "human", body.rationale_viewed ? RATIONALE_VIEWED : RATIONALE_NOT_VIEWED, p.proposal_id,
            { terms_sha256: p.terms_sha256, credential: pk.credential_id.slice(0, 8), reported_by: "the approval page, not signed" }, now);
        }
        const r = decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver, method: "passkey", signedSha256: signedHash, passkey }, now);
        result = r === "APPROVED" ? "APPROVED" : r === "PENDING_APPROVAL" ? "COSIGNED" : "EXPIRED";
      }
      if (sk) {
        db.prepare("INSERT INTO security_key_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(sha, p.proposal_id, pk.credential_id, p.terms_sha256, JSON.stringify(response), v.newCounter, now.toISOString());
      } else {
        db.prepare(
          `INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(sha, p.proposal_id, pk.credential_id, p.terms_sha256, JSON.stringify(response), v.newCounter, result === "EXPIRED" ? "TOO_LATE" : "APPROVED", now.toISOString());
        if (result !== "EXPIRED") withPasskey?.(p.proposal_id);
      }
      if (result === "COSIGNED") {
        // One key of a high-risk payment: the other is still to come (the approval page says which, and why).
        const reasons = secondKeyReasons(db, current, now);
        const f = reasons.length ? factorsOf(db, p.proposal_id, p.terms_sha256, personName(pk.label), accountOf(db, pk.credential_id)) : null;
        if (f && !(f.passkey && f.securityKey)) return { status: "second_key", proposalId: p.proposal_id, message: secondKeyMessage(reasons, { passkey: !!f.passkey, securityKey: !!f.securityKey }) };
      }
      if (result === "COSIGNED") return { status: "cosigned", proposalId: p.proposal_id, message: `${p.proposal_id}: 1 of 2 approvals (${pk.label}); a second person must approve it with their own passkey` };
      return result === "APPROVED"
        ? { status: "approved", proposalId: p.proposal_id, message: `${p.proposal_id} approved with ${approver}` }
        : { status: "too_late", proposalId: p.proposal_id, message: `${p.proposal_id} expired at ${p.expires_at}; nothing was approved` };
    }).immediate();
  } catch (e) {
    return refuseAudited("store_error", p.proposal_id, (e as Error).message.slice(0, 240), response.id);
  }
}

/**
 * A passkey rejection. Rejecting is always safe, so the stored terms need not still match their hash and another
 * option may already be approved; only the signature matters, over rejectionSha256(terms hash), which no approval
 * signature can ever match. A late or repeated rejection changes nothing.
 */
async function processRejection(db: DB, item: InboxItem, p: ProposalRow, response: AuthenticationResponseJSON, sha: string, now: Date): Promise<AssertionOutcome> {
  const refuse = (code: FailureCode, reason: string): AssertionOutcome => { countFailure(db, code, now); return { status: "refused", proposalId: p.proposal_id, message: reason }; };
  expireDue(db, now);
  const current = (db.prepare("SELECT status, expires_at FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { status: string; expires_at: string });
  if (current.status === "EXPIRED") return { status: "already", proposalId: p.proposal_id, message: `${p.proposal_id} expired at ${current.expires_at}; nothing to reject` };
  if (current.status !== "PENDING_APPROVAL") return { status: "already", proposalId: p.proposal_id, message: `${p.proposal_id} is already ${current.status}; nothing to reject` };

  const pk = passkeyById(db, response.id);
  if (!pk) return refuse("unknown_passkey", "this passkey is not enrolled");
  if (pk.status !== "ACTIVE") return refuse("revoked_passkey", "this passkey was revoked");
  const unsealed = sealRefusal(db, pk);
  if (unsealed) return refuse("unsealed_passkey", unsealed);
  const signed = rejectionSha256(p.terms_sha256);
  const v = await verifyApprovalSignature(response, signed, pk);
  if (!v.ok) return refuse("bad_signature", v.reason);

  const approver = `${pk.label} (passkey ${pk.credential_id.slice(0, 8)})`;
  try {
    return db.transaction((): AssertionOutcome => {
      const stopped = takeCounter(db, "passkeys", pk.credential_id, v.newCounter);
      if (stopped) return refuse(stopped.code, stopped.reason);
      decide(db, { proposalId: p.proposal_id, decision: "REJECTED", typedPrefix: p.terms_sha256.slice(0, 8), approver, method: "passkey", signedSha256: signed,
        passkey: { credentialId: pk.credential_id, assertionSha256: sha } }, now);
      db.prepare(
        `INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, 'REJECTED', ?)`,
      ).run(sha, p.proposal_id, pk.credential_id, p.terms_sha256, JSON.stringify(response), v.newCounter, now.toISOString());
      return { status: "rejected", proposalId: p.proposal_id, message: `${p.proposal_id} rejected with ${approver}; nothing will be paid` };
    }).immediate();
  } catch (e) {
    audit(db, "system", "passkey.refused", p.proposal_id, { reason: (e as Error).message.slice(0, 240), ticket: item.ticket, credential: pk.credential_id.slice(0, 8) }, now);
    return refuse("store_error", (e as Error).message.slice(0, 240));
  }
}

/**
 * The CFO takes one line out of a waiting batch before signing it (src/policy/batch.ts): the passkey signs
 * batchRemovalSha256(batch hash, line), which no approval or rejection signature can match. The batch is superseded and
 * a new batch of the other lines goes to the phone, with a new hash. A replay finds the batch no longer waiting.
 */
async function processLineRemoval(db: DB, item: InboxItem, p: ProposalRow, line: string | undefined, response: AuthenticationResponseJSON, sha: string, now: Date): Promise<AssertionOutcome> {
  const refuse = (code: FailureCode, reason: string): AssertionOutcome => { countFailure(db, code, now); return { status: "refused", proposalId: p.proposal_id, message: reason }; };
  if (p.kind !== BATCH_KIND) return refuse("malformed", `${p.proposal_id} is not a batch; only a line of a batch can be taken out`);
  if (!line) return refuse("malformed", "say which line to take out");
  if (p.status !== "PENDING_APPROVAL") return refuse("not_pending", `${p.proposal_id} is ${p.status}, not waiting for approval`);
  const pk = passkeyById(db, response.id);
  if (!pk) return refuse("unknown_passkey", "this passkey is not enrolled");
  if (pk.status !== "ACTIVE") return refuse("revoked_passkey", "this passkey was revoked");
  const unsealed = sealRefusal(db, pk);
  if (unsealed) return refuse("unsealed_passkey", unsealed);
  let signed: string;
  try {
    signed = batchRemovalSha256(p.terms_sha256, line);
  } catch (e) {
    return refuse("malformed", (e as Error).message);
  }
  const v = await verifyApprovalSignature(response, signed, pk);
  if (!v.ok) return refuse("bad_signature", v.reason);
  const by = `${pk.label} (passkey ${pk.credential_id.slice(0, 8)})`;
  try {
    // One step: the counter, the old batch closed, the new one filed and the row in the log, or none of it (24 Dec).
    return db.transaction((): AssertionOutcome => {
      const stopped = takeCounter(db, "passkeys", pk.credential_id, v.newCounter);
      if (stopped) return refuse(stopped.code, stopped.reason);
      const next = removeBatchLine(db, p.proposal_id, line, by, now);
      audit(db, "human", "batch.line_removed", p.proposal_id, { line, by, signed_sha256: signed, assertion_sha256: sha, credential: pk.credential_id.slice(0, 8), next_batch: next?.proposal_id ?? null }, now);
      return { status: "removed", nextBatch: next?.proposal_id ?? null, proposalId: p.proposal_id, message: next ? `${line} taken out; batch ${next.proposal_id} with the other ${next.terms_json ? (JSON.parse(next.terms_json) as { count: string }).count : "0"} payments waits for your Face ID` : `${line} taken out; nothing is left in the batch` };
    }).immediate();
  } catch (e) {
    audit(db, "system", "passkey.refused", p.proposal_id, { reason: (e as Error).message.slice(0, 240), ticket: item.ticket, credential: pk.credential_id.slice(0, 8) }, now);
    return refuse("store_error", (e as Error).message.slice(0, 240));
  }
}

const PolicyBody = z.object({ canonical: z.string().max(8192), terms_sha256: z.string().regex(/^[0-9a-f]{64}$/), credential: AssertionBody.shape.credential });
const POLICY_ID = /^C-[0-9a-f]{8}$/;
const POLICY_MAX_TTL_MS = 15 * 60 * 1000;

/**
 * A CFO policy change made on the phone: the page wrote the terms and the passkey signed their hash. The runner
 * checks the terms against the current policy and verifies the signature first; only then does the change become a
 * proposal, approved by that same signature (method passkey). Nothing unsigned ever becomes a proposal.
 */
export async function processPolicyRequest(db: DB, item: InboxItem, now = new Date()): Promise<AssertionOutcome> {
  const refuse = (code: FailureCode, reason: string): AssertionOutcome => { countFailure(db, code, now); return { status: "refused", proposalId: null, message: reason }; };
  const body = parse(PolicyBody, item.body);
  if (!body) return refuse("malformed", "malformed submission");
  let terms: PolicyChangeTerms;
  try {
    terms = JSON.parse(body.canonical) as PolicyChangeTerms;
    if (canonicalTerms(terms) !== body.canonical || termsHash(terms) !== body.terms_sha256) return refuse("terms_hash_mismatch", "the terms do not hash to the signed hash");
  } catch {
    return refuse("malformed", "malformed submission");
  }
  if (terms.kind !== "policy_change" || !Array.isArray(terms.changes) || typeof terms.reason !== "string" || terms.reason.length > 500) return refuse("malformed", "malformed submission");
  if (!POLICY_ID.test(terms.proposal_id)) return refuse("policy_invalid", "a policy change made on the phone has an id like C-0a1b2c3d");
  const left = Date.parse(terms.expires_at) - now.getTime();
  if (!(left > 0) || left > POLICY_MAX_TTL_MS) return refuse("policy_invalid", "a policy change must expire within 15 minutes");
  const response = body.credential as AuthenticationResponseJSON;
  const asAssertion: InboxItem = { ...item, kind: "assertion", proposal_id: terms.proposal_id, body: JSON.stringify({ proposal_id: terms.proposal_id, terms_sha256: body.terms_sha256, credential: response }) };
  const existing = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(terms.proposal_id) as { terms_sha256: string } | undefined;
  // A resend of the same signed change is answered like any repeated approval; another change may not reuse the id.
  if (existing) return existing.terms_sha256 === body.terms_sha256 ? processAssertion(db, asAssertion, now) : refuse("policy_exists", `${terms.proposal_id} already exists`);
  try {
    checkChanges(db, terms.changes, now);
  } catch (e) {
    return refuse("policy_invalid", (e as Error).message);
  }
  // The phone's page comes from the relay; a compromised one could slip a loosening into any Face ID prompt. So the
  // phone may only tighten; loosening is proposed on the runner and approved like any proposal (review N2).
  const looser = (terms.changes as { key: string; label?: string; from: string; to: string }[]).filter(loosens);
  if (looser.length) {
    return refuse("policy_loosens", `the phone can only tighten the CFO policy; ${looser.map((c) => c.label ?? c.key).join(", ")} would loosen it. Propose that on the runner (npm run policy -- set …) and approve it with Face ID`);
  }
  const pk = passkeyById(db, response.id);
  if (!pk || pk.status !== "ACTIVE") return refuse("unknown_passkey", "this passkey is not the enrolled one");
  const unsealed = sealRefusal(db, pk);
  if (unsealed) return refuse("unsealed_passkey", unsealed);
  const v = await verifyApprovalSignature(response, body.terms_sha256, pk);
  if (!v.ok) return refuse("bad_signature", v.reason);
  createProposal(db, { terms, createdBy: "human" }, now);
  return processAssertion(db, asAssertion, now);
}

export interface RegistrationOutcome {
  status: "enrolled" | "pending" | "refused";
  message: string;
  credentialId: string | null;
}

/** A new passkey: the window must be open, the code right, and the passkey created against the window. */
export async function processRegistration(db: DB, item: InboxItem, opts: { label: string }, now = new Date()): Promise<RegistrationOutcome> {
  // Only a submission with the right code is audited (it came from whoever holds the code), in our own words.
  const refuse = (code: FailureCode, reason: string): RegistrationOutcome => { countFailure(db, code, now); return { status: "refused", message: reason, credentialId: null }; };
  const refuseAudited = (code: FailureCode, reason: string, detail = reason): RegistrationOutcome => {
    audit(db, "system", "passkey.enrol_refused", null, { reason, ticket: item.ticket }, now);
    return refuse(code, detail);
  };
  const body = parse(RegistrationBody, item.body);
  if (!body) return refuse("malformed", "malformed submission");
  if (carriesPrfOutput(body.credential)) return refuse("prf_output_sent", PRF_OUTPUT_SENT);
  const response = body.credential as RegistrationResponseJSON;
  const pinned = passkeyById(db, response.id);
  if (pinned?.status === "ACTIVE") return { status: "enrolled", message: `passkey ${response.id.slice(0, 8)} is enrolled for ${pinned.label}`, credentialId: pinned.credential_id };
  const waiting = db.prepare("SELECT fingerprint FROM passkey_pending WHERE credential_id = ?").get(response.id) as { fingerprint: string } | undefined;
  if (waiting) return { status: "pending", message: `passkey created, fingerprint ${waiting.fingerprint}; it counts once the runner confirms that fingerprint`, credentialId: response.id };
  const w = openWindow(db, now);
  if (!w) return refuse("no_enrol_window", "no enrolment window is open; ask for a new code");
  // The relay checked the code too; the runner does not rely on that.
  if (codeSha256(body.code) !== w.code_sha256) return refuse("wrong_enrol_code", "wrong enrolment code");
  const v = await verifyEnrolmentResponse(response, w);
  if (!v.ok) return refuseAudited("enrol_verify_failed", "the new passkey did not verify against the enrolment window", v.reason);
  if (v.credentialId !== response.id) return refuseAudited("enrol_credential_mismatch", "the credential id does not match the new passkey");
  // #578: with on-chain owner signing on, every passkey is an owner of the smart account, which takes ES256 (P-256) only.
  // A phone may make another kind whatever the page asked for; it is refused here, before anything is kept.
  if (passkeyOwnersOn() && !isEs256CoseKey(v.publicKey)) return refuseAudited("owner_needs_es256", OWNER_NEEDS_ES256);
  // Device-bound approval keys and the allowlist of authenticator models (30 Nov, finding 5): checked before it is kept.
  const unsafe = stoppedModelRefusal(db, v.aaguid);
  if (unsafe) return refuseAudited("model_revoked", unsafe);
  const unfit = enrolmentRefusal(db, { backupEligible: v.backupEligible, aaguid: v.aaguid });
  if (unfit) return refuseAudited(unfit.startsWith("this passkey is backup") ? "not_device_bound" : "aaguid_not_allowed", unfit);
  let fingerprint: string;
  try {
    fingerprint = pendPasskey(db, {
      window: w, credentialId: v.credentialId, publicKey: v.publicKey, counter: v.counter, transports: v.transports,
      aaguid: v.aaguid, registrationJson: JSON.stringify(response), label: w.label ?? opts.label,
    }, now);
  } catch (e) {
    return refuseAudited("enrol_store_error", (e as Error).message.slice(0, 240));
  }
  // Not pinned yet: the person on the runner confirms the fingerprint the phone shows (security review M3).
  return { status: "pending", message: `passkey created, fingerprint ${fingerprint}; it counts once the runner confirms that fingerprint`, credentialId: v.credentialId };
}
