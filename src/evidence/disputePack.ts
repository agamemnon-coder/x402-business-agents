// The dispute evidence pack (docs/evidence-for-disputes.md): for one agent payment or one agent card purchase, a JSON
// bundle `purser.dispute-evidence/v1` a merchant, an acquirer or an issuer can check offline (npm run verify-evidence),
// signed by the company's audit checkpoint key, Ed25519 and ML-DSA beside it (src/audit/pq.ts: hybrid, the key's own
// derived ML-DSA half; no new secret). Read from the ledger and nothing else. It holds:
//   - the mandate: the CFO's passkey signature over the exact terms (the terms, their SHA-256 and each WebAuthn
//     assertion, whose challenge is SHA-256("purser/approve/v1" || terms_sha256)); or the limit the CFO's policy let
//     the agent pay alone within (the within-limit row); or, for a card purchase, the card's policy limits in force;
//   - what the agent did: the payee or merchant, the amount as a decimal string, the currency, when, the rail and its
//     request id and the rail's own id;
//   - the checks code ran on it, each audit row's event and verdict with its row hash;
//   - the intent commitment of each agent run behind it (src/evidence/intent.ts): the commitment only, never the prompt
//     or its salt; revealIntent adds those, for the company's owner alone;
//   - the audit-chain position: the last row of this payment, the chain's head and the latest signed checkpoint.
// No pack is made of an approval on record that does not stand (a passkey written into the ledger's file, a signature or a
// limit's record that is not there), nor of a ledger that does not match its latest signed checkpoint: the company's key
// would sign what someone else wrote (24 Dec 2026).
// What it never holds: a model's input or words, a secret, an account number beyond the last four that the ledger
// keeps. Test money only.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { sign as edSign } from "node:crypto";
import { checkpointHealth, checkpointSigner, type CheckpointSigner } from "../audit/checkpointer.js";
import { HYBRID_SCHEMES, levelOf, PQ_CONTEXT, pqSign, pqSignerFor, type HybridScheme } from "../audit/pq.js";
import { openText } from "../audit/seal.js";
import type { DB } from "../db/open.js";
import { atOneMoment, checkpointOf, readDossier, type DossierReceipt } from "../dossier/dossier.js";
import { fromCents } from "../lib/money.js";
import { minimiseForModel } from "../lib/modelMinimise.js";
import { redactSecrets } from "../lib/redact.js";
import { WITHIN_LIMIT } from "../lib/aloneRule.js";
import { keyLogRefusal } from "../keylog/log.js";
import { passkeyById } from "../passkey/ledger.js";
import { sealRefusal } from "../passkey/seal.js";
import { policyApprovalCheck, sourceWords } from "../policy/signedApproval.js";
import { policyAt } from "../policy/versions.js";
import { INTENT_TAG, intentCommitment, isHex32 } from "./intent.js";

export const DISPUTE_EVIDENCE_FORMAT = "purser.dispute-evidence/v1";
export const DISPUTE_EVIDENCE_NOTE = "A payment's dispute evidence pack, read from Purser's ledger and signed by the company's audit key: test money only (the Airwallex sandbox or a simulated bank); nothing in it moved real money. Check it offline: npm run verify-evidence -- <file> --trust <public key>.";

export interface RowRef { seq: number; row_hash: string }
export interface PolicyRef { version: number; sha256: string }

export interface EvidencePayment {
  kind: "agent_payment" | "agent_card_purchase";
  /** The proposal (P-…) or the card transaction this pack is about. */
  proposal_id: string | null;
  transaction_id: string | null;
  /** The agent that proposed or bought: its name in the ledger (an outside agent's id), or who filed it. */
  agent: string | null;
  payee: string;
  /** The payee's account or the card, by its last four only (what the ledger keeps). */
  account_last4: string | null;
  /** A two-decimal string, never a number. */
  amount: string;
  currency: string;
  /** When the money moved (the rail's last update, or the card authorisation's time). */
  at: string;
  rail: string;
  request_id: string | null;
  /** The rail's own id: the transfer's at Airwallex, or the card transaction's. */
  rail_id: string | null;
  status: string;
}

export type EvidenceMandate =
  | { kind: "passkey_signed_terms"; terms: Record<string, unknown>; terms_sha256: string; challenge: string; approved_at: string; policy: PolicyRef | null; assertions: DossierReceipt[] }
  | { kind: "policy_limit"; terms: Record<string, unknown>; terms_sha256: string; limit: { amount: string; currency: string }; source: string | null; policy: PolicyRef | null; approved_at: string; row: RowRef }
  | { kind: "card_policy"; agent: string; card_last4: string; per_tx: string; monthly: string; currency: string; policy: PolicyRef | null }
  | { kind: "none"; reason: string };

export interface EvidenceCheck { seq: number; ts: string; actor: string; event: string; verdict: string; row_hash: string }
export interface EvidenceIntent { scheme: typeof INTENT_TAG; run_id: string; agent: string; commitment: string; row: RowRef }

export interface EvidenceBody {
  format: typeof DISPUTE_EVIDENCE_FORMAT;
  note: string;
  made_at: string;
  payment: EvidencePayment;
  mandate: EvidenceMandate;
  checks: EvidenceCheck[];
  intent: EvidenceIntent[];
  audit: { position: RowRef; head: RowRef; checkpoint: { n: number; entries: number; head: string; key_id: string } | null };
  /** Who signs: the company's audit checkpoint key, and its ML-DSA half (inside what both keys sign). */
  signer: { public_key: string; key_id: string; sig_scheme: HybridScheme; pq_public_key: string };
}

/** The salt and the prompt as sent behind one commitment: added by revealIntent only, outside what is signed. */
export interface IntentReveal { run_id: string; commitment: string; salt: string; prompt: string }

export interface DisputePack {
  format: typeof DISPUTE_EVIDENCE_FORMAT;
  body: EvidenceBody;
  /** Ed25519 over the body's canonical JSON (RFC 8785), base64url. */
  signature: string;
  /** ML-DSA over the same bytes under the context purser.dispute-evidence/v1, base64url. */
  pq_signature: string;
  reveal?: IntentReveal[];
}

/** A pack, or why none was made (no key to sign it, nothing to reveal): what Purser Cloud's engine answers. */
export type EvidenceAnswer = { evidence: DisputePack } | { refused: string };

/** Refused for a reason a person reads: no key to sign with, an approval that does not stand, nothing to reveal, a reveal that does not open. */
export class EvidenceRefusal extends Error {}

const parse = <T>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; } };
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const lastFour = (v: string | null): string | null => (v ? v.replace(/\s+/g, "").slice(-4) || null : null);

/**
 * A check's verdict as a code: the decision its payload states (outcome, decision, status…), only when it is a code (one
 * token of letters, digits and _.:-, at most 64 characters) that redaction leaves as it is. Free text (a reason, a
 * why, a model's words) is never copied: such a row's verdict is "recorded", and its row hash points to it.
 */
const VERDICT_FIELDS = ["outcome", "decision", "verdict", "action", "status", "result", "method", "next"] as const;
const CODE = /^[A-Za-z0-9_.:-]{1,64}$/;
const isCode = (v: unknown): v is string => typeof v === "string" && CODE.test(v) && redactSecrets(v) === v && minimiseForModel(v) === v;
function verdictOf(event: string, payload: Record<string, unknown>): string {
  const fields = event === "agent.run" ? (["status"] as const) : VERDICT_FIELDS;
  for (const k of fields) {
    const v = payload[k];
    if (isCode(v)) return v;
    if (typeof v === "boolean") return `${k}:${v}`;
  }
  return "recorded";
}

interface AuditRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload: Record<string, unknown>; row_hash: string }

/** The agent runs behind these rows: each run id a row names (its own, or its origin's, or who set the rule it follows). */
function runIdsOf(rows: AuditRow[]): string[] {
  const ids = new Set<string>();
  const origin = (o: unknown, depth = 0): void => {
    const x = obj(o);
    if (!x || depth > 3) return;
    if (typeof x.run_id === "string") ids.add(x.run_id);
    origin(x.set_by, depth + 1);
  };
  for (const r of rows) {
    if (typeof r.payload.run_id === "string") ids.add(r.payload.run_id);
    origin(r.payload.origin);
  }
  return [...ids];
}

/** The committed intent of each run: from its agent.run row on the chain (runs from before 10 Dec carry none). */
function intentsOf(db: DB, runIds: string[]): EvidenceIntent[] {
  const out: EvidenceIntent[] = [];
  for (const id of runIds) {
    const r = db.prepare("SELECT seq, actor, payload_json, row_hash FROM audit_log WHERE event = 'agent.run' AND json_extract(payload_json, '$.run_id') = ? ORDER BY seq LIMIT 1").get(id) as { seq: number; actor: string; payload_json: string; row_hash: string } | undefined;
    const intent = obj(parse<Record<string, unknown>>(r?.payload_json, {}).intent);
    if (!r || !intent || intent.scheme !== INTENT_TAG || !isHex32(intent.commitment)) continue;
    out.push({ scheme: INTENT_TAG, run_id: id, agent: r.actor, commitment: intent.commitment, row: { seq: r.seq, row_hash: r.row_hash } });
  }
  return out.sort((a, b) => a.row.seq - b.row.seq);
}

function auditOf(db: DB, rows: AuditRow[]): EvidenceBody["audit"] {
  const last = rows.reduce<AuditRow | null>((m, r) => (!m || r.seq > m.seq ? r : m), null);
  const head = db.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as RowRef | undefined;
  const cp = checkpointOf(db, last?.seq ?? 0);
  return {
    position: last ? { seq: last.seq, row_hash: last.row_hash } : { seq: 0, row_hash: "0".repeat(64) },
    head: head ?? { seq: 0, row_hash: "0".repeat(64) },
    checkpoint: cp ? { n: cp.n, entries: cp.entries, head: cp.head, key_id: cp.key_id } : null,
  };
}

const checksOf = (rows: AuditRow[]): EvidenceCheck[] => rows.map((r) => ({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, verdict: verdictOf(r.event, r.payload), row_hash: r.row_hash }));
const policyRef = (db: DB, version: unknown): PolicyRef | null => {
  if (typeof version !== "number") return null;
  const p = policyAt(db, version);
  return p ? { version: p.version, sha256: p.sha256 } : null;
};

/**
 * The paths of the terms' fields that hash an account (creditor.iban_sha256 of a bank file payment, for one). Such a hash
 * is unsalted (src/agents/invoice.ts ibanSha): beside the last four and the BIC it leaves about a million candidates,
 * so the full IBAN can be found by trying them. The signed terms must be carried whole for their hash to be checked, so
 * a pack of such terms is refused until they carry a keyed commitment instead.
 */
const ACCOUNT_HASH = /(iban|account|acct)[a-z0-9_]*_sha256$|_sha256_(iban|account)$/i;
function accountHashPaths(v: unknown, path = "terms", depth = 0): string[] {
  if (depth > 8 || !v || typeof v !== "object") return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => accountHashPaths(x, `${path}[${i}]`, depth + 1));
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => [...(ACCOUNT_HASH.test(k) ? [`${path}.${k}`] : []), ...accountHashPaths(x, `${path}.${k}`, depth + 1)]);
}

/** Whether an assertion's passkey counts here, as the execution guard asks it: sealed at its enrolment, and as the key log holds it. */
function keyCounts(db: DB, a: DossierReceipt): boolean {
  const pk = passkeyById(db, a.credential_id);
  return !!pk && (sealRefusal(db, pk) ?? keyLogRefusal(db, pk, { live: false, at: a.verified_by_server_at })) === null;
}

/** An agent's payment (a proposal, its invoice, or its transfer), from its dossier (src/dossier/dossier.ts). */
function paymentBody(db: DB, id: string, now: Date): Omit<EvidenceBody, "signer"> | null {
  const d = readDossier(db, id, now); // the pack signs its own text (signEvidence)
  if (!d) return null;
  const terms = d.terms.terms;
  const hashed = accountHashPaths(terms);
  if (hashed.length) throw new EvidenceRefusal(`the signed terms of ${d.payment.proposal_id} hold an unsalted hash of the payee's account (${hashed.join(", ")}), from which the full account can be recovered; no dispute evidence pack carries it, and none is made for these terms`);
  const rows: AuditRow[] = d.audit.rows;
  const t = [...d.rail.transfers].reverse().find((x) => x.status !== "CANCELLED") ?? d.rail.transfers.at(-1) ?? null;
  const approved = d.approvals.find((a) => a.decision === "APPROVED");
  // The execution guard's own check of what stands behind the approval (d.signature): without it, no paper in the company's name.
  if ((approved?.method === "passkey" || approved?.method === "policy") && !d.signature.verifies) throw new EvidenceRefusal(`the approval on record for ${d.payment.proposal_id} does not stand: ${d.signature.detail}; no dispute evidence pack is made of it`);
  let mandate: EvidenceMandate;
  if (approved?.method === "passkey") {
    const assertions = d.approvals.flatMap((a) => a.passkeys).filter((k) => k.outcome === "APPROVED" && k.receipt).map((k) => k.receipt!).filter((a) => keyCounts(db, a));
    mandate = assertions.length
      ? { kind: "passkey_signed_terms", terms, terms_sha256: d.terms.sha256, challenge: d.terms.challenge, approved_at: approved.at, policy: policyRef(db, approved.policy_version), assertions }
      : { kind: "none", reason: "approved by passkey, but no signed assertion over these terms is kept that a verifier can check" };
  } else if (approved?.method === "policy") {
    const row = [...rows].reverse().find((r) => r.event === WITHIN_LIMIT && r.payload.terms_sha256 === d.terms.sha256);
    // The limit and where it comes from as the ledger's own record of it says, never as this payment's row words it: a row
    // is text, and could call a limit signed that nobody signed.
    const stood = policyApprovalCheck(db, d.payment.proposal_id, { signature: false });
    mandate = row && stood.ok
      ? { kind: "policy_limit", terms, terms_sha256: d.terms.sha256, limit: { currency: stood.limit.currency, amount: stood.limit.amount }, source: sourceWords(stood.limit.source), policy: policyRef(db, row.payload.policy_version), approved_at: approved.at, row: { seq: row.seq, row_hash: row.row_hash } }
      : { kind: "none", reason: "approved within the CFO's limit, but the limit's row is not among this payment's rows" };
  } else {
    mandate = { kind: "none", reason: approved ? `approved by ${approved.method} (a typed hash prefix): neither the CFO's passkey nor a policy limit` : `not approved (${d.payment.status}): no mandate covers it yet` };
  }
  return {
    format: DISPUTE_EVIDENCE_FORMAT, note: DISPUTE_EVIDENCE_NOTE, made_at: now.toISOString(),
    payment: {
      kind: "agent_payment", proposal_id: d.payment.proposal_id, transaction_id: null, agent: d.payment.created_by, payee: d.payment.payee,
      account_last4: str(terms.iban_last4) ?? lastFour(str(terms.account)), amount: d.payment.amount, currency: d.payment.currency,
      at: t?.updated_at ?? approved?.at ?? d.payment.created_at, rail: t?.method ?? str(terms.method) ?? d.payment.kind,
      request_id: t?.request_id ?? str(terms.transfer_request_id), rail_id: t?.transfer_id ?? null, status: t?.status ?? d.payment.status,
    },
    mandate, checks: checksOf(rows), intent: intentsOf(db, runIdsOf(rows)), audit: auditOf(db, rows),
  };
}

/** An agent's card purchase, by its card transaction id. */
function cardBody(db: DB, id: string, now: Date): Omit<EvidenceBody, "signer"> | null {
  const t = db.prepare("SELECT transaction_id, card_id, agent, merchant, amount_cents, currency, status, approved, occurred_at, policy_version FROM card_transactions WHERE transaction_id = ?").get(id) as
    { transaction_id: string; card_id: string; agent: string; merchant: string; amount_cents: number; currency: string; status: string; approved: number; occurred_at: string; policy_version: number | null } | undefined;
  if (!t) return null;
  const card = db.prepare("SELECT last4, currency, per_tx_cents, monthly_cents FROM cards WHERE card_id = ?").get(t.card_id) as { last4: string; currency: string; per_tx_cents: number; monthly_cents: number } | undefined;
  const amount = fromCents(t.amount_cents);
  const load = (where: string, ...args: (string | number)[]) => (db.prepare(`SELECT seq, ts, actor, event, subject, payload_json, row_hash FROM audit_log WHERE ${where} ORDER BY seq`).all(...args) as
    { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; row_hash: string }[]).map((r): AuditRow => ({ ...r, payload: parse<Record<string, unknown>>(r.payload_json, {}) }));
  const own = load("subject = ?", t.transaction_id);
  // The purchase the agent started: the latest one before the charge, for this card's agent, merchant and amount.
  const first = own[0]?.seq ?? Number.MAX_SAFE_INTEGER;
  const started = load("event = 'card.purchase_started' AND seq < ? AND json_extract(payload_json, '$.agent') = ? AND json_extract(payload_json, '$.merchant') = ? AND json_extract(payload_json, '$.amount') = ?", first, t.agent, t.merchant, amount).at(-1);
  const rows = [...(started ? [started] : []), ...own];
  const policy = typeof t.policy_version === "number" ? policyAt(db, t.policy_version) : null;
  const limit = (k: "per_tx" | "monthly", cents: number | undefined) => policy?.values[`card.${t.agent}.${k}`] ?? (cents === undefined ? "" : fromCents(cents));
  const mandate: EvidenceMandate = card
    ? { kind: "card_policy", agent: t.agent, card_last4: card.last4, per_tx: limit("per_tx", card.per_tx_cents), monthly: limit("monthly", card.monthly_cents), currency: card.currency, policy: policy ? { version: policy.version, sha256: policy.sha256 } : null }
    : { kind: "none", reason: "the card this charge was made on is not in the ledger" };
  return {
    format: DISPUTE_EVIDENCE_FORMAT, note: DISPUTE_EVIDENCE_NOTE, made_at: now.toISOString(),
    payment: {
      kind: "agent_card_purchase", proposal_id: null, transaction_id: t.transaction_id, agent: t.agent, payee: t.merchant, account_last4: card?.last4 ?? null,
      amount, currency: t.currency, at: t.occurred_at, rail: "airwallex_card", request_id: null, rail_id: t.transaction_id, status: t.approved ? t.status : `declined (${t.status})`,
    },
    mandate, checks: checksOf(rows), intent: intentsOf(db, runIdsOf(rows)), audit: auditOf(db, rows),
  };
}

/**
 * What Ed25519 signs: the context "purser.dispute-evidence/v1", a 0x00 byte, then the body's canonical JSON (PAP-1
 * 15.2's prefix ‖ 0x00), so a pack's signature never verifies as another record the same key signs over raw JSON (an
 * agents-night record, src/nightly/agentsNight.ts seal) and none of theirs as a pack's. ML-DSA signs the canonical JSON
 * under the same string as its FIPS 204 context.
 */
export function evidenceEd25519Message(bodyJcs: string): Buffer {
  return Buffer.concat([Buffer.from(PQ_CONTEXT.disputeEvidence, "utf8"), Buffer.from([0]), Buffer.from(bodyJcs, "utf8")]);
}

/** The body signed: Ed25519 over its tagged canonical JSON, and ML-DSA (the key's own derived half) under its context. */
function signEvidence(body: Omit<EvidenceBody, "signer">, s: CheckpointSigner): DisputePack {
  const pq = s.pq ?? pqSignerFor(s.key, 65);
  const full: EvidenceBody = { ...body, signer: { public_key: s.publicKey, key_id: s.keyId, sig_scheme: HYBRID_SCHEMES[levelOf(pq)], pq_public_key: pq.publicKey } };
  const bytes = jcs(full as unknown as Json);
  return { format: DISPUTE_EVIDENCE_FORMAT, body: full, signature: edSign(null, evidenceEd25519Message(bytes), s.key).toString("base64url"), pq_signature: pqSign("disputeEvidence", bytes, pq) };
}

/**
 * The pack of the payment `id` names (a proposal, its invoice or its transfer; or a card transaction), signed with the
 * company's audit checkpoint key; null when the ledger holds no such payment. Changes nothing (but this process's own
 * checkpoint, when one is due). Throws EvidenceRefusal when no checkpoint key is configured (a pack is never unsigned),
 * when the approval on record does not stand, and when the ledger does not match its latest signed checkpoint. What is
 * checked is what is signed: both are read at one moment of the ledger.
 */
export function buildDisputePack(db: DB, id: string, now = new Date()): DisputePack | null {
  const isCard = db.prepare("SELECT 1 FROM card_transactions WHERE transaction_id = ?").get(id) !== undefined;
  checkpointHealth(db); // first: outside a transaction it also writes this process's own checkpoint when one is due
  const { body, health } = atOneMoment(db, () => ({ body: isCard ? cardBody(db, id, now) : paymentBody(db, id, now), health: checkpointHealth(db) }));
  if (!body) return null;
  const signer = checkpointSigner(db);
  if (!signer) throw new EvidenceRefusal("no audit checkpoint key is configured: a dispute evidence pack is signed with it, and none is made unsigned");
  if (health.state === "mismatch") throw new EvidenceRefusal("the ledger does not match its latest signed audit checkpoint, so nothing it says is signed; a person must check it first (npm run verify-audit)");
  if (health.state !== "ok") throw new EvidenceRefusal("the company's audit checkpoint key cannot be used now, so no dispute evidence pack is signed");
  return signEvidence(body, signer);
}

/**
 * The pack with each committed intent opened: the salt and the prompt as sent, read from where the run sealed them
 * beside the chain, each checked against its commitment first. For the company's owner alone (the Cloud route asks a
 * fresh passkey assertion of a signed-in owner). Throws EvidenceRefusal when there is nothing to reveal, or when a
 * prompt or a salt was erased (crypto-shredding) or does not open its commitment.
 */
export function revealIntent(db: DB, pack: DisputePack): DisputePack {
  if (!pack.body.intent.length) throw new EvidenceRefusal("no intent to reveal: no agent run behind this payment committed one");
  const reveal = pack.body.intent.map((i): IntentReveal => {
    const r = db.prepare("SELECT payload_json, row_hash FROM audit_log WHERE event = 'agent.run' AND seq = ?").get(i.row.seq) as { payload_json: string; row_hash: string } | undefined;
    if (!r || r.row_hash !== i.row.row_hash) throw new EvidenceRefusal(`the run ${i.run_id} is not at row ${i.row.seq} of this ledger`);
    const p = parse<Record<string, unknown>>(r.payload_json, {});
    const opened = (field: string) => {
      const ref = str(obj(p[field])?.erasable);
      const o = ref ? openText(db, ref) : null;
      if (!o || o.status !== "intact") throw new EvidenceRefusal(`the run ${i.run_id}'s ${field === "intent_salt" ? "salt" : "prompt"} cannot be opened (${o?.status ?? "not kept"}): erased, or never sealed`);
      return o.text;
    };
    const salt = opened("intent_salt"), prompt = opened("replay_prompt");
    if (!isHex32(salt) || intentCommitment(salt, prompt) !== i.commitment) throw new EvidenceRefusal(`the run ${i.run_id}'s kept prompt and salt do not open its commitment`);
    return { run_id: i.run_id, commitment: i.commitment, salt, prompt };
  });
  return { ...pack, reveal };
}
