// Proposal -> approval -> execution (build plan 2.3). A person approves the hash of the exact terms;
// the executor runs only if the stored terms still hash to what was approved, once.

import { allRailsTermsRefusal } from "./allRails.js";
import { ALONE_CAP_HELD, aloneCapRefusal, gatewayAloneRefusal } from "./aloneCap.js";
import { confirmationRefusal } from "./confirmationGate.js";
import { approvalHashOf } from "../metal/ownersExecute.js";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { guardHoldRefusal } from "./guardHold.js";
import { audit, type Actor } from "../audit/log.js";
import { auditChainRefusal } from "../audit/intact.js";
import { checkpointRefusal } from "../audit/checkpointer.js";
import { loosens } from "./loosens.js";
import type { DB } from "../db/open.js";
import { correctedStop } from "../lib/correctionFields.js";
import { prefixMatches, rejectionSha256, termsHash, type Terms } from "../lib/terms.js";
import { EARLIER_COUNTED, earlierRead, fourEyes } from "./fourEyes.js";
import { PAYMENT_KINDS } from "./paymentOf.js";
import { proposerOf, sodChanges, sodThreshold } from "./policySod.js";
import { recordFactor, samePayee, secondKeyReasons, type PaymentTerms } from "./secondKey.js";
import { policyVersion } from "./versions.js";
import { currentOrigin } from "../provenance/origin.js";
import { hubGateRefusal } from "../hub/gate.js";
import { hubDecisionsEnabled } from "../hub/config.js";
import { BATCH_KIND, BATCHABLE, openBatchOf, verifyBatch } from "./batchLines.js";
import { aloneDecision, plainCents } from "./withinLimit.js";
import { checkWindows } from "../world/settings.js";
import { SPLIT_DAYS } from "../config/checkNumbers.js";
import { fromCents } from "../lib/money.js";
import { aloneLimitInForce, sourceWords } from "./aloneLimit.js";
import { practiceAloneRefusal, practiceLimitInForce } from "./practiceAlone.js";
import { aloneGate } from "./aloneGate.js";
import { ANOMALY_HELD, ANOMALY_SCORED, anomalyCodes, anomalyReasons, anomalyScore } from "./anomaly.js";
import { twoPeopleReason, twoPeopleWhy, withTwoPeople } from "./usualAmount.js";
import { sentUnread } from "../payouts/sentBeforeRestore.js";
import { ALONE_KINDS, approvalSignatureRefusal, pausedSinceApproval, payoutUnderWay, POLICY_METHOD, resumeRefusal, WITHIN_LIMIT } from "./signedApproval.js";
import { typedApprovalRefusal } from "./typedApproval.js";
import { notaryRefusalDetail } from "../notary/guard.js";
import { requestedInside } from "../engine/requestedBy.js";
import { blockedApprovals, recordBlocked } from "./blocked.js";
import { payeeCheckRefusal } from "./payeeCheck.js";
import { proposalParties } from "./proposalParties.js";
import { personName, samePerson } from "../lib/personName.js";
import { accountOf, sameSigner } from "./samePeople.js";
import { atOnceToRecord, CANCEL_WINDOW, CANCELLED_EVENT, cancelWindowOf, COOLDOWN_KINDS, cooldownRefusal, signedBatchOf, windowToRecord } from "./cooldown.js";
import { CANARY_CHECKED_AT_CREATE, canaryHold, canaryIn, canaryOfTerms, canaryTrippedFor, documentOf, recordCanaryTrip, tripCanary } from "./canary.js";
import { STRUCTURING_HELD, structuringRefusal } from "./structuring.js";
import { learnedRefusal } from "../learning/guard.js";
import { pastSignBy } from "./loosenWait.js";
import { SECURE_TIME_REQUIRED, secureTimeRefusal, secureTimes } from "../time/secureClock.js";
import { SECOND_CHANNEL_REFUSED, secondChannelRefusal } from "./secondChannel.js";
import { MEASURED_ENGINE_REFUSED, measuredEngineRefusal } from "./measuredEngine.js";
import { BANK_KEY_REFUSED, bankKeyRefusal, bankKeyResumeRefusal } from "../bankkey/vault.js";
import { coolingRefusal } from "./payeeCooling.js";
import { callbackRefusal } from "./callbackVerify.js";
import { VOP_HELD, vopHold, vopRefusal } from "./vop.js";
import { cloneHoldRefusal } from "./cloneHold.js";
import { creditedAloneRefusal } from "./creditHold.js";
import { refusedBefore } from "./refusedBefore.js";
import { CLONE_LOOKUP_ONLY, invoiceRefusal } from "./letGo.js";
import { outsideRefusal } from "./paidOutside.js";
import { directDebitRefusal, everCollected } from "./debitHold.js";
import { ANOMALY_MODEL_HELD, anomalyModelHold } from "../fraudmodel/gate.js";
import { FRAUD_INTEL_HELD, fraudIntelHold } from "../fraudintel/ledger.js";
import { recordHeldAtFiling, sanctionsAtFiling, sanctionsExecutionRefusal, sanctionsWithinLimitHold, sanctionsCreateHold, SANCTIONS_HELD, SANCTIONS_LOOKUP_ONLY } from "../compliance/sanctions/gate.js";
import { outsideRecord } from "./outsideRecord.js";
import { awaitsFirstSignature } from "./testSupplier.js";
import { mandateChainGate } from "../ap2/gate.js";
import { executionRefusal as termsV3ExecutionRefusal, filingRefusal as termsV3FilingRefusal } from "./termsV3.js";

export type ProposalStatus =
  | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXPIRED" | "SUPERSEDED"
  | "EXECUTING" | "EXECUTED" | "FAILED" | "NEEDS_REAPPROVAL";

// NEEDS_REAPPROVAL is terminal: the terms can no longer run, a new proposal is needed. Besides an execution that ends
// there, code closes a proposal there before it runs when its executor's guard shows the terms can never run (dry-179:
// "spent moved … a new one is needed"); that moves no money and runs nothing (closeAsStale).
const ALLOWED: Record<ProposalStatus, ProposalStatus[]> = {
  PENDING_APPROVAL: ["APPROVED", "REJECTED", "EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL"],
  APPROVED: ["EXECUTING", "EXPIRED", "NEEDS_REAPPROVAL"],
  EXECUTING: ["EXECUTED", "FAILED", "NEEDS_REAPPROVAL"],
  FAILED: ["EXECUTING", "EXPIRED", "NEEDS_REAPPROVAL"],
  REJECTED: [],
  EXPIRED: [],
  SUPERSEDED: [],
  EXECUTED: [],
  NEEDS_REAPPROVAL: [],
};

export interface ProposalRow {
  proposal_id: string;
  kind: string;
  terms_json: string;
  terms_sha256: string;
  created_by: string;
  status: ProposalStatus;
  expires_at: string;
}

function get(db: DB, id: string): ProposalRow {
  const row = db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as ProposalRow | undefined;
  if (!row) throw new Error(`no proposal ${id}`);
  return row;
}

/** Moves a proposal from one status to another; refuses any transition the state machine does not list. */
function transition(db: DB, id: string, from: ProposalStatus, to: ProposalStatus): void {
  if (!ALLOWED[from].includes(to)) throw new Error(`illegal transition ${from} -> ${to} for ${id}`);
  const r = db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ? AND status = ?").run(to, id, from);
  if (r.changes !== 1) throw new Error(`${id} is no longer ${from}`);
}

export function nextProposalId(db: DB): string {
  const n = (db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n;
  return `P-${String(n + 1).padStart(4, "0")}`;
}

/** A proposal refused at filing; nothing was written. `byGuard`: by the caller's own guard inside the transaction (another plan of the bill, say). */
export class ProposalRefused extends Error {
  constructor(readonly reason: string, readonly byGuard = false) { super(`proposal refused: ${reason}`); this.name = "ProposalRefused"; }
}

/**
 * Files a proposal. proposal.created records the origin in force (D24; review, 2 November): an agent's Claude run when
 * an agent planned it, the CFO's command (`npm run licence`) when a person started it, code's rule, or null when
 * nothing set one. created_by stays the role that owns the proposal (four eyes reads it); the origin says who started it.
 */
export function createProposal(
  db: DB,
  args: { terms: Terms; createdBy: Actor; evidence?: Json; explanation?: string; guard?: (db: DB) => string | null; assignId?: boolean },
  now = new Date(),
): ProposalRow {
  const origin = currentOrigin();
  // The canary tripwire (src/policy/canary.ts): terms, evidence or explanation that carry a canary account, or a payment
  // of a document a canary was already found in, are never filed. The trip is recorded first, in its own transaction, so
  // this refusal cannot roll it back.
  const doc = documentOf(db, args.terms);
  const hit = canaryOfTerms(db, args.terms) ?? canaryIn({ evidence: args.evidence ?? null, explanation: args.explanation ?? null });
  if (hit) throw new ProposalRefused(tripCanary(db, { agent: String(args.createdBy), where: "proposal", documentSha256: doc, hit, subject: typeof args.terms.proposal_id === "string" ? args.terms.proposal_id : doc }, now));
  if (doc && canaryTrippedFor(db, doc)) throw new ProposalRefused(`canary_tripped: a canary account was found in this payment's document (${doc.slice(0, 16)}…); nothing from it is filed, a person looks first`);
  // Sanctions screening (src/compliance/sanctions/gate.ts, 21 Dec 2026), every payee on every rail: a payee exactly on an
  // official list is never filed (the refusal recorded first, on its own, as a canary trip is); a close match is filed
  // with the listed names at the head of its explanation, so the person deciding reads them, and is never paid alone.
  const sanctions = sanctionsAtFiling(db, args.terms, typeof args.terms.proposal_id === "string" ? args.terms.proposal_id : "proposal", now);
  if (sanctions && "refused" in sanctions) throw new ProposalRefused(sanctions.refused);
  const explanation = sanctions && "held" in sanctions ? `${sanctions.held}${args.explanation ? `\n\n${args.explanation}` : ""}` : args.explanation;
  return db.transaction(() => {
    // A caller's guard runs inside the write lock (BEGIN IMMEDIATE), so no other run can file between its check and the insert.
    const refused = args.guard?.(db) ?? null;
    if (refused) throw new ProposalRefused(refused, true);
    // 30 Nov (security review finding 2): a payment for a person is filed only with a confirmation channel, or opted out.
    const unconfirmed = confirmationRefusal(db, args.terms as { kind?: unknown; amount?: unknown; currency?: unknown });
    if (unconfirmed) throw new ProposalRefused(unconfirmed);
    // assignId: the number is taken inside the same lock, so two runs filing at once (two connections) never pick the
    // same one (Opus re-review, 2 November); the terms, and so their hash, carry the number taken here.
    const numbered: Terms = args.assignId ? { ...args.terms, proposal_id: nextProposalId(db) } : args.terms;
    // 30 Nov: a supplier payment far above what its payee is usually paid carries the requirement of a second person
    // in the terms the passkeys sign (src/policy/usualAmount.ts), read inside this lock, whichever path filed it.
    const terms: Terms = withTwoPeople(db, numbered, now);
    // P08-014: v3 terms name this ledger and the CFO policy in force now (src/policy/termsV3.ts), or are not filed.
    const v3 = termsV3FilingRefusal(db, terms);
    if (v3) throw new ProposalRefused(v3);
    const sha = termsHash(terms);
    const policy = policyVersion(db, now);
    db.prepare(
      `INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, evidence_json, explanation, status, expires_at, created_at, policy_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?)`,
    ).run(
      terms.proposal_id, terms.kind, JSON.stringify(terms), sha, args.createdBy,
      args.evidence === undefined ? null : JSON.stringify(args.evidence), explanation ?? null,
      terms.expires_at, now.toISOString(), policy.version,
    );
    audit(db, args.createdBy, "proposal.created", terms.proposal_id, { kind: terms.kind, terms_sha256: sha, policy_version: policy.version, origin: (origin as Json | null) ?? null, ...proposalParties(db, terms, args.createdBy, origin), ...(terms.two_people !== undefined && terms.two_people !== args.terms.two_people ? { two_people: terms.two_people } : {}) }, now);
    // 2 Dec (should-fix 6): an outside agent's key id (the engine's propose, src/engine/requestedBy.ts withRequester), in
    // this same transaction: the proposal and who asked for it are written together, or neither. Last, so nothing after it fails.
    if (sanctions && "held" in sanctions) recordHeldAtFiling(db, terms.proposal_id, sanctions.screening, now);
    requestedInside(db, terms.proposal_id);
    return get(db, terms.proposal_id);
  }).immediate();
}

/** Whether its time ran out at `now`: compared as instants, not strings ("…00Z" and "…00.000Z" are the same moment). */
const timeIsUp = (p: Pick<ProposalRow, "expires_at">, now: Date): boolean => !(Date.parse(p.expires_at) > now.getTime());
/** The same rule for a reader that only asks (src/ap/correct.ts): expireDue marks it the next time it runs. Never earlier than the verified floor. */
export const pastExpiry = (db: DB, p: Pick<ProposalRow, "expires_at">, local: Date): boolean => timeIsUp(p, secureTimes(db, local).expiry);

/** Also an unsigned loosening whose terms outlive its waiting time: it is signed within the usual time, or not at all (./loosenWait.ts). */
const isOver = (p: ProposalRow, now: Date): boolean => timeIsUp(p, now) || (p.status === "PENDING_APPROVAL" && pastSignBy(p, now));

function expireIfDue(db: DB, p: ProposalRow, now: Date): boolean {
  if (!isOver(p, now)) return false;
  if (p.status === "PENDING_APPROVAL" || p.status === "APPROVED" || p.status === "FAILED") {
    transition(db, p.proposal_id, p.status, "EXPIRED");
    audit(db, "system", "proposal.expired", p.proposal_id, { expires_at: p.expires_at }, now);
  }
  return true;
}

/**
 * One request whose time to be signed has passed is closed now (24 Dec): its bill is filed anew, and must not wait for the
 * next sync to notice. Only one that still waits: never an approved, running, failed or filed payment. True: it is closed.
 */
export function lapseWaiting(db: DB, proposalId: string, local: Date): boolean {
  return db.transaction((): boolean => {
    const p = db.prepare("SELECT * FROM proposals WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'").get(proposalId) as ProposalRow | undefined;
    return !!p && expireIfDue(db, p, secureTimes(db, local).expiry);
  }).immediate();
}

/**
 * Price options replace the same mandates; once one is approved, the others must never be (the executor would
 * refuse them on chain anyway, and supersedes them after it runs). Returns the approved alternative, if any.
 */
export function approvedAlternative(db: DB, p: Pick<ProposalRow, "proposal_id" | "kind" | "terms_json">): string | null {
  if (p.kind !== "mandate_replace") return null;
  const replaced = (json: string) => {
    const steps = (JSON.parse(json) as { steps?: { replaces_credential_hash?: string }[] }).steps ?? [];
    return steps.map((s) => s.replaces_credential_hash).filter((h): h is string => typeof h === "string");
  };
  const mine = new Set(replaced(p.terms_json));
  const others = db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE kind = 'mandate_replace' AND status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED') AND proposal_id != ?")
    .all(p.proposal_id) as { proposal_id: string; terms_json: string }[];
  return others.find((o) => replaced(o.terms_json).some((h) => mine.has(h)))?.proposal_id ?? null;
}

/** The kinds whose approval says that the earlier payments to its payee were counted (src/policy/fourEyes.ts approvedBeforeParts). */
const countsEarlier = (kind: string): boolean => PAYMENT_KINDS.has(kind) || kind === BATCH_KIND;

export type Decision = "APPROVED" | "REJECTED";
export type ApprovalMethod = "web" | "cli" | "telegram" | "passkey";

export interface DecideArgs {
  proposalId: string;
  decision: Decision;
  typedPrefix: string;
  approver: string;
  method: ApprovalMethod;
  note?: string;
  /** Method passkey: the full hash the passkey signed (its WebAuthn challenge), already verified by the caller: the
   *  terms hash to approve, rejectionSha256(terms hash) to reject. */
  signedSha256?: string;
  /** Method passkey: which credential signed, and the hash of the stored assertion; factor: a passkey (the default) or a
   *  security key, which only ever counts as the second key of a high-risk payment (src/policy/secondKey.ts). */
  passkey?: { credentialId: string; assertionSha256: string; factor?: "passkey" | "security_key" };
}

/**
 * A person's decision. To approve, their passkey signed the full hash of the exact terms (method passkey), and nothing
 * else approves: no typed hash prefix, with a passkey enrolled or without one (./typedApproval.ts). To reject, a passkey
 * signs the rejection hash derived from it, or the person types the first 8 hex characters of the hash they saw. A wrong
 * prefix or a signature over other terms records nothing. What Purser's code pays alone within the CFO's signed limit is
 * another decision (approveWithinLimit).
 */
export function decide(db: DB, args: DecideArgs, now = new Date()): ProposalStatus {
  if (args.method === "passkey") {
    if (!args.signedSha256) throw new Error("a passkey decision needs the signed hash");
    if (!args.passkey) throw new Error("a passkey decision needs the signing credential");
  }
  // A passkey is the only way to approve: a typed hash prefix is not a secret (the relay shows every pending hash), so the
  // CLI and the local page may still reject, never approve (security review H1; since 22 December also while no passkey is
  // enrolled, so a ledger without one, or with its passkey rows deleted, approves nothing).
  if (args.decision === "APPROVED" && args.method !== "passkey") {
    if (db.prepare("SELECT 1 FROM passkeys WHERE status = 'ACTIVE'").get()) throw new Error("a passkey is enrolled: approve with it (Face ID on the phone); a typed hash prefix can only reject");
    const typed = typedApprovalRefusal(db);
    if (typed) throw new Error(typed);
  }
  const passkey = args.passkey && { credential_id: args.passkey.credentialId, assertion_sha256: args.passkey.assertionSha256 };
  return db.transaction((): ProposalStatus => {
    const p = args.decision === "APPROVED" ? ofSignedKind(get(db, args.proposalId)) : get(db, args.proposalId);
    if (p.status !== "PENDING_APPROVAL") throw new Error(`${p.proposal_id} is ${p.status}, not waiting for approval`);
    // A payment in a waiting batch is decided with its batch only: the CFO signs the list, not the line on its own.
    const inBatch = BATCHABLE.has(p.kind) ? openBatchOf(db, p.proposal_id) : null;
    if (inBatch) throw new Error(`${p.proposal_id} is in batch ${inBatch}: approve or reject the batch (or take it out of the batch first)`);
    if (args.method === "passkey") {
      // An approval signs the terms hash; a rejection signs the hash derived from it, so neither passes as the other.
      if (args.decision === "REJECTED" && args.signedSha256 === p.terms_sha256) throw new Error("a passkey rejection signs the rejection hash, not the terms hash");
      const expected = args.decision === "APPROVED" ? approvalHashOf(p) : rejectionSha256(p.terms_sha256);
      if (args.signedSha256 !== expected) throw new Error(`the passkey signed other terms than ${p.proposal_id}'s`);
    }
    // 4 Dec (secure time, src/time/secureClock.ts): never earlier than a verified floor, so a clock set back revives nothing.
    if (expireIfDue(db, p, secureTimes(db, now).expiry)) {
      // A decision that arrives after the terms ran out records who tried, and approves nothing.
      audit(db, "human", "approval.too_late", p.proposal_id,
        { terms_sha256: p.terms_sha256, approver: args.approver, method: args.method, expires_at: p.expires_at, ...(passkey ? { passkey } : {}) }, now);
      return "EXPIRED";
    }
    if (!prefixMatches(p.terms_sha256, args.typedPrefix)) throw new Error("typed prefix does not match the terms hash");
    // A learned suggestion that loosens the policy (posture review, 4 Dec; src/learning/guard.ts): not inside its
    // cooling-off, and only by the CFO's passkey. A rejection is never held back.
    if (args.decision === "APPROVED") {
      const learned = learnedRefusal(p as ProposalRow & { created_at: string }, args.method, now);
      if (learned) throw new Error(learned);
    }
    // A batch approves only if every line is exactly what was signed and still waits; one changed line refuses it all.
    if (p.kind === BATCH_KIND && args.decision === "APPROVED") verifyBatch(db, p, now);
    const alternative = args.decision === "APPROVED" ? approvedAlternative(db, p) : null;
    if (alternative) throw new Error(`another option, ${alternative}, was already approved`);
    let approver = args.approver;
    // Whose signature a first of two is: the passkey's, also when the person's security key signed last.
    let signer = passkey;
    const factor = args.passkey?.factor ?? "passkey";
    // A high-risk payment (src/policy/secondKey.ts, off until the CFO switches a trigger on): the same person signs its
    // exact terms with two different keys, their passkey and a security key. With one of them it keeps waiting. A
    // security key never approves anything else.
    const highRisk = args.decision === "APPROVED" ? secondKeyReasons(db, p, now) : [];
    if (highRisk.length) {
      if (args.method !== "passkey" || !passkey) throw new Error(`${p.proposal_id} is high-risk (${highRisk.join("; ")}): it needs your Face ID and your security key`);
      const who = personName(args.approver);
      const both = recordFactor(db, { proposalId: p.proposal_id, termsSha256: p.terms_sha256, person: who, credentialId: passkey.credential_id, factor, assertionSha256: passkey.assertion_sha256 }, now);
      if (!both) {
        audit(db, "human", "proposal.factor_signed", p.proposal_id, { terms_sha256: p.terms_sha256, approver: args.approver, person: who, factor, high_risk: highRisk, of: "1 of 2 keys", passkey }, now);
        return "PENDING_APPROVAL";
      }
      signer = both;
      const label = (db.prepare("SELECT label FROM passkeys WHERE credential_id = ?").get(both.credential_id) as { label: string }).label;
      approver = `${personName(label)} (passkey and security key)`;
    } else if (args.decision === "APPROVED" && factor === "security_key") {
      throw new Error(`${p.proposal_id} is not high-risk: a security key alone never approves; approve with your passkey (Face ID)`);
    }
    // Segregation of duties (src/policy/policySod.ts): whoever proposed a policy change never approves it, with one
    // person or two; loosening above the CFO's threshold for it needs two people (four eyes, below).
    const sod = args.decision === "APPROVED" && p.kind === "policy_change" ? sodChanges(db, p.terms_json, now) : [];
    const sodWhy = sod.length ? { threshold_eur: sodThreshold(db), loosens: sod.map((c) => ({ key: c.key, from: c.from, to: c.to, why: c.why })) } : null;
    // 30 Nov: an amount far above what the payee is usually paid (src/policy/usualAmount.ts) says why two people.
    // 24 Dec: so do the earlier payments to the same payee that take it above the threshold (src/policy/fourEyes.ts).
    const seen = earlierRead();
    const unusual = args.decision === "APPROVED" ? twoPeopleWhy(db, p, undefined, now, seen) : null;
    const rule = sodWhy ? "segregation of duties: this loosens the CFO policy above the threshold" : unusual ? `four eyes: ${unusual}` : "four eyes";
    if (args.decision === "APPROVED" && p.kind === "policy_change") {
      // One reading of a name on both sides (src/lib/personName.ts; red team round 2, finding B: "Carla CFO " signed
      // the loosening "Carla CFO" proposed).
      const person = personName(approver);
      const proposer = proposerOf(p);
      // Above the threshold the proposer must be known: a person's change with nobody named (filed before the threshold
      // was set, or by hand) could be approved by whoever proposed it.
      if (sodWhy && proposer === "human") throw new Error(`${p.proposal_id} has no proven proposer, so nobody can tell its proposer from its approver (segregation of duties: this loosens the CFO policy above the threshold); propose it again naming who proposes it (--by <person>, or signed in to Purser Cloud)`);
      if (samePerson(person, proposer)) throw new Error(`${person} proposed ${p.proposal_id}, so ${person} cannot approve it (segregation of duties)`);
    }
    if (args.decision === "APPROVED" && fourEyes(db, p, undefined, now, { seen })) {
      // E1, four eyes: two different people, each with their own passkey, and never the one who proposed it. The
      // first signature is kept and the proposal waits; the second approves. One person's rejection stops it.
      if (args.method !== "passkey" || !passkey || !signer) throw new Error(`${p.proposal_id} needs the passkeys of two different people (${rule})`);
      const person = personName(approver);
      if (samePerson(person, p.created_by)) throw new Error(`${person} proposed ${p.proposal_id}, so ${person} cannot approve it (${rule})`);
      const signed = db.prepare("SELECT credential_id, person, approver FROM cosignatures WHERE proposal_id = ? AND terms_sha256 = ? ORDER BY created_at, rowid").all(p.proposal_id, p.terms_sha256) as { credential_id: string; person: string; approver: string }[]; // only a first signature over these exact terms counts: one made before the stored terms changed signed other terms (zero-trust matrix, 12 November)
      // Different people on both signals (./samePeople.ts): the same account (Purser Cloud's engine_passkey_people) OR
      // the same name is one person. One person's second key, however it is labelled, is the same person; two accounts
      // under one name are one person too, as the execution guard counts them.
      const me = { name: person, account: accountOf(db, signer.credential_id) };
      const same = signed.find((x) => sameSigner({ name: x.person, account: accountOf(db, x.credential_id) }, me));
      if (same) throw new Error(`${samePerson(same.person, person) ? person : `${person} (the same account as ${same.person})`} already approved ${p.proposal_id}; a second person must approve it with their own passkey${sodWhy ? ` (${rule})` : ""}`);
      db.prepare("INSERT INTO cosignatures (proposal_id, credential_id, person, approver, terms_sha256, assertion_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(p.proposal_id, signer.credential_id, person, approver, p.terms_sha256, signer.assertion_sha256, now.toISOString());
      if (signed.length === 0) {
        audit(db, "human", "proposal.cosigned", p.proposal_id, { terms_sha256: p.terms_sha256, approver, person, of: "1 of 2", method: args.method, passkey, ...(sodWhy ? { segregation_of_duties: sodWhy } : {}), ...(unusual ? { [twoPeopleReason(db, p, undefined, now) ? "unusual_amount" : "earlier_payments"]: unusual } : {}) }, now);
        return "PENDING_APPROVAL";
      }
      approver = [...signed.map((x) => x.approver), approver].join(" + ");
    }
    // The policy as it stood when the person decided (backend review B4).
    const policy = policyVersion(db, now);
    db.prepare(
      `INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, note, created_at, policy_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(p.proposal_id, args.decision, p.terms_sha256, approver, args.method, args.typedPrefix.trim().toLowerCase(), args.note ?? null, now.toISOString(), policy.version);
    transition(db, p.proposal_id, "PENDING_APPROVAL", args.decision);
    // 30 Nov (layer 4): the CFO's cancel window, when set, is recorded in the approval's own audit row (hash-chained), so
    // the execution guard reads it from there and a policy or approval row changed afterwards does not shorten it.
    const window = args.decision === "APPROVED" ? windowToRecord(db, p.kind, args.method, now) : null;
    // 22 Dec: a practice payment of an invoice Purser made, on the simulated bank, does not wait that window
    // (./practiceNow.ts): recorded beside it, and asked again from the rows each time the window is read.
    const atOnce = atOnceToRecord(db, p.proposal_id, args.method, window, now);
    audit(db, "human", args.decision === "APPROVED" ? "proposal.approved" : "proposal.rejected", p.proposal_id,
      { terms_sha256: p.terms_sha256, approver, method: args.method, note: args.note ?? null, ...(passkey ? { passkey } : {}), policy_version: policy.version, ...(args.decision === "APPROVED" && countsEarlier(p.kind) ? EARLIER_COUNTED : {}), ...(sodWhy ? { segregation_of_duties: sodWhy } : {}), ...(window ? { cancel_window: window } : {}), ...(atOnce ? { practice_now: { ...atOnce } } : {}) }, now);
    if (p.kind === BATCH_KIND) decideBatchLines(db, p, args.decision, approver, args.method, passkey, policy.version, now);
    return args.decision;
  }).immediate();
}

// ALONE_KINDS: the kinds an agent may pay alone within the CFO's limit (a supplier invoice's payment, nothing else).
// WITHIN_LIMIT: the audit row of a payment approved by code within that limit (no person signed it). POLICY_METHOD: the
// approval method of such a payment, the CFO's policy applied by code (approvals.method). All three live beside the check
// that execution makes of such an approval (src/policy/signedApproval.ts).
export { POLICY_METHOD, WITHIN_LIMIT };

/**
 * A supplier invoice's payment approved by code, without a person, because its exact terms are within the CFO's limit
 * to pay alone (owner, 16 Nov: on /try a visitor sees an agent pay an invoice on its own). Only for an invoice payment
 * that waits for approval on its own (no batch), whose stored terms still hash to its hash and ask a plain amount at or
 * below the limit in the limit's own currency, and that needs no second person or second key: anything else is left to
 * the CFO, untouched, with the reason. The caller decides whether the agents and code's checks said pay
 * (src/ap/pay.ts payAlone); this is the last check, on the terms that will run. The approval is recorded as the policy's
 * (method "policy", approver "Purser's code"), the executor runs it like any approved payment, and every money step
 * records code's rule as its origin (src/executors/index.ts approvalOrigin). Governance (26 Nov): a task mandate or task
 * token (src/policy/aloneGate.ts; `invoice.issueDate` is the date Purser's own parser read, `alsoRead` what a model read) and the anomaly hold can refuse too.
 */
export function approveWithinLimit(db: DB, args: { proposalId: string; limit: { currency: string; amount: string }; rule: string; agent: string; proposedBy?: "payer" | "code"; invoice?: { issueDate?: string | null; alsoRead?: readonly (string | null)[] }; taskToken?: string }, now = new Date()): { ok: true } | WithinLimitRefusal {
  return db.transaction((): { ok: true } | WithinLimitRefusal => {
    const no = (reason: string, code?: WithinLimitRefusal["code"]): WithinLimitRefusal => ({ ok: false as const, reason, ...(code ? { code } : {}) });
    const p = get(db, args.proposalId);
    if (p.status !== "PENDING_APPROVAL") return no(`${p.proposal_id} is ${p.status}, not waiting for approval`);
    if (!ALONE_KINDS.has(p.kind)) return no(`${p.proposal_id} is a ${p.kind}: only an invoice's payment may be paid alone`);
    let terms: { kind?: unknown; amount?: unknown; currency?: unknown };
    try { terms = JSON.parse(p.terms_json) as typeof terms; } catch { return no(`${p.proposal_id}'s terms cannot be read`); }
    let same: boolean;
    try { same = terms.kind === p.kind && termsHash(terms as Terms) === p.terms_sha256; } catch { same = false; }
    if (!same) return no(`${p.proposal_id}'s stored terms are not the ones filed`);
    // 22 Dec 2026: an invoice a person corrected, from the terms themselves: whoever asks, the CFO signs it.
    const corrected = correctedStop(terms);
    if (corrected) return no(`${p.proposal_id}: ${corrected}`);
    // The canary tripwire (src/policy/canary.ts), again on the stored terms and on their document (a trip recorded after
    // the proposal was filed holds it too): never approved alone, recorded with the refusal.
    const canary = canaryHold(db, terms);
    if (canary) return no(`${p.proposal_id}: ${canary.hit ? recordCanaryTrip(db, { agent: args.agent, where: "approve_alone", documentSha256: canary.doc, hit: canary.hit, subject: p.proposal_id }, now) : canary.words}`, "canary");
    if (BATCHABLE.has(p.kind) && openBatchOf(db, p.proposal_id)) return no(`${p.proposal_id} is in a batch: the CFO signs the batch`);
    // Round 7: an invoice held as a possible clone of another supplier's is never approved by code (src/policy/cloneHold.ts).
    const clone = cloneHoldRefusal(db, p.proposal_id);
    if (clone) return no(`${p.proposal_id}: ${clone}`, "clone");
    // 29 Dec 2026: a practice supplier that was put on file without a signature: its first payment is signed (./testSupplier.ts).
    if (awaitsFirstSignature(db, (terms as { beneficiary_id?: unknown }).beneficiary_id)) return no(`${p.proposal_id}: nobody signed for this supplier yet, so a person signs its first payment`);
    // 22 Dec 2026: a bill the supplier collects itself is never approved by code (src/policy/debitHold.ts).
    const debit = directDebitRefusal(db, p.proposal_id);
    if (debit) return no(`${p.proposal_id}: ${debit}`, "direct_debit");
    // 24 Dec 2026: nor one a person closed as paid another way (src/policy/paidOutside.ts).
    const outside = outsideRefusal(db, p.proposal_id);
    if (outside) return no(`${p.proposal_id}: ${outside}`);
    // Nor once a person released a collected bill, on this copy of it or on another: the CFO signs it with that known.
    if (everCollected(db, p.proposal_id)) return no(`${p.proposal_id}: its supplier said it collects this bill itself, and a person released it: the CFO signs it`, "direct_debit");
    // 30 Dec 2026: nor a bill that a credit note names, carried on with or not (./creditHold.ts).
    const credited = creditedAloneRefusal(db, p.proposal_id);
    if (credited) return no(`${p.proposal_id}: ${credited}`);
    // 24 Dec 2026: nor a bill of which a person refused a payment before (./refusedBefore.ts).
    const refused = refusedBefore(db, terms as Parameters<typeof refusedBefore>[1]);
    if (refused) return no(`${p.proposal_id}: ${refused.status === "SUPERSEDED" ? `you took this out of a batch (${refused.proposal_id}), so you decide` : `a payment of this bill was refused before (${refused.proposal_id}), so a person signs it`}`);
    if (expireIfDue(db, p, now)) return no(`${p.proposal_id} expired at ${p.expires_at}`);
    const { amount, currency } = terms;
    // Only the limit in force counts (finding 7, 20 Nov): one the CFO signed with the passkey, or a test company's
    // labelled default (src/policy/aloneLimit.ts); a limit handed in that is not that one approves nothing.
    // 23 Dec 2026: with neither, the practice limit the approver switched on, for an invoice Purser made itself and nothing else.
    const practice = practiceLimitInForce(db), inForce = aloneLimitInForce(db) ?? practice;
    if (!inForce) return no("no limit to pay alone is in force (none signed by the CFO with the passkey, and no labelled system default)");
    if (inForce.currency !== args.limit.currency || inForce.amount !== args.limit.amount) return no(`the limit given (${args.limit.currency} ${args.limit.amount}) is not the one in force (${inForce.currency} ${inForce.amount})`);
    const notPractice = practice ? practiceAloneRefusal(db, p.proposal_id) : null;
    if (notPractice) return no(`${p.proposal_id}: ${notPractice}`);
    // Integer cents only (src/policy/withinLimit.ts, proven in formal/dafny/Limit.dfy).
    const decision = aloneDecision(amount, currency, args.limit);
    if (decision === "no_limit") return no("no limit to pay alone is set");
    if (decision === "not_within") {
      return no(`${String(currency)} ${String(amount)} is not within the ${args.limit.currency} ${args.limit.amount} the agent may pay alone`);
    }
    // 25 Dec 2026: nor above what the bank gateway lets through without a signature (src/policy/aloneCap.ts).
    const gate = practice ? null : gatewayAloneRefusal(db, p.proposal_id, String(amount), args.limit.currency, now);
    if (gate) return no(`${p.proposal_id}: ${gate}`, "cap");
    const seen = earlierRead();
    if (fourEyes(db, p, undefined, now, { seen })) {
      const unusual = twoPeopleWhy(db, p, undefined, now, seen);
      return no(`${p.proposal_id} needs two people's approval (four eyes${unusual ? `: ${unusual}` : ""})`);
    }
    const highRisk = secondKeyReasons(db, p, now);
    if (highRisk.length) return no(`${p.proposal_id} is high-risk (${highRisk.join("; ")}): the CFO signs it with two keys`);
    // The task token (agent and task from the token) and the agent's task mandates; each refusal is recorded there.
    const scope = aloneGate().check(db, p, terms, { agent: args.agent, issueDate: args.invoice?.issueDate ?? null, alsoRead: args.invoice?.alsoRead ?? [], ...(args.taskToken !== undefined ? { taskToken: args.taskToken } : {}) }, now);
    if (!scope.ok) return no(`${p.proposal_id}: ${scope.reason}`, scope.code);
    // 27 Nov (red team, runner finding 1): one bill cut into parts under the limit is no payment within it. This payment
    // and every one approved alone to the same payee within the split window, on Purser's own clock (when code approved
    // it, never a date the supplier prints), stay within the limit together, or the CFO signs it. A payment that stands
    // on a task mandate is counted against the total the CFO signed for that mandate instead (mandateCheck).
    // Practice invoices are made by Purser, on made-up suppliers, at the made-up bank: they are counted, not summed (a pack
    // holds several small ones of one supplier on purpose), and practiceAloneRefusal above stops at its own count.
    const sum = aloneToPayee(db, p.proposal_id, terms as PaymentTerms, args.limit.currency, now);
    if (!practice && !scope.mandate && sum.cents > 0 && sum.cents + (plainCents(String(amount)) ?? 0) > (plainCents(args.limit.amount) ?? 0)) {
      return no(`${p.proposal_id}: with ${sum.count} payment${sum.count === 1 ? "" : "s"} approved alone to the same payee within ${sum.days} days (${args.limit.currency} ${fromCents(sum.cents)}), together ${args.limit.currency} ${fromCents(sum.cents + (plainCents(String(amount)) ?? 0))}, above the ${args.limit.currency} ${args.limit.amount} the agent may pay alone: the CFO signs it`);
    }
    // 30 Nov (security review finding 3): a company-wide cap across all payees, an hour and a day, and the bank payouts'
    // velocity (src/policy/aloneCap.ts): many payees each within the limit is no payment within it either.
    if (!practice && !scope.mandate) {
      const capped = aloneCapRefusal(db, { proposalId: p.proposal_id, amount: String(amount), limit: args.limit }, now);
      if (capped) {
        audit(db, "system", ALONE_CAP_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, reason: capped.slice(0, 300) }, now);
        return no(`${p.proposal_id}: ${capped}`, "cap");
      }
      // Structuring (salami) detection (src/policy/structuring.ts): payments each within the limit, to this payee or to
      // payees clustered with it (a shared account, one bank branch, all added recently), whose total within the CFO's
      // window (ap.structuring_hours, default 72) passes the limit: this one goes to the CFO, never paid alone.
      const structured = structuringRefusal(db, { proposalId: p.proposal_id, terms: terms as PaymentTerms, amount: String(amount), limit: args.limit }, now);
      if (structured) {
        audit(db, "system", STRUCTURING_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, scope: structured.scope, reason: structured.reason.slice(0, 300) }, now);
        return no(`${p.proposal_id}: ${structured.reason}`, "structuring");
      }
    }
    // The anomaly hold (src/policy/anomaly.ts): far outside what this payee normally receives, the CFO signs it.
    // Not for a practice invoice: its supplier is made up, so nothing is usual or unusual for it.
    const odd = practice ? [] : anomalyReasons(db, p, now);
    if (odd.length) {
      audit(db, "system", ANOMALY_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, reasons: odd.map((r) => r.slice(0, 300)) }, now);
      const codes = anomalyCodes(odd);
      audit(db, "system", ANOMALY_SCORED, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, codes, score: anomalyScore(codes), scorer: "rules" }, now);
      return no(`${p.proposal_id}: ${odd.join("; ")}`, "anomaly");
    }
    // Shared fraud intelligence (src/fraudintel/ledger.ts, 4 Dec): a payee another participant reported (a match recorded
    // for these exact terms) is never paid alone; with fraud_intel.check on, neither is a payment with no completed check.
    // It only holds: the CFO sees why and decides with the passkey, as for any payment.
    const reported = fraudIntelHold(db, p);
    if (reported) {
      audit(db, "system", FRAUD_INTEL_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, reason: reported.slice(0, 300) }, now);
      return no(`${p.proposal_id}: ${reported}`, "fraud_intel");
    }
    // Sentinel Guard (src/policy/guardHold.ts): a held payment, or one to a payee it froze, is never approved by code.
    const guarded = guardHoldRefusal(db, p.proposal_id, terms);
    if (guarded) return no(`${p.proposal_id}: ${guarded}`, "guard");
    // Sanctions screening (src/compliance/sanctions/gate.ts): a payee close to a listed name, or a stale list where the
    // CFO policy holds every payment then (sanctions.stale_hold "all"), is never paid alone: a person decides.
    const sanctioned = sanctionsWithinLimitHold(db, p, now);
    if (sanctioned) {
      audit(db, "system", SANCTIONS_HELD, p.proposal_id, { where: "within the limit", proposal_id: p.proposal_id, agent: args.agent, reason: sanctioned.slice(0, 300) }, now);
      return no(`${p.proposal_id}: ${sanctioned}`, "sanctions");
    }
    // docs/security/fraud-defense.md: Verification of Payee before a first payment to an account or after a change
    // (src/policy/vop.ts; payee.vop, off by default): a close match (the bank's name shown), a no match, no answer, or
    // (by policy) "not possible" goes to the CFO. And the company's own anomaly model (src/fraudmodel/; fraud.anomaly_model,
    // off by default): a score above its threshold goes to the CFO with its reasons. Both only hold; neither approves.
    const vop = vopHold(db, p, now);
    if (vop) {
      audit(db, "system", VOP_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, reason: vop.slice(0, 300) }, now);
      return no(`${p.proposal_id}: ${vop}`, "vop");
    }
    const model = anomalyModelHold(db, p, now);
    if (model) {
      audit(db, "system", ANOMALY_MODEL_HELD, p.proposal_id, { proposal_id: p.proposal_id, agent: args.agent, reason: model.slice(0, 300) }, now);
      return no(`${p.proposal_id}: ${model}`, "anomaly_model");
    }
    const policy = policyVersion(db, now);
    const approver = "Purser's code";
    db.prepare(
      `INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, note, created_at, policy_version)
       VALUES (?, 'APPROVED', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(p.proposal_id, p.terms_sha256, approver, POLICY_METHOD, p.terms_sha256.slice(0, 8), args.rule.slice(0, 600), now.toISOString(), policy.version);
    transition(db, p.proposal_id, "PENDING_APPROVAL", "APPROVED");
    audit(db, "system", WITHIN_LIMIT, p.proposal_id, {
      terms_sha256: p.terms_sha256, approver, method: POLICY_METHOD, agent: args.agent, rule: args.rule.slice(0, 600),
      // `agent` is whose limits and task mandates it was checked against, also at the execution; this is who proposed it.
      ...(args.proposedBy ? { proposed_by: args.proposedBy } : {}),
      // Within the limit, the amount is a string and the currency is the limit's own (aloneDecision).
      amount: String(amount), currency: args.limit.currency, limit: `${args.limit.currency} ${args.limit.amount}`, policy_version: policy.version, ...EARLIER_COUNTED,
      // Where the limit comes from, in words: signed by the CFO (and which policy change), or a labelled system default.
      limit_source: sourceWords(inForce.source),
      // The task mandate it stands on, and the task token it came with (src/policy/taskMandates.ts, taskTokens.ts).
      ...(scope.mandate ? { mandate: scope.mandate } : {}), ...(scope.token ? { task_token: scope.token } : {}),
    }, now);
    return { ok: true };
  }).immediate();
}
/**
 * What code approved alone to one payee (src/policy/secondKey.ts samePayee: its beneficiary, else its vendor) in the
 * limit's currency within the split window (the company's ap.split_days, else SPLIT_DAYS) before `now`, by when code
 * approved it. A payment approved alone that may still move money counts: approved, executing, executed or failed (a
 * failed payout can be replaced under the same approval, src/executors/replaceFailed.ts).
 */
function aloneToPayee(db: DB, self: string, terms: PaymentTerms, currency: string, now: Date): { cents: number; count: number; days: number } {
  const days = checkWindows(db).splitDays ?? SPLIT_DAYS;
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const rows = db.prepare(`SELECT p.terms_json FROM proposals p JOIN approvals a ON a.proposal_id = p.proposal_id
    WHERE a.method = ? AND a.decision = 'APPROVED' AND a.created_at >= ? AND a.created_at <= ? AND p.proposal_id != ?
      AND p.kind IN ('invoice_payment', 'supplier_payment') AND p.status IN ('APPROVED', 'EXECUTING', 'EXECUTED', 'FAILED')`)
    .all(POLICY_METHOD, since, now.toISOString(), self) as { terms_json: string }[];
  let cents = 0, count = 0;
  for (const r of rows) {
    let t: PaymentTerms;
    try { t = JSON.parse(r.terms_json) as PaymentTerms; } catch { continue; }
    if (t.currency !== currency || !samePayee(t, terms)) continue;
    cents += plainCents(String(t.amount)) ?? 0;
    count++;
  }
  return { cents, count, days };
}

/** Why code did not approve a payment alone; `code` names the governance rule when one refused (task mandate, token, anomaly). */
export type WithinLimitRefusal = { ok: false; reason: string; code?: "mandate" | "token" | "anomaly" | "cap" | "structuring" | "canary" | "fraud_intel" | "vop" | "anomaly_model" | "clone" | "direct_debit" | "sanctions" | "guard" };

/**
 * The lines of a batch the CFO just decided: each line's own proposal gets the same decision, recorded against its own
 * terms hash with the batch's id and hash beside it (so a line's approval proves which signed list it was in). Runs in
 * decide()'s transaction: the batch and its lines are decided together or not at all.
 */
function decideBatchLines(db: DB, batch: ProposalRow, decision: Decision, approver: string, method: ApprovalMethod,
  passkey: { credential_id: string; assertion_sha256: string } | undefined, policyVersionNo: number, now: Date): void {
  const lines = db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ? ORDER BY position").all(batch.proposal_id) as { proposal_id: string }[];
  for (const { proposal_id } of lines) {
    const line = get(db, proposal_id);
    if (line.status !== "PENDING_APPROVAL") {
      if (decision === "APPROVED") throw new Error(`${batch.proposal_id}: line ${proposal_id} is ${line.status}, not waiting for approval`);
      continue;
    }
    const note = `in batch ${batch.proposal_id} (batch hash ${batch.terms_sha256})`;
    db.prepare(
      `INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, note, created_at, policy_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(proposal_id, decision, line.terms_sha256, approver, method, line.terms_sha256.slice(0, 8), note, now.toISOString(), policyVersionNo);
    transition(db, proposal_id, "PENDING_APPROVAL", decision);
    const window = decision === "APPROVED" ? windowToRecord(db, line.kind, method, now) : null;
    audit(db, "human", decision === "APPROVED" ? "proposal.approved" : "proposal.rejected", proposal_id,
      { terms_sha256: line.terms_sha256, approver, method, note, batch: { id: batch.proposal_id, terms_sha256: batch.terms_sha256 }, ...(passkey ? { passkey } : {}), policy_version: policyVersionNo, ...(decision === "APPROVED" ? EARLIER_COUNTED : {}), ...(window ? { cancel_window: window } : {}) }, now);
  }
}

/**
 * The execution guard. In one transaction: the stored terms still hash to the approved hash, the
 * approval is unused, the proposal has not expired, and the caller's precondition check still holds.
 * Returns the terms; the executor must build every payload from these and nothing else.
 */
let resumingBy = new WeakMap<DB, Set<string>>();
/**
 * Actions a restart is resuming (src/policy/saga.ts): only these may be begun again while EXECUTING. Kept per ledger
 * (its handle), not per proposal id alone: several companies' engines share one process (Purser Cloud's Durable
 * Objects in one isolate), each with its own P-0001, and one company's resume must never let another company's
 * EXECUTING proposal of the same id take the resume branch and skip its checks (open item A).
 */
export const resuming = {
  add(db: DB, proposalId: string): void {
    const ids = resumingBy.get(db) ?? new Set<string>();
    ids.add(proposalId);
    resumingBy.set(db, ids);
  },
  delete(db: DB, proposalId: string): void {
    resumingBy.get(db)?.delete(proposalId);
  },
  has(db: DB, proposalId: string): boolean {
    return resumingBy.get(db)?.has(proposalId) ?? false;
  },
  /** Tests: forgets every ledger's. */
  clear(): void {
    resumingBy = new WeakMap();
  },
};

export function beginExecution<T extends Terms>(db: DB, proposalId: string, preconditions: (terms: T) => void = () => {}, now = new Date()): T {
  // 4 Dec (secure time, src/time/secureClock.ts): expiry is judged on the later of this clock and the verified floor, a
  // wait (the cancel window, a payee's cooling-off) on the earlier of this clock and the verified ceiling, so a clock
  // set back revives no expired approval and a clock set forward ends no wait early.
  const clock = secureTimes(db, now);
  // Expiry is committed on its own, so the EXPIRED status survives the error thrown below.
  const expired = db.transaction(() => {
    const row = get(db, proposalId);
    // The expiry the CFO signed is the one inside the terms. The column is a copy the hash does not cover, so the
    // earlier of the two counts: pushing the column out buys no time (zero-trust matrix, 12 November).
    const p = { ...row, expires_at: signedExpiry(row) };
    return (p.status === "APPROVED" || p.status === "FAILED") && Date.parse(p.expires_at) <= clock.expiry.getTime() ? (expireIfDue(db, p, clock.expiry), p.expires_at) : null;
  }).immediate();
  if (expired) throw new Error(`${proposalId} expired at ${expired}; approval void`);
  // With time.secure_required on, nothing begins without a fresh Roughtime quorum (fail closed). A wait, not a block: a
  // restart's resume is not a new execution and goes on. 4 Dec review (B1): a policy change that only tightens (the
  // emergency stop, a pause, a lower limit) moves no money and must still work in an incident, as at the audit-chain and
  // checkpoint gates below; and the CFO's passkey may switch secure time off when no quorum can be had (secureTimeExempt).
  const untimed = (get(db, proposalId).status === "EXECUTING" && resuming.has(db, proposalId)) || secureTimeExempt(db, get(db, proposalId)) ? null : secureTimeRefusal(db);
  if (untimed) throw new Error(`${proposalId}: ${untimed}`);
  // 19 Nov, fourth round (red team rewrite-history): nothing the CFO approved runs on an audit log that no longer
  // verifies, except a policy change (the emergency stop, a pause, a limit), which moves no money and must still work
  // in an incident. A restart's resume is not a new execution: it was checked when it began.
  const tampered = db.transaction(() => {
    const p = get(db, proposalId);
    // The kind the CFO signed (inside the hashed terms, checked below), not the column beside it.
    const kind = String((JSON.parse(p.terms_json) as { kind?: unknown }).kind);
    if (kind === "policy_change" || (p.status === "EXECUTING" && resuming.has(db, proposalId))) return null;
    const why = auditChainRefusal(db);
    if (why) audit(db, "system", "execution.refused_ledger_tampered", proposalId, { reason: why, kind }, now);
    return why;
  }).immediate();
  if (tampered) {
    recordBlocked(db, proposalId, tampered, now);
    throw new Error(`${proposalId}: ${tampered}`);
  }
  // The canary tripwire (src/policy/canary.ts), on the stored terms and their document, before any transfer: terms that
  // carry a canary account, name a payee whose account is one, or pay a document a canary was found in (also after they
  // were filed), never begin. Recorded and committed on its own, as a ledger-tamper refusal is. A restart's resume of a
  // payout whose executor asks the same at every create (CANARY_CHECKED_AT_CREATE) goes on, so its lookup by request id
  // and adoption (which move no money) still settle an ambiguous payout; a fresh send is refused there. Any other resume
  // is refused here.
  const canary = db.transaction(() => {
    const p = get(db, proposalId);
    let t: unknown;
    try { t = JSON.parse(p.terms_json); } catch { return null; }
    const h = canaryHold(db, t);
    if (!h) return null;
    const words = h.hit ? recordCanaryTrip(db, { agent: p.created_by, where: "execution", documentSha256: h.doc, hit: h.hit, subject: proposalId }, now) : h.words!;
    const kind = (t as { kind?: unknown }).kind;
    return p.status === "EXECUTING" && resuming.has(db, proposalId) && typeof kind === "string" && CANARY_CHECKED_AT_CREATE.has(kind) ? null : words;
  }).immediate();
  if (canary) {
    recordBlocked(db, proposalId, canary, now);
    throw new Error(`${proposalId}: ${canary}`);
  }
  // Sentinel Guard (src/policy/guardHold.ts, docs/security/sentinel-guard.md): a payment the guard held, or one to a payee
  // it froze, never begins. Only tightening: a policy change is never held (the CFO's stop, pause and the undo of a
  // guard restriction must run in an incident), and a restart's resume is not a new execution (its payout row may be
  // at the bank: it settles by lookup, invariant 3). Recorded and committed on its own, as a canary refusal is.
  const guardHeld = db.transaction(() => {
    const p = get(db, proposalId);
    if (p.status === "EXECUTING" && resuming.has(db, proposalId)) return null;
    let t: unknown;
    try { t = JSON.parse(p.terms_json); } catch { return null; }
    const why = guardHoldRefusal(db, proposalId, t);
    if (why) audit(db, "system", "execution.guard_held", proposalId, { reason: why }, now);
    return why;
  }).immediate();
  if (guardHeld) {
    recordBlocked(db, proposalId, guardHeld, now);
    throw new Error(`${proposalId}: ${guardHeld}`);
  }
  // Sanctions screening (src/compliance/sanctions/gate.ts, 21 Dec 2026), again on the terms about to run and the list in
  // force now: a payee exactly on an official list never runs; a close match runs only on a person's approval, never on
  // code's alone; a stale or missing list holds a payment above the limit to pay alone (or every payment, by policy)
  // until it is updated. Recorded and committed on its own, as a guard hold is. A restart's resume is not a new
  // execution (its payout row may be at the bank: it settles by lookup, invariant 3); a policy change names no payee.
  const sanctionsHeld = db.transaction(() => {
    const p = get(db, proposalId);
    if (p.status === "EXECUTING" && resuming.has(db, proposalId)) return null;
    if (p.status !== "APPROVED" && p.status !== "FAILED") return null;
    let t: unknown;
    try { t = JSON.parse(p.terms_json); } catch { return null; }
    // A FAILED proposal's re-run after an ambiguous answer (src/executors/invoicePayment.ts records it FAILED; its payout
    // row or money step is there): it may only look up its request id and adopt exactly that payout, which moves no money,
    // so it is let through; a fresh send is screened again immediately before the create (sanctionsCreateHold in the
    // executors' refuseIfHeld) and refused there. Only for the kinds whose executors ask that (CANARY_CHECKED_AT_CREATE).
    const kind = (t as { kind?: unknown; transfer_request_id?: unknown }).kind;
    if (p.status === "FAILED" && typeof kind === "string" && CANARY_CHECKED_AT_CREATE.has(kind) && typeof (t as { transfer_request_id?: unknown }).transfer_request_id === "string" && outsideRecord(db, proposalId)) {
      const would = sanctionsCreateHold(db, proposalId, t, now);
      if (would) audit(db, "system", SANCTIONS_LOOKUP_ONLY, proposalId, { where: "before execution", reason: `a re-run after an ambiguous answer: lookup and adoption only, no new send (${would})`.slice(0, 300) }, now);
      return null;
    }
    const method = (db.prepare("SELECT method FROM approvals WHERE proposal_id = ?").get(proposalId) as { method: string } | undefined)?.method ?? "";
    return sanctionsExecutionRefusal(db, proposalId, t, method, now);
  }).immediate();
  if (sanctionsHeld) {
    recordBlocked(db, proposalId, sanctionsHeld, now);
    throw new Error(`${proposalId}: ${sanctionsHeld}`);
  }
  // Outside audit 1.4: with a checkpoint key configured, the ledger must also match its latest signed checkpoint
  // (src/audit/checkpointer.ts). A policy change that only tightens (the emergency stop, a pause, a lower limit) still
  // runs in an incident; one that loosens anything is checked, its chain included. Checked outside a transaction, so
  // another process can finish the checkpoint of a payment it has just made. A restart's resume is not checked again.
  const unanchored = (() => {
    const p = get(db, proposalId);
    if (p.status === "EXECUTING" && resuming.has(db, proposalId)) return null;
    const t = JSON.parse(p.terms_json) as { kind?: unknown };
    if (t.kind !== "policy_change") return checkpointRefusal(db, "payment", now);
    return onlyTightens(p.terms_json) ? null : checkpointRefusal(db, "policy change", now);
  })();
  if (unanchored) throw new Error(`${proposalId}: ${unanchored}`);
  // The hub gate (src/hub/gate.ts), an extra gate on top of every check below, never instead of one; off unless
  // HUB_DECISIONS_ENABLED. Its refusal is committed on its own, so the record survives the error thrown here. A
  // restart's resume is not a new execution: it was gated when it began.
  const hubRefused = hubDecisionsEnabled() && db.transaction(() => {
    const p = get(db, proposalId);
    if (p.status === "EXECUTING" && resuming.has(db, proposalId)) return null;
    if (p.status !== "APPROVED" && p.status !== "FAILED") return null;
    const why = hubGateRefusal(db, p, now);
    if (why) audit(db, "system", "hub.gate_refused", proposalId, { reason: why, terms_sha256: p.terms_sha256 }, now);
    return why;
  }).immediate();
  if (hubRefused) throw new Error(hubRefused);
  // 30 Nov (layer 4): an approved payment in the CFO's cancel window (src/policy/cooldown.ts) does not run before it
  // ends. A wait, not a block: nothing is recorded, and the runner's tick or the engine runs it once the window is over.
  // Asked again inside the write lock below.
  const waiting = get(db, proposalId).status === "APPROVED" ? cooldownRefusal(db, proposalId, clock.waiting) : null;
  if (waiting) throw new Error(waiting);
  // Outside audit 2.1: a refusal below of a proposal that is APPROVED (the hash, the signature, the executor's own
  // preconditions: the EUR floor, a hold, a changed payee) is recorded with its reason and time (src/policy/blocked.ts),
  // so the CFO sees it blocked and /health raises approved_blocked, instead of it waiting silently until it expires.
  // Nothing is recorded for a failed run's retry or a restart's resume (not APPROVED), nor for the hub gate (a wait).
  let run: { terms: T } | { unsigned: string; check: string };
  try {
    run = guard();
  } catch (e) {
    // A missing second confirmation is a wait too (it comes from the second device), not a block; so is a missing
    // measured-engine release (the engine attests, and it runs), and a missing bank-key release (the notaries answer).
    if (!(e as Error).message.startsWith("hub gate:") && !(e as Error).message.startsWith(`${CANCEL_WINDOW}:`) && !(e as Error).message.includes(`: ${SECOND_CHANNEL_REFUSED}:`) && !(e as Error).message.includes(`: ${MEASURED_ENGINE_REFUSED}:`) && !(e as Error).message.includes(`: ${BANK_KEY_REFUSED}:`)) recordBlocked(db, proposalId, (e as Error).message, now);
    throw e;
  }
  if ("unsigned" in run) {
    recordBlocked(db, proposalId, unsignedRefusal(run.unsigned), now, run.check);
    throw new Error(unsignedRefusal(run.unsigned));
  }
  return run.terms;

  function guard(): { terms: T } | { unsigned: string; check: string } {
    return db.transaction((): { terms: T } | { unsigned: string; check: string } => {
      const p = get(db, proposalId);
      // A restart resumes an action a crash left EXECUTING: same hash checks and preconditions, no new transition.
      const resume = p.status === "EXECUTING" && resuming.has(db, proposalId);
      if (p.status !== "APPROVED" && p.status !== "FAILED" && !resume) throw new Error(`${proposalId} is ${p.status}, not approved`);
      const terms = JSON.parse(p.terms_json) as T;
      const approval = db.prepare("SELECT approved_sha256, decision FROM approvals WHERE proposal_id = ?").get(proposalId) as
        { approved_sha256: string; decision: string } | undefined;
      const recomputed = termsHash(terms);
      if (!approval || approval.decision !== "APPROVED") throw new Error(`${proposalId} has no approval`);
      if (recomputed !== p.terms_sha256 || recomputed !== approval.approved_sha256) throw new Error(`${proposalId}: terms do not match the approved hash ${approval.approved_sha256}`);
      if (resume) {
        const why = resumeRefusal(db, proposalId);
        if (why) throw new Error(unsignedRefusal(why));
      }
      if (!resume) {
        // 20 Nov (security review, finding 1): the approval row is not enough, since it lives in the same database as the
        // terms. The stored passkey signatures behind it must verify, here, over these exact terms (or, for a payment code
        // approved within the limit to pay alone, its record and the limit it stood on: src/policy/signedApproval.ts). The
        // refusal is recorded and committed, as a ledger-tamper refusal is, and nothing moves to EXECUTING.
        // 4 Dec: above the first tier of the company's notary policy, the co-signatures of enough distinct approval
        // notaries over exactly these terms too (src/notary/guard.ts; off unless the company adopted a notary policy).
        const sig = approvalSignatureRefusal(db, proposalId);
        const notary = sig ? null : notaryRefusalDetail(db, proposalId, now);
        const unsigned = sig ?? notary?.reason ?? null;
        if (unsigned) {
          // Its check code says which (src/policy/blocked.ts): a missing or bad approval signature, or notaries that did not
          // co-sign (an outage looks the same), so Sentinel Guard does not read a notary outage as tampering.
          audit(db, "system", REFUSED_UNSIGNED, proposalId, { reason: unsigned.slice(0, 400), terms_sha256: recomputed, check: sig ? "unsigned" : notary!.check }, now);
          return { unsigned, check: sig ? "unsigned" : notary!.check };
        }
        // A pause of the Payer or the Checker since code approved it to be paid alone (src/policy/signedApproval.ts). A
        // re-run whose payout may be at the bank goes on to look it up; signerStopped refuses anything new there.
        const resting = payoutUnderWay(db, proposalId, { own: true }) ? null : pausedSinceApproval(db, proposalId);
        if (resting) throw new Error(`${proposalId}: ${resting}`);
        // Again inside the write lock, so nothing can change between the gate and the transition.
        const why = hubGateRefusal(db, p, now);
        if (why) throw new Error(why);
        const wait = p.status === "APPROVED" ? cooldownRefusal(db, proposalId, clock.waiting) : null;
        if (wait) throw new Error(wait);
        // v1.7.0: terms v2 carry the payee check the CFO signed; a no_match, or one older than the policy allows, never
        // runs (src/policy/payeeCheck.ts). v1 terms carry none and run as before.
        const payee = payeeCheckRefusal(db, terms, now);
        if (payee) throw new Error(`${proposalId}: ${payee}`);
        // 4 Dec (docs/security/payment-controls.md): at or above the company's threshold, a second confirmation over
        // another channel, re-verified here over these exact terms (src/policy/secondChannel.ts); and no payment above
        // the small amount to a payee account still cooling off after it was added or changed (src/policy/payeeCooling.ts).
        const second = secondChannelRefusal(db, proposalId);
        if (second) throw new Error(`${proposalId}: ${second}`);
        // 4 Dec (docs/security/confidential-engine.md): with the company's measured engine on, a payment that moves money
        // out runs only on a release to an engine instance that attested the reviewed image for exactly these terms
        // (src/policy/measuredEngine.ts); off by default.
        const measured = measuredEngineRefusal(db, proposalId, recomputed, now);
        if (measured) throw new Error(`${proposalId}: ${measured}`);
        // The bank-key quorum (docs/security/bank-key-quorum.md): with it on, an Airwallex payout runs only on a release
        // of the bank key by the notary quorum for exactly these terms, recent, used once (src/bankkey/vault.ts).
        const keyed = bankKeyRefusal(db, proposalId, recomputed, now);
        if (keyed) throw new Error(`${proposalId}: ${keyed}`);
        const cooling = coolingRefusal(db, terms as unknown as Record<string, unknown>, clock.waiting);
        if (cooling) throw new Error(`${proposalId}: ${cooling}`);
        // The CFO's limit over every way of paying together (src/policy/allRails.ts, P19-003), in this same write. A re-run
        // whose payout may be at the bank goes on to look it up; the executors ask again right before every create.
        const together = p.status === "FAILED" && outsideRecord(db, proposalId) ? null : allRailsTermsRefusal(db, terms, now);
        if (together) throw new Error(`${proposalId}: ${together}`);
        // docs/security/fraud-defense.md: a new or changed payee account is paid nothing until a person's call-back on a
        // contact from before the change verifies (src/policy/callbackVerify.ts; payee.callback_verify, on by default for
        // a real company and off for the public demo, src/policy/companyDefaults.ts), and never while a supplier's
        // denial on its known contact stands.
        const callback = callbackRefusal(db, terms as unknown as Record<string, unknown>);
        if (callback) throw new Error(`${proposalId}: ${callback}`);
        // Round 7 (docs/security/fraud-defense.md): with payee.vop on, an account whose latest Verification of Payee
        // answer is a no match is paid nothing, signed or not (src/policy/vop.ts vopRefusal); a newer match lifts it.
        const vop = vopRefusal(db, terms as unknown as Record<string, unknown>);
        if (vop) throw new Error(`${proposalId}: ${vop}`);
        // Round 7 (second review B3): an invoice this pays that another supplier's invoice copies (the same number and
        // total) is paid nothing, signed or not, until a person decides (src/policy/cloneHold.ts); nor is one that was
        // rejected or given back since it was signed, closed as paid another way, or that its supplier collects itself (src/policy/letGo.ts, 22 Dec). A FAILED re-run that may have reached
        // the bank is let through to look up and adopt only, as for sanctions above: the executors ask the same again
        // right before every create and send nothing. A batch has no such ask of its own here, so it stays refused.
        const held = invoiceRefusal(db, proposalId);
        if (held) {
          const lookup = p.status === "FAILED" && CANARY_CHECKED_AT_CREATE.has(String(terms.kind)) && typeof (terms as { transfer_request_id?: unknown }).transfer_request_id === "string" && outsideRecord(db, proposalId);
          if (!lookup) throw new Error(`${proposalId}: ${held}`);
          audit(db, "system", CLONE_LOOKUP_ONLY, proposalId, { where: "before execution", reason: `a re-run after an ambiguous answer: lookup and adoption only, no new send (${held})`.slice(0, 300) }, now);
        }
        // 4 Dec (AP2, docs/security/agent-attestation.md): with the company's approval.mandate_chain on, a payment runs
        // only when its mandate chain verifies here: the agent's attested capability, its intent, Purser's checkout and
        // payment mandates over exactly these terms, and the CFO's passkey over them (src/ap2/gate.ts; off by default).
        const chain = mandateChainGate(db, proposalId, String(terms.kind), now);
        if (chain) throw new Error(`${proposalId}: ${chain}`);
      }
      // A resume never runs a payout under the bank-key quorum on this host's own key (src/bankkey/vault.ts).
      const unkeyed = resume ? bankKeyResumeRefusal(db, proposalId) : null;
      if (unkeyed) throw new Error(`${proposalId}: ${unkeyed}`);
      preconditions(terms);
      if (resume) return { terms };
      // P08-014/P08-015 (src/policy/termsV3.ts), last before the transition, so a named refusal above (the emergency
      // stop, a pause, a floor) is the one reported: v3 terms run only in the company they name, under the CFO policy
      // they were filed under or a looser one (a policy change that only tightens excepted), and only when the fee, FX
      // quote and attempt about to be sent are the ones signed. v1 and v2 terms carry none of these and run as before.
      const v3 = termsV3ExecutionRefusal(db, terms as unknown as Record<string, unknown>);
      if (v3) throw new Error(`${proposalId}: ${v3}`);
      transition(db, proposalId, p.status, "EXECUTING");
      audit(db, "system", "proposal.executing", proposalId, { terms_sha256: recomputed }, now);
      return { terms };
    }).immediate();
  }
}

/**
 * Whether stored terms are a policy change that only tightens: kind policy_change (inside the hashed terms), and no
 * change loosens anything (src/policy/loosens.ts; an unreadable change loosens, fail closed). Unreadable terms: no.
 */
export function onlyTightens(termsJson: string): boolean {
  let t: { kind?: unknown; changes?: unknown };
  try { t = JSON.parse(termsJson) as typeof t; } catch { return false; }
  if (t.kind !== "policy_change") return false;
  const changes = Array.isArray(t.changes) ? (t.changes as { key?: unknown; from?: unknown; to?: unknown }[]) : [];
  return !changes.some((c) => loosens({ key: String(c?.key ?? ""), from: String(c?.from ?? ""), to: String(c?.to ?? "") }));
}

/** The audit row of an execution refused because no verifying signature stands behind its approval (finding 1). */
export const REFUSED_UNSIGNED = "execution.refused_unsigned";
/** The error the execution guard throws for it. */
export const unsignedRefusal = (reason: string) => `execution_refused_unsigned: ${reason}; no money moves on it`;

/** When a proposal runs out: the expiry in its terms (the one the hash covers), or the column's when that is earlier or the terms cannot be read. */
/**
 * Whether a proposal may begin without a verified time though time.secure_required is on (4 Dec review, B1): a policy
 * change, by the kind the CFO signed, none of whose changes loosens the policy (the emergency stop, a pause, a lower
 * limit); or one whose only loosening is switching secure time itself off, approved with a passkey, whose signature over
 * these exact terms the guard below verifies like any other (a typed approval never qualifies). Anything else loosening,
 * a resume among them, and every payment, still waits for a quorum.
 */
function secureTimeExempt(db: DB, p: ProposalRow): boolean {
  let t: { kind?: unknown; changes?: unknown };
  try { t = JSON.parse(p.terms_json) as typeof t; } catch { return false; }
  if (t.kind !== "policy_change" || !Array.isArray(t.changes) || t.changes.length === 0) return false;
  const changes = (t.changes as { key?: unknown; from?: unknown; to?: unknown }[]).map((c) => ({ key: String(c?.key ?? ""), from: String(c?.from ?? ""), to: String(c?.to ?? "") }));
  const looser = changes.filter((c) => loosens(c));
  if (looser.length === 0) return true;
  if (!looser.every((c) => c.key === SECURE_TIME_REQUIRED && c.from === "on" && c.to === "off")) return false;
  const a = db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(p.proposal_id) as { method: string } | undefined;
  return a?.method === "passkey";
}

export function signedExpiry(p: Pick<ProposalRow, "terms_json" | "expires_at">): string {
  let inTerms: unknown;
  try { inTerms = (JSON.parse(p.terms_json) as { expires_at?: unknown }).expires_at; } catch { return p.expires_at; }
  return typeof inTerms === "string" && Date.parse(inTerms) < Date.parse(p.expires_at) ? inTerms : p.expires_at;
}

/**
 * A proposal whose kind column is the kind inside its terms, the one the hash covers; refused otherwise. The column
 * decides four eyes and batches, so a kind changed beside the terms would let one person approve what needs two
 * (zero-trust matrix, 12 November).
 */
function ofSignedKind(p: ProposalRow): ProposalRow {
  let inTerms: unknown;
  try { inTerms = (JSON.parse(p.terms_json) as { kind?: unknown }).kind; } catch { inTerms = null; }
  if (inTerms !== p.kind) throw new Error(`${p.proposal_id} is filed as ${p.kind}, but its signed terms say ${String(inTerms)}; nothing is approved`);
  return p;
}

export function finishExecution(db: DB, proposalId: string, outcome: "EXECUTED" | "FAILED" | "NEEDS_REAPPROVAL", detail: Json = {}, now = new Date()): void {
  db.transaction(() => {
    transition(db, proposalId, "EXECUTING", outcome);
    audit(db, "system", `proposal.${outcome.toLowerCase()}`, proposalId, detail, now);
  }).immediate();
}

/**
 * Closes a proposal whose terms can never run (its executor's guard refused them, or would): NEEDS_REAPPROVAL, terminal,
 * with the reason in a proposal.needs_reapproval row. From waiting, approved, failed, or (only for a restart's resume)
 * executing; anything else is left as it is. True when it was closed here. Runs nothing and moves no money.
 */
export function closeAsStale(db: DB, proposalId: string, detail: { error: string } & Record<string, Json>, opts: { resuming?: boolean } = {}, now = new Date()): boolean {
  return db.transaction((): boolean => {
    const p = get(db, proposalId);
    const from: ProposalStatus[] = ["PENDING_APPROVAL", "APPROVED", "FAILED", ...(opts.resuming ? ["EXECUTING" as const] : [])];
    if (!from.includes(p.status)) return false;
    transition(db, proposalId, p.status, "NEEDS_REAPPROVAL");
    audit(db, "system", "proposal.needs_reapproval", proposalId, { ...detail, error: detail.error.slice(0, 300), from: p.status }, now);
    return true;
  }).immediate();
}

/**
 * A person closes an approved proposal that its executor blocked (src/policy/blocked.ts), as a rejection after the
 * approval: NEEDS_REAPPROVAL, terminal, with the block's reason. It runs nothing and moves no money, so the first 8 hex
 * of the terms hash suffice, as for a rejection. Paying on other terms is a new proposal with a new approval.
 */
export function closeBlocked(db: DB, proposalId: string, typedPrefix: string, person: string, now = new Date()): void {
  const p = get(db, proposalId);
  if (!prefixMatches(p.terms_sha256, typedPrefix)) throw new Error("typed prefix does not match the terms hash");
  const b = blockedApprovals(db, now).find((x) => x.proposal_id === proposalId);
  if (!b) throw new Error(`${proposalId} is ${p.status} and not blocked at execution; nothing to close`);
  closeRefused(db, proposalId, { error: b.reason, stopped: `closed by ${person} after its execution was blocked`, check: b.check, blocked_since: b.since }, now);
}

/**
 * A person's no to an approved payment that has not begun, written so that code never pays its bills alone afterwards
 * (./refusedBefore.ts). A batch is closed with its approved lines, as cancelApproved does: they run only with it.
 */
export function closeRefused(db: DB, proposalId: string, detail: { error: string } & Record<string, Json>, now = new Date()): void {
  db.transaction(() => {
    if (!closeAsStale(db, proposalId, { ...detail, refused_by_person: true }, {}, now)) return;
    const lines = db.prepare("SELECT bl.proposal_id FROM batch_lines bl JOIN proposals p ON p.proposal_id = bl.proposal_id WHERE bl.batch_id = ? AND p.status = 'APPROVED' ORDER BY bl.position").all(proposalId) as { proposal_id: string }[];
    for (const l of lines) closeAsStale(db, l.proposal_id, { ...detail, refused_by_person: true, batch: proposalId }, {}, now);
  }).immediate();
}

/**
 * The CFO cancels an approved payment before it runs (30 Nov, layer 4: in its cancel window, src/policy/cooldown.ts,
 * after the confirmation on another channel showed terms they did not mean). Only a payment still APPROVED (not begun);
 * a batch with its approved lines, and a line of a signed batch only with its batch, or alone once that batch ran and
 * left it unpaid (FAILED: nothing runs the line by itself any more). Closed for good (NEEDS_REAPPROVAL:
 * a new proposal and a new signature are needed), and audited as proposal.cancelled with who and how. The caller has
 * authenticated the CFO (a passkey session in Purser Cloud, or the person at the runner); `how` says which. Once only:
 * the same cancel again refuses, as the proposal is no longer approved.
 */
export function cancelApproved(db: DB, proposalId: string, who: { by: string; how: string }, now = new Date()): { ok: true; cancelled: string[] } | { ok: false; reason: string } {
  return db.transaction((): { ok: true; cancelled: string[] } | { ok: false; reason: string } => {
    const p = db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(proposalId) as ProposalRow | undefined;
    if (!p) return { ok: false, reason: `no proposal ${proposalId}` };
    if (p.status !== "APPROVED") return { ok: false, reason: `${proposalId} is ${p.status}: only an approved payment that has not begun can be cancelled; nothing changed` };
    let kind = p.kind;
    try { kind = String((JSON.parse(p.terms_json) as { kind?: unknown }).kind ?? p.kind); } catch { /* the column's kind */ }
    if (!COOLDOWN_KINDS.has(kind)) return { ok: false, reason: `${proposalId} is a ${kind}: only a payment is cancelled this way; nothing changed` };
    const batch = signedBatchOf(db, proposalId);
    // Restored to before its bank answered (src/payouts/sentBeforeRestore.ts): cancelling would say nothing was paid.
    if (payoutUnderWay(db, proposalId) || sentUnread(db, proposalId)) return { ok: false, reason: `${proposalId} may already be at the bank, and Purser is looking it up: it cannot be cancelled now; nothing changed` };
    if (batch && get(db, batch).status !== "FAILED") return { ok: false, reason: `${proposalId} is a line of batch ${batch}, which the CFO signed as one: cancel the batch; nothing changed` };
    const w = cancelWindowOf(db, proposalId);
    const lines = kind === BATCH_KIND
      ? (db.prepare("SELECT bl.proposal_id FROM batch_lines bl JOIN proposals p ON p.proposal_id = bl.proposal_id WHERE bl.batch_id = ? AND p.status = 'APPROVED' ORDER BY bl.position").all(proposalId) as { proposal_id: string }[]).map((r) => r.proposal_id)
      : [];
    for (const id of [proposalId, ...lines]) {
      const row = get(db, id);
      transition(db, id, "APPROVED", "NEEDS_REAPPROVAL");
      audit(db, "human", CANCELLED_EVENT, id, { terms_sha256: row.terms_sha256, by: who.by.slice(0, 120), how: who.how.slice(0, 200), approved_at: w?.approved_at ?? null, not_before: w?.not_before ?? null,
        ...(id !== proposalId ? { batch: proposalId } : {}), next: "nothing is paid on these terms; a new proposal and a new signature are needed" }, now);
    }
    return { ok: true, cancelled: [proposalId, ...lines] };
  }).immediate();
}

/**
 * The terms a proposal was approved with, for what follows the payment (the books, the archive): the stored terms,
 * only while they still hash to the stored hash and to the hash the approval records, as the execution guard checks
 * before the payment. Otherwise why not: the terms were changed after they were signed, or nobody approved them.
 */
export function signedTerms<T extends Terms>(db: DB, proposalId: string): { ok: true; terms: T; sha256: string } | { ok: false; reason: string } {
  const p = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; terms_sha256: string } | undefined;
  if (!p) return { ok: false, reason: `no proposal ${proposalId}` };
  const approval = db.prepare("SELECT approved_sha256 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { approved_sha256: string } | undefined;
  if (!approval) return { ok: false, reason: `${proposalId} has no approval` };
  let terms: T;
  let recomputed: string;
  try {
    terms = JSON.parse(p.terms_json) as T;
    recomputed = termsHash(terms);
  } catch {
    return { ok: false, reason: `${proposalId}: the stored terms cannot be read, so they do not match the approved hash` };
  }
  if (recomputed !== p.terms_sha256 || recomputed !== approval.approved_sha256) return { ok: false, reason: `${proposalId}: the stored terms do not match the approved hash` };
  return { ok: true, terms, sha256: recomputed };
}

/** Marks every proposal whose time ran out as EXPIRED, so no list shows it as still waiting. */
export function expireDue(db: DB, local = new Date()): string[] {
  // 4 Dec: never earlier than the verified floor (src/time/secureClock.ts).
  const now = secureTimes(db, local).expiry;
  const due = (db.prepare("SELECT * FROM proposals WHERE status IN ('PENDING_APPROVAL', 'APPROVED')").all() as ProposalRow[])
    .filter((p) => isOver(p, now));
  return db.transaction(() => due.filter((p) => expireIfDue(db, p, now)).map((p) => p.proposal_id)).immediate();
}
