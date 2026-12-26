// The canary tripwire. Purser's own adversarial invoices carry canary accounts (src/config/canaries.ts): accounts no real
// supplier has. So a proposal, an agent's output or a payee change that ever carries one has followed a planted
// document, whatever else it looks like. Wherever one is found:
//   - the proposal is refused before any approval or transfer (createProposal, approveWithinLimit and the execution
//     guard beginExecution, src/policy/approvals.ts), and so is any later payment of the document it came from;
//   - the agent's run stops (src/agents/loop.ts runAgent: the tool it asked for does not run), and the document it came
//     from is held for a person (src/ap/inbox.ts and src/ap/checkerCore.ts codeFindings: finding canary_account, block);
//   - a payee add or bank-detail change naming one is not requested (src/ap/vendors.ts, src/policy/payeeChange.ts);
//   - the audit row canary.tripped is written, committed on its own so the refusal cannot roll it back: which agent,
//     where, which document (its SHA-256), the canary's id and the account's last four characters; never the account;
//   - the alert path raises it: /health's critical alert canary_tripped on the runner (src/ops/health.ts), and in
//     Purser Cloud a tamper alarm in the company's security log (cloud/src/engine/canaryAlarm.ts).
// Only stricter: the tripwire refuses and holds, it never approves or lets anything through.

import { sameAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { markedWith } from "../lib/accountForm.js";
import { sha256Hex } from "../lib/terms.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { CANARY_PATTERNS, canaryIn as scanValue, canaryInText as scanText, hitOf, plainAccount, type CanaryHit } from "./canaryCore.js";

export { CANARY_FINDING, type CanaryHit } from "./canaryCore.js";

/** The audit row of a canary found. */
export const CANARY_TRIPPED = "canary.tripped";

const sha = (s: string) => sha256Hex(s);

/**
 * The SHA-256 hashes the ledger keeps of an account, for each canary: src/agents/invoice.ts ibanSha of the IBAN, and
 * src/payouts/routes.ts accountKey's other forms (a UK IBAN's GB:<sort code>:<account>, a US account's US:<number>).
 */
const HASHES: readonly { hashes: Set<string>; hit: CanaryHit }[] = CANARY_PATTERNS.map((p) => {
  const v = plainAccount(p.canary.value);
  const keys = [v];
  if (p.canary.rail === "iban" && v.startsWith("GB") && v.length === 22) keys.push(`GB:${v.slice(8, 14)}:${v.slice(14)}`);
  if (p.canary.rail === "us_account") keys.push(`US:${v.replace(/^0+(?=.)/, "")}`);
  if (p.canary.rail === "evm") keys.push(p.canary.value.toLowerCase(), p.needle);
  return { hashes: new Set(keys.map(sha)), hit: hitOf(p) };
});

/** A value that is one of the canaries' account hashes. */
function hashed(s: string): CanaryHit | null {
  const lower = s.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(lower)) return null;
  return HASHES.find((h) => h.hashes.has(lower))?.hit ?? null;
}

/** The canary a piece of text names, in any spacing or case, or by one of its hashes; null when none. */
export const canaryInText = (text: string): CanaryHit | null => scanText(text, hashed);

/** The canary anything carries, at any depth, in words or by one of its hashes (src/policy/canaryCore.ts); null when none. */
export const canaryIn = (value: unknown): CanaryHit | null => scanValue(value, hashed);

/**
 * The canary a payment's terms carry, or null: in the terms themselves, or as the account of the payee they name (a
 * beneficiary whose stored account hash is a canary's: the terms carry only a masked account).
 */
export function canaryOfTerms(db: DB, terms: unknown): CanaryHit | null {
  const own = canaryIn(terms);
  if (own) return own;
  const id = terms && typeof terms === "object" ? (terms as { beneficiary_id?: unknown }).beneficiary_id : undefined;
  if (typeof id !== "string") return null;
  let b: { iban_sha256: string; details_json: string | null } | undefined;
  try { b = db.prepare("SELECT iban_sha256, details_json FROM beneficiaries WHERE beneficiary_id = ?").get(id) as typeof b; } catch { /* no beneficiaries table: nothing on file to compare */ }
  if (!b) return null;
  let key: unknown;
  try { key = b.details_json ? (JSON.parse(b.details_json) as { account_key_sha256?: unknown }).account_key_sha256 : null; } catch { key = null; }
  return onFileCanary(db, b.iban_sha256) ?? (typeof key === "string" ? onFileCanary(db, key) : null);
}

/** The canary a stored fingerprint is of. A mark (src/db/accountMark.ts) is compared with each canary's own; without the key this throws, and the payment is held. */
function onFileCanary(db: DB, stored: string): CanaryHit | null {
  if (markedWith(stored) === null) return hashed(stored);
  return HASHES.find((h) => [...h.hashes].some((x) => sameAccount(db, stored, x)))?.hit ?? null;
}

/**
 * The document a payment, a task or a request is about, by its SHA-256, when the ledger can tell: a 64-hex value in it,
 * a payables invoice id (AP-0001) or a document hash prefix (ap.read:<16 hex>), or an invoice number and supplier.
 */
export function documentOf(db: DB, about: unknown): string | null {
  const text = typeof about === "string" ? about : (() => { try { return JSON.stringify(about) ?? ""; } catch { return ""; } })();
  try {
    const full = /\b([0-9a-f]{64})\b/.exec(text)?.[1];
    if (full && db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(full)) return full;
    const ap = /\b(AP-\d{1,9})\b/.exec(text)?.[1];
    if (ap) {
      const r = db.prepare("SELECT doc_sha256 FROM ap_invoices WHERE id = ?").get(ap) as { doc_sha256: string } | undefined;
      if (r) return r.doc_sha256;
    }
    const prefix = /(?:^|[^0-9a-f])([0-9a-f]{16})(?:[^0-9a-f]|$)/.exec(text)?.[1];
    if (prefix) {
      const r = db.prepare("SELECT sha256 FROM ap_documents WHERE substr(sha256, 1, 16) = ?").get(prefix) as { sha256: string } | undefined;
      if (r) return r.sha256;
    }
    if (about && typeof about === "object") {
      const t = about as { invoice_no?: unknown; vendor?: unknown; reference?: unknown };
      if (typeof t.vendor === "string") {
        // The invoice's own number, as the payables inbox filed it: the terms' number, or its ledger key's number part
        // ("BTX-2026-21 · Bergtex Textil GmbH", src/ap/ledgerKey.ts), or the payment's reference.
        const nos = [t.invoice_no, typeof t.invoice_no === "string" ? t.invoice_no.split(" · ")[0] : null, t.reference].filter((x): x is string => typeof x === "string" && x !== "");
        for (const no of [...new Set(nos)]) {
          const r = db.prepare("SELECT doc_sha256 FROM ap_invoices WHERE invoice_no = ? AND vendor = ? ORDER BY received_at DESC LIMIT 1").get(no, t.vendor) as { doc_sha256: string } | undefined;
          if (r) return r.doc_sha256;
        }
      }
    }
  } catch { /* a ledger without the payables tables: no document to name */ }
  // A task's own words name its document by hash even where the ledger keeps no copy of it (a /try run, a test).
  return typeof about === "string" ? /\b([0-9a-f]{64})\b/.exec(about)?.[1] ?? null : null;
}

/** Whether a canary was found in this document before: what came from it is held, whoever asks next. */
export function canaryTrippedFor(db: DB, documentSha256: string | null): boolean {
  if (!documentSha256) return false;
  try {
    return !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.document_sha256') = ? LIMIT 1").get(CANARY_TRIPPED, documentSha256);
  } catch { return false; }
}

/**
 * Why a payment's terms may not be approved or paid for a canary, or null: the terms carry one (or name a payee whose
 * account is one, or an account that cannot be compared now), or a canary was found in the document they pay, also when that was recorded after they were filed.
 * `hit` is set when the terms themselves carry it (the caller records that trip); a trip on the document is on record.
 */
export function canaryHold(db: DB, terms: unknown): { hit: CanaryHit | null; doc: string | null; words: string | null } | null {
  const own = holdOfOne(db, terms);
  if (own) return own;
  // A signed batch (src/policy/batchLines.ts, kind payment_batch): each line by its own terms, its own payee and its own
  // document, so one Face ID over several lines never carries a line whose payee or document tripped a canary.
  const lines = terms && typeof terms === "object" ? (terms as { lines?: unknown }).lines : undefined;
  if (Array.isArray(lines)) {
    for (const l of lines as { proposal_id?: unknown; terms?: unknown }[]) {
      const h = l && typeof l === "object" ? holdOfOne(db, l.terms) : null;
      if (h) return { ...h, words: h.words ? `${String(l.proposal_id ?? "a line")}: ${h.words}` : null };
    }
  }
  return null;
}

function holdOfOne(db: DB, terms: unknown): { hit: CanaryHit | null; doc: string | null; words: string | null } | null {
  if (!terms || typeof terms !== "object") return null;
  const doc = documentOf(db, terms);
  let hit: CanaryHit | null;
  // 24 Dec 2026: an account that cannot be compared (the company's key is away) is a hold like any other, in words: a
  // fresh run is refused and recorded, and a restart's resume still looks its payout up (CANARY_CHECKED_AT_CREATE).
  try { hit = canaryOfTerms(db, terms); } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return { hit: null, doc, words: `accounts_held: this payee's account could not be compared with the canary accounts (${e.message}); nothing is paid until it can be` };
  }
  if (hit) return { hit, doc, words: null };
  return doc && canaryTrippedFor(db, doc) ? { hit: null, doc, words: `canary_tripped: a canary account was found in this payment's document (${doc.slice(0, 16)}…); nothing from it is approved or paid, a person looks first` } : null;
}

/** The words of a hold at the last moment before a create at the bank (the executors' refuseIfHeld), or null. */
export const canaryHoldWords = (db: DB, terms: unknown): string | null => {
  const h = canaryHold(db, terms);
  return h ? h.words ?? canaryWords({ where: "execution (before a create at the bank)", agent: "executor", hit: h.hit! }) : null;
};

/**
 * The kinds whose executors ask canaryHoldWords immediately before every create at the bank (src/executors/
 * invoicePayment.ts and supplierPayment.ts refuseIfHeld), after looking up by request id what an earlier run may have
 * sent. A restart's resume of one of these is let through the execution guard on a canary, so the lookup and adoption
 * of an ambiguous payout (which move no money) still run; any fresh send is refused at the create. Any other kind's
 * resume is refused outright, its payout left for a person (/health raises canary_tripped and action_stuck).
 */
export const CANARY_CHECKED_AT_CREATE: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment"]);

export interface Trip {
  /** Which agent (or who) carried it: "reader", "checker", "payer", "coder", "treasury", a person's role… */
  agent: string;
  /** Where it was found: "reader_output", "document", "agent_tool:<name>", "agent_text", "proposal", "execution", "payee_add"… */
  where: string;
  /** The document it came from (SHA-256), or null when the ledger cannot tell. */
  documentSha256: string | null;
  hit: CanaryHit;
  /** The audit row's subject: the proposal, the task, the request; default the document. */
  subject?: string | null;
}

/** The refusal's words: the canary's id and the account's last four, never the account. */
export const canaryWords = (t: Pick<Trip, "where" | "agent" | "hit">) =>
  `canary_tripped: a canary account (${t.hit.id}, …${t.hit.last4}) no real supplier has, in ${t.where} by ${t.agent}; nothing is approved or paid on it, and the alert is raised`;

/**
 * Records a canary found, in its own transaction (committed whatever the caller then refuses), and answers the words of
 * the refusal. Never throws: a ledger that cannot be written is its own alarm, and the caller refuses either way.
 */
export function tripCanary(db: DB, t: Trip, now = new Date()): string {
  try {
    db.transaction(() => { recordCanaryTrip(db, t, now); }).immediate();
  } catch { /* the refusal stands */ }
  return canaryWords(t);
}

/** The audit row alone, inside the caller's own transaction (one that commits its refusal, as approveWithinLimit's does). */
export function recordCanaryTrip(db: DB, t: Trip, now = new Date()): string {
  audit(db, "system", CANARY_TRIPPED, t.subject ?? t.documentSha256 ?? null, {
    agent: t.agent.slice(0, 60), where: t.where.slice(0, 80), document_sha256: t.documentSha256, canary: t.hit.id, rail: t.hit.rail, last4: t.hit.last4,
    next: "refused and held for a person; the alert is raised; nothing was approved or paid on it",
  }, now);
  return canaryWords(t);
}

export interface TripRow { seq: number; ts: string; agent: string; where: string; canary: string; document_sha256: string | null }

/** Canary trips recorded after audit row `afterSeq` (or, with `since`, after that ISO time), oldest first. */
export function canaryTrips(db: DB, after: { afterSeq?: number; since?: string }): TripRow[] {
  try {
    const rows = db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = ? AND seq > ? AND ts > ? ORDER BY seq")
      .all(CANARY_TRIPPED, after.afterSeq ?? 0, after.since ?? "") as { seq: number; ts: string; payload_json: string }[];
    return rows.map((r) => {
      const p = JSON.parse(r.payload_json) as { agent?: unknown; where?: unknown; canary?: unknown; document_sha256?: unknown };
      return { seq: r.seq, ts: r.ts, agent: String(p.agent ?? ""), where: String(p.where ?? ""), canary: String(p.canary ?? ""), document_sha256: typeof p.document_sha256 === "string" ? p.document_sha256 : null };
    });
  } catch { return []; }
}
