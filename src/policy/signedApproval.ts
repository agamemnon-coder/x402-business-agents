// Execution re-checks the signature, not only the row (security review, 20 November, finding 1). Until now the execution
// guard compared the stored terms' hash with the hash on the approval row, and both live in the same database: a row
// written straight into it (method 'passkey', no stored signature, status APPROVED) ran. Now, before money moves, the
// approval the guard is about to act on is checked against what only the approver could have made:
//   - a passkey approval: the passkey signatures stored with it (passkey_assertions) verify, here and now, against the
//     enrolled public keys, over the exact terms (src/passkey/storedSignature.ts); as many different people as the
//     approval names, and two whenever four eyes applies to the signed terms; a high-risk approval's security key too;
//     a line of a signed batch through its batch: the batch's own signatures, over terms that list this line's hash;
//   - an approval by Purser's code within the limit to pay alone (method 'policy'): its proposal.within_limit record,
//     a limit in force at that moment (src/policy/aloneLimit.ts) that covers the exact amount, and, when the CFO signed
//     that limit, the policy change's own signature (finding 7);
//   - a typed hash prefix (cli, web, telegram): never (22 December), whether a passkey is enrolled or not, except on a
//     test's in-memory ledger that was permitted it in code (./typedApproval.ts).
// One signature check per signer, per execution; the audit chain is not hashed again for it.
// Since 2 Dec (approver continuity, money-path review) a signature counts before a proposal begins only while its key
// (passkey or security key) is still ACTIVE: a key revoked, replaced or erased signs nothing that has not run. An
// EXECUTING or EXECUTED proposal keeps the signatures it began on (a resume finishes it; verify reads it as signed).
// Since the outside audit (finding 1.3) a passkey row counts only with its enrolment seal (src/passkey/seal.ts), a MAC
// with a key outside the ledger, so a public key written into the database signs nothing here. What this does not close:
// whoever can write the database file can still change the policy rows that decide how many people must sign
// (docs/security.md, accepted risks). Deleting every passkey row opens nothing: no signature then verifies.

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { DB } from "../db/open.js";
import { correctedStop } from "../lib/correctionFields.js";
import { WITHIN_LIMIT } from "../lib/aloneRule.js";
import { aloneAgentPaused, alonePauseTouched } from "./rules.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { approvalHashOf } from "../metal/ownersExecute.js";
import { passkeyById } from "../passkey/ledger.js";
import { sealRefusal } from "../passkey/seal.js";
import { keyLogRefusal } from "../keylog/log.js";
import { approvalRule, assertionSha256, verifyStoredSignature, type PinnedKey } from "../passkey/storedSignature.js";
import { aloneLimitRecord, sourceWords, type AloneRecord } from "./aloneLimit.js";
import { practiceLimit, PRACTICE_LIMIT_SOURCE, practiceRecordRefusal } from "./practiceAlone.js";
import { aloneGate } from "./aloneGate.js";
import { BATCH_KIND } from "./batchLines.js";
import { rowConflict } from "../payouts/rowConflict.js";
import { fourEyes } from "./fourEyes.js";
import { aloneDecision } from "./withinLimit.js";
import { signedTwoPeople } from "./usualAmount.js";
import { ruleAtApproval } from "./ruleAtApproval.js";
import { typedApprovalRefusal } from "./typedApproval.js";
import { creditedAloneRefusal } from "./creditHold.js";
import { signedBeforeRelease } from "./debitHold.js";
import { personName } from "../lib/personName.js";
import { countPeople, sameHolder, signerOf, type Signer } from "./samePeople.js";
import { pqLegRefusal } from "../passkey/pqLegGuard.js";
import { isSpcAssertion } from "../passkey/spc.js";
import { deviceBoundRefusal, saysSynced } from "./deviceBound.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { browserConfirmRequired, BROWSER_CONFIRMED_KEY } from "./browserConfirmed.js";

interface Proposal { proposal_id: string; kind: string; terms_json: string; terms_sha256: string }
interface Approval { approved_sha256: string; approver: string; method: string; created_at: string }

/** The approval method of a payment approved by Purser's code within the limit to pay alone. */
export const POLICY_METHOD = "policy";
/** The audit row of such an approval. */
export { WITHIN_LIMIT };
/** The kinds code may pay alone. */
export const ALONE_KINDS = new Set(["invoice_payment", "supplier_payment"]);

const proposalOf = (db: DB, id: string) => db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as Proposal | undefined;
const approvalOf = (db: DB, id: string) => db.prepare("SELECT approved_sha256, approver, method, created_at FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(id) as Approval | undefined;

/** Whether the proposal's stored terms still hash to its hash and to the approved hash. */
function intact(p: Proposal, a: Approval): boolean {
  try {
    const h = termsHash(JSON.parse(p.terms_json) as Terms);
    return h === p.terms_sha256 && h === a.approved_sha256;
  } catch {
    return false;
  }
}

/** The people an approval names ("max (passkey …) + anna (passkey …)": two) and whether it names a security key. */
function named(approver: string): { people: string[]; bothKeys: number } {
  const parts = approver.split(" + ");
  return { people: parts.map((x) => personName(x)), bothKeys: parts.filter((x) => /\(passkey and security key\)/.test(x)).length };
}

/**
 * Each stored signature of `table` for these exact terms that verifies against its own pinned key: whose key it is.
 * `live` (2 Dec, approver continuity): the proposal has not begun (approved, held, blocked, failed before it paid), so a
 * signature counts only while its key is still ACTIVE: a key revoked, replaced or erased since signs nothing that has not
 * run, even if nothing sent the proposal back (src/engine/host.ts voidSignedBy). Once a payment is EXECUTING or EXECUTED
 * its signatures stand as they were made: a resume finishes it, and verify still reads what ran as signed.
 */
function verifiedSigners(db: DB, table: "passkey_assertions" | "security_key_assertions", p: Proposal, signed: string, keyOf: (id: string, verifiedAt: string) => (PinnedKey & { label: string; enrolled_at: string; status?: string; registration_json?: string; aaguid?: string | null }) | string | null, live: boolean, browserConfirmed = false): { labels: Set<string>; signers: Signer[]; problem: string | null; rows: number } {
  // The signed terms, so a browser-confirmed (SPC) signature is checked against their payee and amount (src/passkey/spc.ts).
  let terms: unknown;
  try { terms = JSON.parse(p.terms_json) as unknown; } catch { terms = null; }
  const where = table === "passkey_assertions" ? "AND outcome = 'APPROVED'" : "";
  let stored: { assertion_sha256: string; credential_id: string; assertion_json: string; verified_at: string }[];
  try {
    stored = db.prepare(`SELECT assertion_sha256, credential_id, assertion_json, verified_at FROM ${table} WHERE proposal_id = ? AND terms_sha256 = ? ${where} ORDER BY verified_at`).all(p.proposal_id, p.terms_sha256) as typeof stored;
  } catch {
    stored = []; // no such table: nothing was ever signed with a security key here
  }
  const labels = new Set<string>();
  const signers: Signer[] = [];
  let problem: string | null = null;
  for (const s of stored) {
    const key = keyOf(s.credential_id, s.verified_at);
    let why: string | null;
    if (typeof key === "string") why = `signed by ${s.credential_id.slice(0, 8)}, but ${key}`;
    else if (!key) why = `signed by a key that is not enrolled (${s.credential_id.slice(0, 8)})`;
    else if (live && key.status !== "ACTIVE") why = `signed by ${s.credential_id.slice(0, 8)}, whose key was revoked before the payment began: a signature counts only while its key is active`;
    else if (Date.parse(key.enrolled_at) > Date.parse(s.verified_at)) why = "signed before the key was enrolled";
    else {
      let response: AuthenticationResponseJSON | null = null;
      try { response = JSON.parse(s.assertion_json) as AuthenticationResponseJSON; } catch { /* below */ }
      if (!response || assertionSha256(response) !== s.assertion_sha256) why = "the stored signature was changed";
      else {
        const v = verifyStoredSignature(response, signed, key, approvalRule(p.kind, s.verified_at, terms));
        why = v.ok ? null : v.reason;
        // A synced key signs nothing that has not run where the company requires device-bound keys (./deviceBound.ts).
        const synced = why === null && live ? deviceBoundRefusal(db, key, saysSynced(response.response.authenticatorData)) : null;
        if (synced) why = `signed by ${s.credential_id.slice(0, 8)}, but ${synced}`;
        // Nor does a key of a model the FIDO Metadata Service had reported unsafe when it signed (src/passkey/modelStatus.ts).
        const stopped = why === null && live ? stoppedModelRefusal(db, key.aaguid, s.verified_at) : null;
        if (stopped) why = `signed by ${s.credential_id.slice(0, 8)}, but ${stopped}`;
        // Above the company's amount (approval.browser_confirmed_eur) only a signature the browser itself confirmed counts.
        if (why === null && browserConfirmed && !isSpcAssertion(response)) why = `signed by ${s.credential_id.slice(0, 8)} without the browser's own payment confirmation (Secure Payment Confirmation), which the company requires above its amount (${BROWSER_CONFIRMED_KEY})`;
      }
    }
    // Whose key: its account where the ledger records one, and its name as four eyes reads it (./samePeople.ts). A
    // person's added key in Purser Cloud is labelled on their name ("Carla CFO (key 2)", 2 Dec), and is on their
    // account: two keys of one person are one person here, however they are labelled.
    if (why === null && key && typeof key !== "string") { labels.add(personName(key.label)); signers.push(signerOf(db, key.credential_id, key.label)); }
    else problem ??= why;
  }
  return { labels, signers, problem, rows: stored.length };
}

/**
 * Why `p`'s passkey approval is not backed by verifying signatures over its exact terms, or null when it is. `then` (a
 * dossier of a payment that has begun): the number of people is the one asked when it was approved, not today's.
 */
function passkeyRefusal(db: DB, filed: Proposal, a: Approval, live: boolean, depth = 0, then = false): string | null {
  const id = filed.proposal_id;
  if (!intact(filed, a)) return `${id}: the stored terms do not hash to the approved hash`;
  // The kind inside the signed terms, not the column beside them (which the hash does not cover).
  const p: Proposal = { ...filed, kind: String((JSON.parse(filed.terms_json) as { kind?: unknown }).kind) };
  let signed: string;
  try {
    signed = approvalHashOf(p);
  } catch (e) {
    return `${id}: ${(e as Error).message}`;
  }
  const { people, bothKeys } = named(a.approver);
  // Four eyes is read from the signed terms (src/policy/fourEyes.ts), not only from the names on the row.
  // Where the audit log does not say which rules those were, the approval does not stand: today's may be looser.
  const asked = then ? ruleAtApproval(db, id) : null;
  const unsure = typeof asked === "string" ? asked : null, rule = typeof asked === "string" ? null : asked;
  let needs = people.length;
  // What else was paid to its payee counts only while it may still be sent (`live`): once it ran, or its payout may be
  // out, it is looked up as it was signed (24 Dec 2026): the earlier payments are not added again, and an unusual amount
  // is what its signed terms say, or for a dossier also what had been paid by its approval.
  try { if (fourEyes(db, p, rule?.value, rule?.at, { ran: !live, ...(rule ? { paid: rule.paid } : {}) })) needs = Math.max(needs, 2); } catch { needs = Math.max(needs, 2); }
  // Only a passkey the enrolment ceremony sealed counts (src/passkey/seal.ts): not a row written into the ledger.
  // Key transparency (4 Dec, src/keylog/log.ts): and only as the company's key log holds it, at a signed tree head
  // consistent with the last one seen (a no-op while the log is off for this ledger).
  // Browser-confirmed approvals (src/policy/browserConfirmed.ts), read live as a revoked key is: before the payment
  // begins, a passkey signature counts above the company's amount only if the browser itself showed the payee and amount.
  let spcNeeded: boolean;
  try { spcNeeded = live && browserConfirmRequired(db, p); } catch { spcNeeded = live; }
  const own = verifiedSigners(db, "passkey_assertions", p, signed, (cid, at) => {
    const pk = passkeyById(db, cid);
    return pk ? sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live, at }) ?? pk : null;
  }, live, spcNeeded);
  if (own.labels.size === 0 && own.rows === 0 && depth === 0) {
    // A line of a signed batch has no signature of its own: the CFO signed the batch, whose terms list this line's hash.
    const viaBatch = batchRefusal(db, p, live, then);
    if (viaBatch === null) return unsure;
    if (viaBatch !== "not in a batch") return viaBatch;
  }
  if (own.labels.size === 0) return `${id}: approved as a passkey approval, but ${own.rows === 0 ? "no passkey signature is stored for its terms" : `no stored passkey signature verifies over its exact terms (${own.problem})`}`;
  if (unsure !== null) return unsure;
  // Different people: the same account or the same name is one person; one person's keys count once (./samePeople.ts).
  const distinct = countPeople(own.signers);
  if (distinct < needs) return `${id}: needs the passkey signatures of ${needs} different people, and ${distinct} verif${distinct === 1 ? "ies" : "y"}${distinct < own.labels.size ? " (keys of one account count as one person)" : ""}${own.problem ? ` (${own.problem})` : ""}`;
  if (bothKeys) {
    const sk = verifiedSigners(db, "security_key_assertions", p, signed, (cid) => {
      try { return (db.prepare("SELECT * FROM security_keys WHERE credential_id = ?").get(cid) as (PinnedKey & { label: string; enrolled_at: string; status: string; registration_json: string; aaguid: string | null }) | undefined) ?? null; } catch { return null; }
    }, live);
    // One person's two keys (./samePeople.ts sameHolder): the same account; by name, as the approval names them, only where
    // the keys have none. Everyone the approval says signed with both needs both.
    const both = own.signers.filter((o) => (o.account !== null || people.includes(o.name)) && sk.signers.some((s) => sameHolder(o, s)));
    if (countPeople(both) < bothKeys) return `${id}: approved with a passkey and a security key, but no stored security key signature of the same person verifies over its exact terms${sk.problem ? ` (${sk.problem})` : ""}`;
  }
  return null;
}

/** Null when `line` is in a batch the CFO signed (verifying signatures) whose signed terms list it with its exact hash. */
function batchRefusal(db: DB, line: Proposal, live: boolean, then: boolean): string | null {
  const b = signedBatchOf(db, line, live, then);
  return "batch" in b ? null : b.why;
}

/** That batch, or why there is none. */
function signedBatchOf(db: DB, line: Proposal, live: boolean, then = false): { batch: string } | { why: string } {
  const batches = db.prepare("SELECT batch_id FROM batch_lines WHERE proposal_id = ? AND terms_sha256 = ? ORDER BY batch_id DESC").all(line.proposal_id, line.terms_sha256) as { batch_id: string }[];
  if (batches.length === 0) return { why: "not in a batch" };
  let last = `${line.proposal_id}: no batch it is in was signed`;
  for (const { batch_id } of batches) {
    const b = proposalOf(db, batch_id);
    const ba = approvalOf(db, batch_id);
    if (!b || b.kind !== BATCH_KIND || !ba || ba.method !== "passkey") continue;
    let listed: boolean;
    try {
      listed = ((JSON.parse(b.terms_json) as { lines?: { proposal_id?: unknown; terms_sha256?: unknown }[] }).lines ?? [])
        .some((l) => l.proposal_id === line.proposal_id && l.terms_sha256 === line.terms_sha256);
    } catch { listed = false; }
    if (!listed) { last = `${line.proposal_id}: batch ${batch_id}'s signed terms do not list it with these terms`; continue; }
    const why = passkeyRefusal(db, b, ba, live, 1, then);
    if (why === null) return { batch: batch_id };
    last = `${line.proposal_id} is a line of batch ${batch_id}: ${why}`;
  }
  return { why: last };
}

/**
 * For a payment approved by code within the limit to pay alone: why that approval does not stand, or null when it does,
 * with the limit it stood on. It stands only with its proposal.within_limit record over the approved hash, a limit in
 * force at that moment (signed by the CFO, or a labelled system default) and the exact amount within it. `signature`
 * also re-verifies the signed limit's own passkey signature (`then`: by the number of people asked when it was signed).
 */
export function policyApprovalCheck(db: DB, proposalId: string, opts: { signature: boolean; then?: boolean }): { ok: true; limit: AloneRecord } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason: `${proposalId}: ${reason}` });
  const p = proposalOf(db, proposalId);
  const a = approvalOf(db, proposalId);
  if (!p || !a) return no("no approval on record");
  if (a.method !== POLICY_METHOD) return no(`approved by ${a.method}, not by the policy`);
  if (!ALONE_KINDS.has(p.kind)) return no(`a ${p.kind} is never paid alone`);
  if (!intact(p, a)) return no("the stored terms do not hash to the approved hash");
  // 30 Nov: terms that ask for two people (an amount far above what the payee is usually paid, src/policy/usualAmount.ts)
  // are never paid on code's approval; approveWithinLimit refuses them, and so does execution.
  if (signedTwoPeople(JSON.parse(p.terms_json) as { two_people?: unknown })) return no("its signed terms need two people's passkeys (an amount far above what the payee is usually paid), so code never approves it alone");
  const corrected = correctedStop(JSON.parse(p.terms_json));
  if (corrected) return no(corrected);
  const rec = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(WITHIN_LIMIT, proposalId) as { seq: number; payload_json: string } | undefined;
  let recorded: string | undefined, onPractice = false;
  try {
    const said = rec ? JSON.parse(rec.payload_json) as { terms_sha256?: string; limit_source?: unknown } : undefined;
    recorded = said?.terms_sha256; onPractice = said?.limit_source === PRACTICE_LIMIT_SOURCE;
  } catch { recorded = undefined; }
  if (!rec || recorded !== a.approved_sha256) return no(`approved by the policy, but no ${WITHIN_LIMIT} record stands for these terms`);
  const limit = onPractice ? practiceLimit(db, rec.seq) : aloneLimitRecord(db, rec.seq);
  if (!limit) return no("approved by the policy, but no limit to pay alone was in force then (none signed by the CFO, and no labelled system default)");
  // The practice limit covers only an invoice Purser made itself, planned at the made-up bank (./practiceAlone.ts).
  const notPractice = onPractice ? practiceRecordRefusal(db, proposalId) : null;
  if (notPractice) return no(notPractice);
  const t = JSON.parse(p.terms_json) as { amount?: unknown; currency?: unknown };
  if (aloneDecision(t.amount, t.currency, limit) !== "within") return no(`${String(t.currency)} ${String(t.amount)} is not within the ${limit.currency} ${limit.amount} in force then`);
  // Task mandates (26 Nov): an agent under them was approved alone only on a mandate in force then (src/policy/taskMandates.ts).
  let named: { agent?: unknown; mandate?: unknown } = {};
  try { named = JSON.parse(rec.payload_json) as typeof named; } catch { named = {}; }
  const outside = aloneGate().executionRefusal(db, typeof named.agent === "string" ? named.agent : "", named.mandate, rec.seq);
  if (outside) return no(`approved by the policy, but ${outside}`);
  if (opts.signature && limit.source.kind === "signed") {
    const lp = proposalOf(db, limit.source.proposal_id);
    const la = approvalOf(db, limit.source.proposal_id);
    // The limit is a policy change that ran: its signature stands as it was made (not `live`).
    const why = lp && la ? passkeyRefusal(db, lp, la, false, 0, opts.then === true) : `${limit.source.proposal_id} has no approval`;
    if (why) return no(`the limit to pay alone it stood on is not signed: ${why}`);
  }
  return { ok: true, limit };
}

/** A payout row in one of these states sent nothing, or what it sent came back: no money of it is out. */
const NOTHING_OUT = ["CANCELLED", "FAILED", "RETURNED", "REFUNDED"];

/**
 * 2 Dec (money-path review, should-fix 3): the request id of a payout of this proposal that may have sent money, or null.
 * A payment that finished FAILED after a lost answer keeps its payout row SUBMITTING: the transfer may exist at the
 * bank. Any row under the request id its signed terms name (or a replacement of it; for a batch, under any of its
 * lines') that is not in a state that sent nothing (NOTHING_OUT) counts. Such a payment is treated like one that is
 * EXECUTING: a key that stops does not send it back (src/engine/host.ts voidSignedBy), and its signatures stand for its
 * retry, which adopts exactly that payout and, with the signer's key stopped, never sends it again (signerStopped).
 * `own`: only a row under the payment's own request id, not a replacement of it (resumeRefusal). `mine`: only a row
 * written for these very terms: a bill filed again carries the request id of the first time (src/payouts/requestId.ts).
 */
export function payoutUnderWay(db: DB, proposalId: string, o: { own?: boolean; mine?: boolean } = {}): string | null {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p) return null;
  const rid = (json: string): string | null => {
    try { const r = (JSON.parse(json) as { transfer_request_id?: unknown }).transfer_request_id; return typeof r === "string" && r ? r : null; } catch { return null; }
  };
  const ids = [{ id: rid(p.terms_json), sha: p.terms_sha256 }];
  if (p.kind === BATCH_KIND) {
    for (const l of db.prepare("SELECT l.terms_json, l.terms_sha256 FROM batch_lines bl JOIN proposals l ON l.proposal_id = bl.proposal_id WHERE bl.batch_id = ?").all(proposalId) as { terms_json: string; terms_sha256: string }[]) ids.push({ id: rid(l.terms_json), sha: l.terms_sha256 });
  }
  const rows = db.prepare(`SELECT request_id, status FROM transfers WHERE (request_id = ?${o.own ? "" : " OR replaces_request_id = ?"})${o.mine ? " AND approval_sha256 = ?" : ""} ORDER BY rowid`);
  for (const { id, sha } of ids) {
    if (!id) continue;
    // A closed row under which the bank held a transfer all the same may be this money (src/payouts/rowConflict.ts).
    const r = (rows.all(id, ...(o.own ? [] : [id]), ...(o.mine ? [sha] : [])) as { request_id: string; status: string }[]).find((x) => !NOTHING_OUT.includes(x.status) || rowConflict(db, x.request_id));
    if (r) return r.request_id;
  }
  return null;
}

/**
 * Why a payment that code approved to be paid alone may not go out, or null: the Payer or the Checker is paused (by the
 * CFO, or by Sentinel Guard), or was paused at some moment since that approval, a pause lifted in between included. Such
 * an approval pays nothing any more: the invoice is paid again on a new proposal. The same once a credit note names the
 * bill (./creditHold.ts). A payment a person signed is not
 * touched. Asked by the execution guard and, through signerStopped, right before every create at the bank.
 */
export function pausedSinceApproval(db: DB, proposalId: string): string | null {
  const a = approvalOf(db, proposalId);
  if (a?.method !== POLICY_METHOD) return null;
  const now = aloneAgentPaused(db);
  const name = now === "checker" ? "Checker" : "Payer";
  if (now) return `the ${name} agent is paused, and this payment was approved by code to be paid alone: nothing is sent; a person decides`;
  const credited = creditedAloneRefusal(db, proposalId);
  if (credited) return `${credited}, and this payment was approved by code: nothing is sent on that approval`;
  if (alonePauseTouched(db, a.created_at)) return "the Payer or Checker agent was paused after code approved this payment to be paid alone: nothing is sent on that approval; pay the invoice again";
  return null;
}

/**
 * Why nothing new may be sent on `proposalId`'s approval now, or null. Asked right before EVERY create at the bank (a
 * transfer, a conversion, an Airwallex batch, its items, its submit), also by a run the execution guard let begin: the
 * keys behind a passkey approval stopped since they signed, no signature stands behind it at all, a typed hash prefix
 * made it (22 December), or code's approval has no record behind it; or it was signed before a person released a bill
 * its supplier collects itself (24 December, ./debitHold.ts signedBeforeRelease). A payout that may have gone out is
 * still looked up and adopted: that sends nothing.
 */
export function signerStopped(db: DB, proposalId: string): string | null {
  return keyStopped(db, proposalId) ?? signedBeforeRelease(db, proposalId);
}

/**
 * The same, in words, for a payout an earlier run began and the bank does not show: it is not sent again, and its row
 * stays open to be looked up.
 */
export function resendStopped(db: DB, proposalId: string, requestId: string): string | null {
  const key = keyStopped(db, proposalId), why = key ? `${pausedSinceApproval(db, proposalId) ? `the approval by code of ${proposalId} does not stand` : `the approval key that signed ${proposalId} stopped since`} (${key})` : signedBeforeRelease(db, proposalId);
  return why ? `${why}; nothing is found at Airwallex under ${requestId} and nothing is sent again on it: the payout stays open and is looked up, a person whose key is active signs a new proposal` : null;
}

/** Why the approval of `proposalId` itself does not stand now (its keys, its signatures, code's record), or null. */
function keyStopped(db: DB, proposalId: string): string | null {
  const p = proposalOf(db, proposalId);
  const a = approvalOf(db, proposalId);
  if (!p || !a) return null;
  if (a.method === POLICY_METHOD) {
    const c = policyApprovalCheck(db, proposalId, { signature: true });
    return c.ok ? pausedSinceApproval(db, proposalId) : c.reason;
  }
  if (a.method === "passkey") return passkeyRefusal(db, p, a, true);
  const typed = typedApprovalRefusal(db);
  return typed ? `${proposalId}: approved by ${a.method} (a typed hash prefix), and ${typed}` : null;
}

/**
 * Why a restart may not carry on a payment that is EXECUTING, or null. A resume skips the checks a payment begins with,
 * so a row marked EXECUTING by hand would run on an approval nobody made: a typed hash prefix, `passkey` with no
 * signature, `policy` with no record. Where a payout of it may be out, under its OWN request id (a row that only
 * replaces it is another payout), the resume goes on to look it up and adopt it, and sends nothing (signerStopped).
 */
export function resumeRefusal(db: DB, proposalId: string): string | null {
  const a = approvalOf(db, proposalId);
  if (!a || payoutUnderWay(db, proposalId, { own: true }) !== null) return null;
  if (a.method === "passkey" || a.method === POLICY_METHOD) return approvalSignatureRefusal(db, proposalId);
  const typed = typedApprovalRefusal(db);
  return typed ? `${proposalId}: approved by ${a.method} (a typed hash prefix), and ${typed}` : null;
}

/** Whether money of this proposal may be out, so its signatures stand as they were made (approvalSignatureRefusal). */
function hasBegun(db: DB, proposalId: string): boolean {
  const { status } = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string };
  return status === "EXECUTING" || status === "EXECUTED" || (status === "FAILED" && payoutUnderWay(db, proposalId) !== null);
}

/**
 * What an approval that stands (approvalSignatureRefusal says null) stands on, for who reads the payment later; null when
 * it does not stand. `passkey`: a signature over this payment's own terms. `batch`: a signature over the batch `in`, whose
 * terms list this one's hash. `limit`: Purser's code, within a limit a person signed in the policy change `in`. `code`:
 * Purser's code, within a limit nobody signed (a labelled default, the practice limit). Reads only: it decides nothing.
 */
export interface ApprovalBasis { by: "passkey" | "batch" | "limit" | "code" | "typed"; in: string | null }
export function approvalBasis(db: DB, proposalId: string): ApprovalBasis | null {
  const p = proposalOf(db, proposalId), a = approvalOf(db, proposalId);
  if (!p || !a || approvalSignatureRefusal(db, proposalId, { asApproved: true }) !== null) return null;
  if (a.method === POLICY_METHOD) {
    const c = policyApprovalCheck(db, proposalId, { signature: false, then: hasBegun(db, proposalId) });
    if (!c.ok) return null;
    return c.limit.source.kind === "signed" ? { by: "limit", in: c.limit.source.proposal_id } : { by: "code", in: null };
  }
  if (a.method !== "passkey") return { by: "typed", in: null };
  const own = db.prepare("SELECT 1 FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED' LIMIT 1").get(proposalId, p.terms_sha256);
  if (own) return { by: "passkey", in: null };
  const begun = hasBegun(db, proposalId), b = signedBatchOf(db, p, !begun, begun);
  return "batch" in b ? { by: "batch", in: b.batch } : null;
}

/**
 * Why the approval on record for `proposalId` does not stand on what only its approver could have made, or null when it
 * does (see the top of this file). Reads the ledger and verifies signatures; writes nothing. `asApproved` is for a
 * payment's dossier only (src/dossier/dossier.ts), never for anything that lets money move: once the payment has begun,
 * what the approval needed (how many people, a post-quantum signature and how its key was unlocked) is what was asked when it was given
 * (src/policy/ruleAtApproval.ts), so a rule the CFO tightens later does not call a payment made before it unsigned.
 */
export function approvalSignatureRefusal(db: DB, proposalId: string, o: { asApproved?: boolean } = {}): string | null {
  const p = proposalOf(db, proposalId);
  const a = approvalOf(db, proposalId);
  if (!p || !a) return `${proposalId} has no approval`;
  if (a.method === "passkey" || a.method === POLICY_METHOD) {
    // Not begun yet (approved, held, blocked, failed before it paid): only active keys' signatures count (verifiedSigners).
    // A FAILED payment whose payout may have gone out (should-fix 3) keeps them, as an executing one does: its retry
    // adopts exactly that payout, and never sends it again on a stopped key (signerStopped, in the executors).
    const begun = hasBegun(db, proposalId);
    const then = begun && o.asApproved === true;
    if (a.method === POLICY_METHOD) {
      const c = policyApprovalCheck(db, proposalId, { signature: true, then });
      return c.ok ? null : c.reason;
    }
    // 4 Dec: once the company bound a post-quantum leg (src/passkey/pqLeg.ts), its stored ML-DSA signature over the same
    // terms must verify too: the hardware passkey's alone is refused, as the leg's alone is.
    const refusal = passkeyRefusal(db, p, a, !begun, 0, then);
    if (refusal !== null) return refusal;
    const rule = then ? ruleAtApproval(db, proposalId) : null;
    return typeof rule === "string" ? rule : pqLegRefusal(db, proposalId, p.terms_sha256, !begun, rule);
  }
  // A typed hash prefix, or any other method written into the row: decide() makes no such approval, so none runs.
  const typed = typedApprovalRefusal(db);
  if (typed) return `${proposalId}: approved by ${a.method} (a typed hash prefix), and ${typed}`;
  // A test's in-memory ledger permitted it: still none once a passkey was enrolled before it.
  const keys = db.prepare("SELECT status, enrolled_at FROM passkeys").all() as { status: string; enrolled_at: string }[];
  const enrolled = keys.some((k) => k.status === "ACTIVE" || Date.parse(k.enrolled_at) <= Date.parse(a.created_at));
  return enrolled ? `${proposalId}: approved by ${a.method} (a typed hash prefix), but a passkey is enrolled: only a passkey signature approves` : null;
}

/** The limit's source in words, for the record and verify. */
export { sourceWords };
