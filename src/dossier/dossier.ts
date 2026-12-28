// The per-payment authorisation dossier: for an auditor or a bank dispute, one payment's whole case, read from the ledger
// and nothing else (npm run dossier, GET /v1/engine/proposals/{id}/dossier). What it holds:
//   - the payment: the payee, the account as people are shown it (masked), the amount, the proposal's status;
//   - the exact terms, their SHA-256 as filed and as recomputed now, and the challenge a passkey signs over them
//     (SHA-256("purser/approve/v1" || terms hash), src/lib/challengeDomain.ts);
//   - who approved: each approval with its method and time, each passkey that signed (its credential id and label), the
//     signed assertion itself (so the signature can be checked offline), and whether the stored signature verifies now
//     (src/policy/signedApproval.ts approvalSignatureRefusal: the check the execution guard makes; for a payment that has
//     begun, how many people had to sign is read from the rules in force when it was approved, not from today's);
//   - the CFO policy in force when it was filed and when it was signed (policy_versions), each version's rules checked
//     against its recorded hash;
//   - the checks that ran: the invoice's findings and status, how its e-mail was authenticated, the Checker agent's
//     decision, and the guard's steps from the audit log;
//   - the rail: each transfer's id, request id and status;
//   - the audit rows of this payment with their hashes, the chain's head, and the latest signed checkpoint;
//   - how to check it offline (src/dossier/verify.ts, npm run dossier -- --verify);
//   - the company's signature over all of the above with its audit checkpoint key, or the plain words that it has none
//     (src/dossier/signature.ts).
// Read only: it runs SELECTs, verifies and signs its own text; it changes no payment and no row of the ledger. Account numbers appear only as the ledger keeps them in the
// terms (last four, BIC); audit payloads are stored masked already. Test money only.

import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { GENESIS, verifyAuditChain } from "../audit/log.js";
import { isIntent, parseCheckpoint, signatureValid, splitCheckpointFile, type Checkpoint } from "../audit/checkpoint.js";
import { checkpointStore } from "../audit/checkpointer.js";
import type { DB } from "../db/open.js";
import { APPROVE_TAG, CHALLENGE_SCHEME } from "../lib/challengeDomain.js";
import { challengeFor, rawChallengeFor } from "../passkey/storedSignature.js";
import { sha256Hex } from "../lib/terms.js";
import { approvalHashOf, coseP256 } from "../metal/ownersExecute.js";
import { approvalBasis, approvalSignatureRefusal, policyApprovalCheck, POLICY_METHOD, sourceWords, type ApprovalBasis } from "../policy/signedApproval.js";
import { policyAt, policySha } from "../policy/versions.js";
import { RECEIPT_FORMAT } from "../try/receipt.js";
import { dossierSigner, signDossier, type CompanySignature } from "./signature.js";

export const DOSSIER_FORMAT = "purser.payment-dossier/v1";
export const DOSSIER_NOTE = "A payment's authorisation dossier, read from Purser's ledger: test money only (the Airwallex sandbox or a simulated bank); nothing in it moved real money.";

/** A passkey's signed assertion in the shape src/try/receipt.ts verifies, without the terms (the dossier's own are used). */
export interface DossierReceipt {
  receipt: typeof RECEIPT_FORMAT;
  challenge_scheme?: typeof CHALLENGE_SCHEME;
  note: string;
  terms_sha256: string;
  algorithm: "ES256";
  public_key: { kty: "EC"; crv: "P-256"; x: string; y: string };
  credential_id: string;
  rp_id: string;
  origin: string;
  assertion: { authenticatorData: string; clientDataJSON: string; signature: string };
  verified_by_server_at: string;
}

export interface PolicyAt { version: number; sha256: string; recorded_at: string; intact: boolean; values: Record<string, string> }
export interface DossierAuditRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload: Record<string, unknown>; prev_hash: string; row_hash: string }

export interface PaymentDossier {
  format: typeof DOSSIER_FORMAT;
  note: string;
  /** When the dossier was read from the ledger. */
  made_at: string;
  payment: {
    proposal_id: string; kind: string; status: string; created_at: string; created_by: string; expires_at: string;
    payee: string; account: string; amount: string; currency: string; reference: string | null; invoice_no: string | null;
  };
  terms: { terms: Record<string, unknown>; sha256: string; recomputed_sha256: string | null; match: boolean; signed_sha256: string; challenge: string; challenge_words: string };
  approvals: {
    decision: string; approver: string; method: string; at: string; approved_sha256: string; note: string | null; policy_version: number | null;
    passkeys: { credential_id: string; label: string | null; outcome: string; verified_at: string; counter: number; receipt: DossierReceipt | null }[];
    cosigners: { credential_id: string; person: string; approver: string; at: string }[];
  }[];
  /** Whether the approval on record stands: the execution guard's check, a payment that has begun by the rules it was approved under. */
  signature: {
    verifies: boolean; detail: string;
    /** What it stands on (src/policy/signedApproval.ts approvalBasis), or null when it does not verify. */
    by: ApprovalBasis["by"] | null;
    /** The batch, or the policy change that set the limit, whose own dossier holds the passkey signature; null when this one does, or none exists. */
    signed_in: string | null;
  };
  policy: { at_proposal: PolicyAt | null; at_approval: PolicyAt | null };
  checks: {
    invoices: { id: string; invoice_no: string; vendor: string; status: string; total: string; currency: string; doc_sha256: string; mail_auth: string | null; read_by?: string | null; findings: { code: string; level: string; detail: string }[]; checker: Record<string, unknown> | null }[];
    /** The steps the proposal went through, from the audit log: filed, signed, guarded, executed, refused. */
    guard: { seq: number; ts: string; event: string; detail: string }[];
  };
  rail: { transfers: { transfer_id: string | null; request_id: string; status: string; amount: string; currency: string; method: string; fee_actual: string | null; failure_reason: string | null; updated_at: string }[] };
  audit: {
    rows: DossierAuditRow[];
    chain: { ok: true; rows: number; head: string } | { ok: false; seq: number; reason: string };
    checkpoint: (Checkpoint & { signature_valid: boolean; covers_rows: boolean; matches_ledger: boolean }) | null;
  };
  verify: string[];
  /** The company's signature over the whole dossier; absent in a dossier made before 24 December 2026. */
  company_signature?: CompanySignature;
}

/** The keys of the CFO policy a payment's dossier shows: the limits and the approval rules, and this payee's own. */
const policyKeyShown = (key: string, payee: string) => key === "freeze" || key.startsWith("ap.alone") || key.startsWith("approval.") || key === `counterparty:${payee}`;
const MAX_ROWS = 400;

const parse = <T>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; } };
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The payment as the exact terms state it: what the payment block shows, and what the offline check holds it to. */
export function paymentOfTerms(kind: string, terms: Record<string, unknown>): Pick<PaymentDossier["payment"], "payee" | "account" | "amount" | "currency" | "reference" | "invoice_no"> {
  return {
    payee: str(terms.beneficiary_name) ?? str(terms.vendor) ?? "",
    account: kind === "supplier_payment"
      ? [str(terms.account), str(terms.clearing)].filter((x): x is string => !!x).join(" · ")
      : str(terms.iban_last4) ? `•••• ${str(terms.iban_last4)}${str(terms.bic) ? ` · BIC ${str(terms.bic)}` : ""}` : "",
    amount: str(terms.amount) ?? "", currency: str(terms.currency) ?? "", reference: str(terms.reference), invoice_no: str(terms.invoice_no),
  };
}

/** The proposal an id names: a proposal (P-…), an inbox invoice (AP-…), or a transfer's id or request id. */
function proposalIdOf(db: DB, id: string): string | null {
  const p = db.prepare("SELECT proposal_id FROM proposals WHERE proposal_id = ?").get(id) as { proposal_id: string } | undefined;
  if (p) return p.proposal_id;
  const inv = db.prepare("SELECT proposal_id FROM ap_invoices WHERE id = ? AND proposal_id IS NOT NULL").get(id) as { proposal_id: string } | undefined;
  if (inv) return inv.proposal_id;
  const t = db.prepare("SELECT request_id FROM transfers WHERE transfer_id = ? OR request_id = ? LIMIT 1").get(id, id) as { request_id: string } | undefined;
  if (!t) return null;
  const byRequest = db.prepare("SELECT proposal_id FROM proposals WHERE json_extract(terms_json, '$.transfer_request_id') = ? ORDER BY created_at LIMIT 1").get(t.request_id) as { proposal_id: string } | undefined;
  return byRequest?.proposal_id ?? null;
}

function policyOf(db: DB, version: number | null | undefined, payee: string): PolicyAt | null {
  if (typeof version !== "number") return null;
  const p = policyAt(db, version);
  if (!p) return null;
  return {
    version: p.version, sha256: p.sha256, recorded_at: p.created_at, intact: policySha(p.values) === p.sha256,
    // The limit to pay alone is listed only once it is set: "" here says none was (the CFO signs every payment).
    values: Object.fromEntries(Object.entries({ "ap.alone_eur": "", ...p.values }).filter(([k]) => policyKeyShown(k, payee)).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

/** The signed assertion as a receipt the offline check reads; null when it cannot be one (a key that is not P-256, another hash signed). */
function receiptOf(row: { credential_id: string; assertion_json: string; verified_at: string }, key: { public_key: string; rp_id: string; origin: string } | undefined, signed: string, termsSha: string): DossierReceipt | null {
  if (!key || signed !== termsSha) return null;
  const r = parse<AuthenticationResponseJSON | null>(row.assertion_json, null);
  const a = r?.response;
  if (!a || typeof a.authenticatorData !== "string" || typeof a.clientDataJSON !== "string" || typeof a.signature !== "string") return null;
  let x: string, y: string;
  try {
    const k = coseP256(key.public_key);
    x = Buffer.from(k.qx.slice(2), "hex").toString("base64url");
    y = Buffer.from(k.qy.slice(2), "hex").toString("base64url");
  } catch { return null; }
  const client = parse<{ challenge?: unknown }>(Buffer.from(a.clientDataJSON, "base64url").toString("utf8"), {});
  const v0 = client.challenge === rawChallengeFor(termsSha);
  return {
    receipt: RECEIPT_FORMAT, ...(v0 ? {} : { challenge_scheme: CHALLENGE_SCHEME }),
    note: "A passkey approval recorded in Purser's ledger, test money.", terms_sha256: termsSha, algorithm: "ES256",
    public_key: { kty: "EC", crv: "P-256", x, y }, credential_id: row.credential_id, rp_id: key.rp_id, origin: key.origin,
    assertion: { authenticatorData: a.authenticatorData, clientDataJSON: a.clientDataJSON, signature: a.signature }, verified_by_server_at: row.verified_at,
  };
}

/** The last signed checkpoint of this ledger, with what it says about these rows; null when checkpoints are off. */
export function checkpointOf(db: DB, maxSeq: number): PaymentDossier["audit"]["checkpoint"] {
  let text: string;
  try { text = checkpointStore(db).read(); } catch { return null; }
  const cps = splitCheckpointFile(text).map(parseCheckpoint).filter((x): x is Checkpoint => typeof x !== "string" && !isIntent(x));
  const cp = cps.at(-1);
  if (!cp) return null;
  const at = cp.entries === 0 ? { row_hash: GENESIS } : db.prepare("SELECT row_hash FROM audit_log WHERE seq = ?").get(cp.entries) as { row_hash: string } | undefined;
  let valid: boolean;
  try { valid = signatureValid(cp); } catch { valid = false; }
  return { ...cp, signature_valid: valid, covers_rows: cp.entries >= maxSeq, matches_ledger: at?.row_hash === cp.head };
}

/** Events that are a step of the payment's own path (filed, signed, guarded, executed, refused), in the guard's list. */
const STEP = /^(proposal|payment|payout|transfer|execution|guard|fx|airwallex|approval|hold|cooldown|confirmation)\./;

/**
 * The dossier of the payment `id` names (a proposal, its invoice, or its transfer), signed as a whole with the company's
 * audit checkpoint key, or saying plainly that it is not signed; null when the ledger holds no such payment.
 */
export function paymentDossier(db: DB, id: string, now = new Date()): PaymentDossier | null {
  if (!proposalIdOf(db, id)) return null;
  dossierSigner(db); // first: outside a transaction it also writes this process's own checkpoint when one is due
  // Then who signs and what is signed, at one moment of the ledger: what passed the check is what gets the signature.
  const { by, d } = atOneMoment(db, () => ({ by: dossierSigner(db), d: readDossier(db, id, now) }));
  return d && signDossier(d, by);
}

/**
 * Runs `read` while nothing else writes to the ledger. Purser writes an audit row and a checkpoint only while it holds
 * the ledger's write lock (src/audit/log.ts, src/audit/checkpointer.ts), so with that lock held the rows, the chain and
 * the checkpoint file belong together. Without it, a runner that paid in between made an honest dossier NOT VALID, its
 * checkpoint counting more rows than its chain (found 24 Dec 2026). `read` writes nothing.
 */
export const atOneMoment = <T>(db: DB, read: () => T): T => db.transaction(read).immediate();

/** The same dossier without a signature, for a record that signs its own text (src/evidence/disputePack.ts). Reads only. */
export function readDossier(db: DB, id: string, now = new Date()): PaymentDossier | null {
  return atOneMoment(db, () => readNow(db, id, now));
}

function readNow(db: DB, id: string, now: Date): PaymentDossier | null {
  const pid = proposalIdOf(db, id);
  if (!pid) return null;
  const p = db.prepare("SELECT proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at, policy_version FROM proposals WHERE proposal_id = ?").get(pid) as
    { proposal_id: string; kind: string; terms_json: string; terms_sha256: string; created_by: string; status: string; expires_at: string; created_at: string; policy_version: number | null } | undefined;
  if (!p) return null;
  const terms = parse<Record<string, unknown>>(p.terms_json, {});
  let recomputed: string | null;
  try { recomputed = sha256Hex(JSON.stringify(sortKeys(terms))); } catch { recomputed = null; }
  let signed = p.terms_sha256;
  try { signed = approvalHashOf(p); } catch { /* terms whose on-chain digest does not follow: the hash itself is shown */ }
  const shown = paymentOfTerms(p.kind, terms);
  const payee = shown.payee;

  // Who approved, with each passkey's signed assertion.
  const keys = new Map((db.prepare("SELECT credential_id, public_key, rp_id, origin, label FROM passkeys").all() as { credential_id: string; public_key: string; rp_id: string; origin: string; label: string }[]).map((k) => [k.credential_id, k]));
  const assertions = db.prepare("SELECT credential_id, assertion_json, counter, outcome, verified_at FROM passkey_assertions WHERE proposal_id = ? ORDER BY verified_at, rowid").all(pid) as { credential_id: string; assertion_json: string; counter: number; outcome: string; verified_at: string }[];
  const cosigners = (db.prepare("SELECT credential_id, person, approver, created_at FROM cosignatures WHERE proposal_id = ? ORDER BY created_at, rowid").all(pid) as { credential_id: string; person: string; approver: string; created_at: string }[])
    .map((c) => ({ credential_id: c.credential_id, person: c.person, approver: c.approver, at: c.created_at }));
  const approvals = (db.prepare("SELECT decision, approver, method, created_at, approved_sha256, note, policy_version FROM approvals WHERE proposal_id = ? ORDER BY approval_id").all(pid) as
    { decision: string; approver: string; method: string; created_at: string; approved_sha256: string; note: string | null; policy_version: number | null }[]).map((a) => ({
    decision: a.decision, approver: a.approver, method: a.method, at: a.created_at, approved_sha256: a.approved_sha256, note: a.note, policy_version: a.policy_version ?? null,
    passkeys: assertions.map((s) => ({ credential_id: s.credential_id, label: keys.get(s.credential_id)?.label ?? null, outcome: s.outcome, verified_at: s.verified_at, counter: s.counter, receipt: receiptOf(s, keys.get(s.credential_id), signed, p.terms_sha256) })),
    cosigners,
  }));
  const approved = approvals.find((a) => a.decision === "APPROVED");
  let refusal: string | null, basis: ApprovalBasis | null = null;
  try {
    refusal = approved ? approvalSignatureRefusal(db, pid, { asApproved: true }) : `${pid} has no approval`;
    if (refusal === null) basis = approvalBasis(db, pid);
  } catch (e) { refusal = (e as Error).message; }

  // The invoices this payment pays, with their checks and how their e-mail was authenticated.
  const invoices = (db.prepare("SELECT id, invoice_no, vendor, status, total, currency, doc_sha256, findings_json, read_by FROM ap_invoices WHERE proposal_id = ? ORDER BY id").all(pid) as
    { id: string; invoice_no: string; vendor: string; status: string; total: string; currency: string; doc_sha256: string; findings_json: string; read_by: string | null }[]).map((i) => {
    const meta = parse<Record<string, unknown>>((db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(i.doc_sha256) as { meta_json: string } | undefined)?.meta_json, {});
    const checker = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.checker_decided' AND subject = ? ORDER BY seq DESC LIMIT 1").get(i.id) as { payload_json: string } | undefined;
    return {
      id: i.id, invoice_no: i.invoice_no, vendor: i.vendor, status: i.status, total: i.total, currency: i.currency, doc_sha256: i.doc_sha256,
      mail_auth: str(meta.mail_auth) ?? str(meta.sender_auth),
      // Who read it, as the inbox recorded (src/ap/inbox.ts read_by): "parser" is Purser's own code, else the model's id.
      read_by: i.read_by ?? null,
      findings: parse<{ code: string; level: string; detail: string }[]>(i.findings_json, []).map((f) => ({ code: f.code, level: f.level, detail: f.detail })),
      checker: checker ? parse<Record<string, unknown>>(checker.payload_json, {}) : null,
    };
  });

  // The rail: the payout(s) these terms made.
  const rid = str(terms.transfer_request_id);
  const transfers = (rid
    ? db.prepare("SELECT transfer_id, request_id, status, amount, currency, method, fee_actual, failure_reason, updated_at FROM transfers WHERE request_id = ? OR replaces_request_id = ? ORDER BY updated_at").all(rid, rid)
    : str(terms.invoice_no) ? db.prepare("SELECT transfer_id, request_id, status, amount, currency, method, fee_actual, failure_reason, updated_at FROM transfers WHERE invoice_no = ? ORDER BY updated_at").all(str(terms.invoice_no)) : []) as PaymentDossier["rail"]["transfers"];

  // The audit rows of this payment: about the proposal, its invoices, its batch or its payout.
  const subjects = [...new Set([pid, ...invoices.map((i) => i.id), ...(rid ? [rid] : []), ...transfers.flatMap((t) => [t.request_id, ...(t.transfer_id ? [t.transfer_id] : [])]),
    ...(db.prepare("SELECT batch_id FROM batch_lines WHERE proposal_id = ?").all(pid) as { batch_id: string }[]).map((b) => b.batch_id)])];
  const marks = subjects.map(() => "?").join(", ");
  const rows = (db.prepare(`SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log WHERE subject IN (${marks}) OR json_extract(payload_json, '$.proposal_id') IN (${marks}) ORDER BY seq LIMIT ${MAX_ROWS}`).all(...subjects, ...subjects) as
    { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; prev_hash: string; row_hash: string }[])
    .map((r): DossierAuditRow => ({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: parse<Record<string, unknown>>(r.payload_json, {}), prev_hash: r.prev_hash, row_hash: r.row_hash }));
  const guard = rows.filter((r) => STEP.test(r.event)).map((r) => ({ seq: r.seq, ts: r.ts, event: r.event, detail: stepWords(r) }));
  const maxSeq = rows.reduce((m, r) => Math.max(m, r.seq), 0);

  // A payment code approved alone: the limit it stood on and who set it, as the ledger's record of that limit says.
  const alone = approved?.method === POLICY_METHOD ? policyApprovalCheck(db, pid, { signature: false }) : null;
  const stoodOn = alone?.ok ? `a limit to pay alone of ${alone.limit.currency} ${alone.limit.amount}, ${sourceWords(alone.limit.source)}` : `the CFO's policy (${approved?.method ?? "none"})`;

  return {
    format: DOSSIER_FORMAT, note: DOSSIER_NOTE, made_at: now.toISOString(),
    payment: {
      proposal_id: p.proposal_id, kind: p.kind, status: p.status, created_at: p.created_at, created_by: p.created_by, expires_at: p.expires_at,
      ...shown,
    },
    terms: {
      terms, sha256: p.terms_sha256, recomputed_sha256: recomputed, match: recomputed === p.terms_sha256, signed_sha256: signed,
      challenge: challengeFor(signed), challenge_words: `a passkey signs SHA-256("${APPROVE_TAG}" || the terms hash's 32 bytes), base64url`,
    },
    approvals,
    signature: { verifies: approved !== undefined && refusal === null, detail: refusal ?? (approved!.method === "passkey" ? basisWords(basis, approved!.method) : `${basisWords(basis, approved!.method)} (${stoodOn})`), by: basis?.by ?? null, signed_in: basis?.in ?? null },
    policy: { at_proposal: policyOf(db, p.policy_version, payee), at_approval: policyOf(db, approved?.policy_version, payee) },
    checks: { invoices, guard },
    rail: { transfers },
    audit: { rows, chain: verifyAuditChain(db), checkpoint: checkpointOf(db, maxSeq) },
    verify: [
      "npm run dossier -- --verify <this file> --trust <the company's audit checkpoint key>: checks it offline with Node's own crypto, no network: the terms hash to terms.sha256; the payment block is what those terms say; each passkey signature verifies over SHA-256(\"purser/approve/v1\" || that hash) with its public key; each audit row hashes to its row_hash from its prev_hash; an approval on record stood when the dossier was made; the checkpoint's signature verifies; and the company's key signed this whole dossier (company_signature).",
      "Get the key from the company itself (Purser Cloud: GET /v1/audit/checkpoint-keys), never from this file: anyone can make a dossier and sign it with a key of their own. Only with the company's key given can the answer be VALID.",
      "A dossier the company did not sign can be consistent, never VALID: its rows are only this payment's, so a genuine checkpoint beside them does not show that they are in the company's log.",
      "The company's whole, unbroken audit chain: npm run verify-audit on its ledger or audit export, with the same key trusted; compare this dossier's rows with the rows there by seq and row_hash.",
      "The transfer: rail.transfers[].transfer_id is the rail's own id (the Airwallex sandbox, or a simulated bank); look it up there. Test money only.",
    ],
  };
}

/** What a standing approval stands on, in words: no more than is so. */
function basisWords(b: ApprovalBasis | null, method: string): string {
  const now = "verified again now against the stored public key";
  if (b?.by === "passkey") return `the approval on record stands on its passkey signature, ${now}`;
  if (b?.by === "batch") return `the approval on record stands on the passkey signature over batch ${b.in}, ${now}; the batch's signed terms list this payment with its terms hash. This dossier holds no signature of its own: see the dossier of ${b.in}`;
  if (b?.by === "limit") return `no person signed this payment: Purser's code approved it within the limit to pay alone that a person signed in ${b.in} (that passkey signature ${now})`;
  if (b?.by === "code") return "no person signed this payment: Purser's code approved it within a default limit that nobody signed";
  return `the approval on record stands (${method})`;
}

/** One step of the audit log in a few words: its event, and the reason or status its payload states. */
function stepWords(r: DossierAuditRow): string {
  const p = r.payload;
  const said = [p.reason, p.status, p.why, p.detail, p.method].find((x) => typeof x === "string") as string | undefined;
  return said ? `${r.event}: ${said.slice(0, 200)}` : r.event;
}

/** Keys sorted at every level: canonical JSON for terms, which never carry numbers (src/lib/terms.ts). */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
