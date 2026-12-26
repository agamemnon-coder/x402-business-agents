// The approval log (X-PLAN-041, docs/security/approval-log.md): every decision on a payment, by a person's passkey or by
// code within the CFO's limit, as one blinded leaf in an append-only Merkle log with signed heads. The heads and leaves
// leave Purser (cloud/src/approvallog/setup.ts); what they stand for stays with the company.
//
//   the entry   which row of the audit log the decision is (its number and hash), what was decided over which terms hash,
//               and whose signature it carries (the credential id and the SHA-256 of the stored assertion).
//   the leaf    HMAC-SHA256 of the entry under a random key of its own, 32 bytes that say nothing about the company, the
//               payee or the amount; the key opens this leaf and no other. The tree is the key log's (src/keylog/merkle.ts).
//   the head    {log, size, root, ts} signed with Ed25519 and ML-DSA-65 under this log's own keys and context.
//   catching up it reads the audit log after the fact (catchUpApprovalLog, after an engine action). No approval, no
//               payment and no refusal asks this log anything or waits for it: a log that is broken, behind or off
//               changes nothing about what is paid. What was not logged yet is logged the next time.
//   the check   the head verifies, the leaves hash to its root, it extends the head last seen outside the ledger, and
//               the entries are exactly the audit log's decisions up to the last one logged. A leaf dropped, changed,
//               slipped in or a rewritten log is an alarm, never a refusal.
//
// Off unless the host switches it on for the ledger (useApprovalLog). Every row and query carries the tenant id.

import { createHmac } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { secureRandomHex } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { paymentOfTerms } from "../dossier/dossier.js";
import { canonicalJson, type LoggedAssertion } from "../keylog/entry.js";
import { treeHeads, type HeadOf, type KeyLogPublicKeys, type KeyLogSigner } from "../keylog/head.js";
import { assertionOf } from "../keylog/hooks.js";
import { consistencyProof, EMPTY_ROOT, inclusionProof, leafHashOf, rootOf, verifyConsistency } from "../keylog/merkle.js";
import { WITHIN_LIMIT } from "../lib/aloneRule.js";
import { canonicalTerms, rejectionSha256, sha256Hex, type Terms } from "../lib/terms.js";
import { approvalHashOf } from "../metal/ownersExecute.js";
import { approvalRule, assertionSha256, verifyStoredSignature, type PinnedKey } from "../passkey/storedSignature.js";
import { accountOf } from "../policy/samePeople.js";

export const APPROVAL_HEAD_SCHEMA = "purser.approval-log.head/v1";
export const APPROVAL_ENTRY_SCHEMA = "purser.approval-log.entry/v1";
/** The HKDF salt of this log's keys and blinded id (src/keylog/head.ts keyLogSigner): its own, from the same secret. */
export const APPROVAL_LOG_SALT = "purser.approval-log/v1";
export const approvalHeads = treeHeads(APPROVAL_HEAD_SCHEMA, "approvalLogHead");
export type ApprovalHead = HeadOf<typeof APPROVAL_HEAD_SCHEMA>;

/** The audit rows that are a decision on a payment, and what each is called here. */
export const DECISIONS = {
  "proposal.approved": "approved", "proposal.rejected": "refused", "proposal.cosigned": "first_of_two_people", "proposal.factor_signed": "first_of_two_keys",
  "approval.too_late": "too_late", [WITHIN_LIMIT]: "within_limit",
} as const;
export type LoggedDecision = (typeof DECISIONS)[keyof typeof DECISIONS];
const EVENTS = Object.keys(DECISIONS);
const IN_EVENTS = EVENTS.map(() => "?").join(", ");

const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
export const ApprovalEntry = z.object({
  v: z.literal(APPROVAL_ENTRY_SCHEMA),
  log: z.string().regex(/^[0-9a-f]{32}$/),
  i: z.number().int().min(0).max(1_000_000),
  /** The audit row: its number and its hash, which covers everything the row says. */
  row: z.number().int().positive(), row_hash: HEX64,
  at: z.string().max(40),
  decision: z.enum(Object.values(DECISIONS) as [LoggedDecision, ...LoggedDecision[]]),
  method: z.string().max(40),
  terms_sha256: HEX64.nullable(),
  /** The signed list this payment was a line of: the passkey signed that hash. */
  batch_sha256: HEX64.nullable(),
  credential_id: z.string().max(1400).nullable(), assertion_sha256: HEX64.nullable(),
}).strict();
export type ApprovalEntry = z.infer<typeof ApprovalEntry>;

/** What leaves Purser of an entry: HMAC-SHA256(its key, its canonical JSON), hex. */
export const blindedLeaf = (e: ApprovalEntry, keyHex: string): string => createHmac("sha256", Buffer.from(keyHex, "hex")).update(canonicalJson(e), "utf8").digest("hex");
/** The tree's leaf hash of a blinded leaf (RFC 9162). */
export const approvalLeafHash = (blinded: string): string => leafHashOf(Buffer.from(blinded, "hex"));

const ENTRIES_TABLE = "CREATE TABLE IF NOT EXISTS approval_log_entries (tenant_id TEXT NOT NULL, i INTEGER NOT NULL, entry_json TEXT NOT NULL, leaf_key TEXT NOT NULL, PRIMARY KEY (tenant_id, i))";
/** Only the latest head is kept here: each is about 5 KB, and those before it are in the hands of whoever checks. */
const HEADS_TABLE = "CREATE TABLE IF NOT EXISTS approval_log_heads (tenant_id TEXT NOT NULL, size INTEGER NOT NULL, head_json TEXT NOT NULL, PRIMARY KEY (tenant_id, size))";

export type ApprovalLogAlarmKind = "fork" | "rollback" | "bad_head" | "tampered" | "left_out" | "unsigned";
export interface ApprovalLogAlarm { kind: ApprovalLogAlarmKind; detail: string }

export interface ApprovalLogConfig {
  tenantId: string; logId: string;
  /** The keys a head must be signed with (never read from the ledger). */
  pinned: KeyLogPublicKeys;
  signer: KeyLogSigner;
  /** The head last seen outside the ledger; null: none yet. */
  lastSeen: { size: number; root: string } | null;
  onAlarm?: (a: ApprovalLogAlarm) => void;
}
interface Live extends ApprovalLogConfig { verified: string | null; alarmed: Set<string>; /** The audit log has been read up to here. */ read: number; /** Taking in the decisions made before the log was on. */ history: boolean }
const logs = new WeakMap<DB, Live>();

export function useApprovalLog(db: DB, cfg: ApprovalLogConfig): void {
  db.exec(ENTRIES_TABLE);
  db.exec(HEADS_TABLE);
  const history = !db.prepare("SELECT 1 FROM approval_log_entries WHERE tenant_id = ? LIMIT 1").get(cfg.tenantId);
  logs.set(db, { ...cfg, verified: null, alarmed: new Set(), read: 0, history });
}

function alarm(l: Live, a: ApprovalLogAlarm): void {
  const key = `${a.kind}:${a.detail}`;
  if (l.alarmed.has(key)) return;
  l.alarmed.add(key);
  try { l.onAlarm?.(a); } catch { /* telling never fails the check */ }
}

interface AuditRow { seq: number; ts: string; event: string; payload_json: string; row_hash: string }
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const hex = (v: unknown): string | null => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v : null);

/** A row's payload; an empty one where it is no object (the audit chain's own check says what is wrong with it). */
function payloadOf(json: string): Record<string, unknown> {
  try { const p = JSON.parse(json) as unknown; return p && typeof p === "object" ? p as Record<string, unknown> : {}; } catch { return {}; }
}

/**
 * The entry a decision's audit row gives. The same row always gives the same entry. A row whose payload is not one this
 * code writes (a method too long, no object at all) is logged with what can be read of it, so it never holds up the
 * decisions after it; its signature then does not count.
 */
function entryOf(r: AuditRow, i: number, log: string): ApprovalEntry {
  const p = payloadOf(r.payload_json) as { terms_sha256?: unknown; method?: unknown; batch?: { terms_sha256?: unknown }; passkey?: { credential_id?: unknown; assertion_sha256?: unknown } };
  return ApprovalEntry.parse({
    v: APPROVAL_ENTRY_SCHEMA, log, i, row: r.seq, row_hash: r.row_hash, at: r.ts.slice(0, 40), decision: DECISIONS[r.event as keyof typeof DECISIONS],
    // A first key of two is always a signature; its row names no method.
    method: str(p.method)?.slice(0, 40) ?? (r.event === "proposal.factor_signed" ? "passkey" : "unknown"), terms_sha256: hex(p.terms_sha256), batch_sha256: hex(p.batch?.terms_sha256),
    credential_id: /^[A-Za-z0-9_-]{1,1400}$/.test(str(p.passkey?.credential_id) ?? "") ? str(p.passkey?.credential_id) : null, assertion_sha256: hex(p.passkey?.assertion_sha256),
  });
}

/** What the ledger holds behind an entry's signature. */
export type SignatureState =
  /** The passkey's signature over these terms, checked again just now. */
  | "verified"
  /** No person signed: code, within the limit the CFO signed. */
  | "code"
  /** A refusal typed in, not signed: it pays nothing. */
  | "typed"
  /** Said to be signed, and it is not (or not by that key, or not over these terms). */
  | "unsigned";
export interface SignatureCheck { state: SignatureState; why: string | null }

interface Filed { kind: string; terms_json: string; terms_sha256: string }
const filedAs = (db: DB, id: string | null): Filed | undefined => (id === null ? undefined : db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as Filed | undefined);
/** The canonical text of a proposal's stored terms when it hashes to `sha256`, or null: what was signed, as a person reads it. */
function textOf(p: Filed | undefined, sha256: string): string | null {
  try { const text = p ? canonicalTerms(JSON.parse(p.terms_json) as Terms) : ""; return text && sha256Hex(text) === sha256 ? text : null; } catch { return null; }
}
/** Whether a signed list (its terms) names this payment with exactly these terms. */
const lists = (batch: Filed, id: string | null, terms: string | null): boolean => {
  const lines = (JSON.parse(batch.terms_json) as { lines?: { proposal_id?: unknown; terms_sha256?: unknown }[] }).lines;
  return Array.isArray(lines) && lines.some((l) => l.proposal_id === id && l.terms_sha256 === terms);
};

/** Whether the signature an entry names is there and signs what the entry says, for the payment its audit row is about. */
export function signatureOf(db: DB, e: ApprovalEntry): SignatureCheck {
  const no = (why: string): SignatureCheck => ({ state: "unsigned", why });
  if (e.decision === "within_limit") return { state: "code", why: null };
  if (e.method !== "passkey") return e.decision === "refused" || e.decision === "too_late" ? { state: "typed", why: null } : no("it was not approved with a passkey");
  if (!e.credential_id || !e.assertion_sha256) return no("it names no signature");
  const read = <T>(sql: string, id: string): T | undefined => { try { return db.prepare(sql).get(id) as T | undefined; } catch { return undefined; } };
  type Stored = { proposal_id: string; credential_id: string; terms_sha256: string; assertion_json: string; verified_at: string };
  const s = read<Stored>("SELECT * FROM passkey_assertions WHERE assertion_sha256 = ?", e.assertion_sha256) ?? read<Stored>("SELECT * FROM security_key_assertions WHERE assertion_sha256 = ?", e.assertion_sha256);
  if (!s) return no("no such signature is stored");
  if (s.credential_id !== e.credential_id) return no("it was made with another key");
  const base = e.batch_sha256 ?? e.terms_sha256;
  if (!base || s.terms_sha256 !== base) return no("it signs other terms");
  const key = read<PinnedKey>("SELECT * FROM passkeys WHERE credential_id = ?", e.credential_id) ?? read<PinnedKey>("SELECT * FROM security_keys WHERE credential_id = ?", e.credential_id);
  if (!key) return no("its key is not on record");
  try {
    const response = JSON.parse(s.assertion_json) as AuthenticationResponseJSON;
    if (assertionSha256(response) !== e.assertion_sha256) return no("the stored signature was changed");
    // A true signature says nothing about another payment: the row must be about the one it signs, alone or in the signed list.
    const subject = (db.prepare("SELECT subject FROM audit_log WHERE seq = ?").get(e.row) as { subject: string | null } | undefined)?.subject ?? null;
    const p = filedAs(db, s.proposal_id);
    if (e.batch_sha256 === null ? subject !== s.proposal_id : !p || !lists(p, subject, e.terms_sha256)) return no("it was given for another payment");
    if (e.decision === "refused") {
      const v = verifyStoredSignature(response, rejectionSha256(base), key);
      return v.ok ? { state: "verified", why: null } : no(v.reason);
    }
    // What the person reads beside it (payee, amount) comes from these terms: they must be the signed ones.
    if (!p || p.terms_sha256 !== base || !textOf(p, base) || !textOf(filedAs(db, subject), e.terms_sha256 ?? "")) return no("the payment it signs is not on record as signed");
    const v = verifyStoredSignature(response, approvalHashOf(p), key, approvalRule(p.kind, s.verified_at, JSON.parse(p.terms_json) as unknown));
    return v.ok ? { state: "verified", why: null } : no(v.reason);
  } catch (x) {
    return no((x as Error).message.slice(0, 160));
  }
}

export interface OpenLeaf { entry: ApprovalEntry; key: string }
interface VerifiedApprovals { head: ApprovalHead | null; open: OpenLeaf[]; blinded: string[]; leaves: string[] }
export type ApprovalVerification = { ok: true; log: VerifiedApprovals } | { ok: false; kind: ApprovalLogAlarmKind; reason: string };

function verify(db: DB, l: Live): ApprovalVerification {
  const no = (kind: ApprovalLogAlarmKind, reason: string): ApprovalVerification => { alarm(l, { kind, detail: reason }); return { ok: false, kind, reason }; };
  const rows = db.prepare("SELECT i, entry_json, leaf_key FROM approval_log_entries WHERE tenant_id = ? ORDER BY i").all(l.tenantId) as { i: number; entry_json: string; leaf_key: string }[];
  const kept = db.prepare("SELECT head_json FROM approval_log_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(l.tenantId) as { head_json: string } | undefined;
  let head: ApprovalHead | null = null;
  if (kept) {
    let raw: unknown;
    try { raw = JSON.parse(kept.head_json); } catch { return no("bad_head", "its signed head cannot be read"); }
    if (l.verified !== kept.head_json) {
      const why = approvalHeads.refusal(raw, l.pinned, l.logId);
      if (why) return no("bad_head", why);
      l.verified = kept.head_json;
    }
    head = approvalHeads.parse(raw);
  }
  const size = head?.size ?? 0;
  if (rows.length !== size) return no("tampered", `it holds ${rows.length} entries, and its signed head covers ${size}`);
  const open: OpenLeaf[] = [], blinded: string[] = [];
  for (const [i, r] of rows.entries()) {
    try {
      const entry = ApprovalEntry.parse(JSON.parse(r.entry_json));
      if (r.i !== i || entry.i !== i || entry.log !== l.logId) return no("tampered", `entry ${i} is not in its place`);
      open.push({ entry, key: r.leaf_key });
      blinded.push(blindedLeaf(entry, r.leaf_key));
    } catch { return no("tampered", `entry ${i} cannot be read`); }
  }
  const leaves = blinded.map(approvalLeafHash), root = rootOf(leaves);
  if (head && root !== head.root) return no("tampered", "its entries no longer hash to the root its signed head names");
  const seen = l.lastSeen;
  if (seen && seen.size > size) return no("rollback", `it was cut back to ${size} entries, below the ${seen.size} last seen`);
  if (seen && !verifyConsistency(seen.size, size, seen.root, head?.root ?? EMPTY_ROOT, consistencyProof(leaves, seen.size))) return no("fork", `its head of ${size} entries does not extend the one of ${seen.size} last seen: the log was rewritten`);
  // Exactly the audit log's decisions, one entry each, up to the last one logged: none left out, none made up.
  const last = open.at(-1)?.entry.row ?? 0;
  const decided = db.prepare(`SELECT seq, row_hash, event FROM audit_log WHERE seq <= ? AND event IN (${IN_EVENTS}) ORDER BY seq`).all(last, ...EVENTS) as { seq: number; row_hash: string; event: string }[];
  for (let i = 0; i < Math.max(decided.length, open.length); i++) {
    const d = decided[i], e = open[i]?.entry;
    if (e && d && d.seq === e.row && d.row_hash === e.row_hash && DECISIONS[d.event as keyof typeof DECISIONS] === e.decision) continue;
    return d && (!e || d.seq < e.row) ? no("left_out", `the decision in audit row ${d.seq} is not in it`) : no("tampered", `entry ${i} is a decision the audit log does not hold (row ${e!.row})`);
  }
  l.lastSeen = { size, root: head?.root ?? EMPTY_ROOT };
  return { ok: true, log: { head, open, blinded, leaves } };
}

/** The log checked, or what is wrong with it; null when it is off for this ledger. */
export function verifiedApprovalLog(db: DB): ApprovalVerification | null {
  const l = logs.get(db);
  return l ? verify(db, l) : null;
}

/** At most this many decisions are logged in one go; the rest the next time (a company's first use with a long history). */
export const CATCH_UP_MAX = 2_000;
/** At most this many unsigned decisions found at once are each an alarm of their own. */
const NAMED_AT_ONCE = 5;

/**
 * Logs the decisions the audit log holds since the last one logged, and signs one head over them. Answers how many; -1
 * when the log does not verify (nothing is added to a broken log). With nothing new it costs one look at the audit log's
 * new rows. An approval that says it is signed and is not is logged all the same, and alarmed (not while
 * it takes in the history from before it was on, as that stands).
 */
export function catchUpApprovalLog(db: DB, now: Date, max = CATCH_UP_MAX): number {
  const l = logs.get(db);
  if (!l) return 0;
  const end = (db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number | null }).n ?? 0;
  if (l.read > 0 && !db.prepare(`SELECT 1 FROM audit_log WHERE seq > ? AND event IN (${IN_EVENTS}) LIMIT 1`).get(l.read, ...EVENTS)) { l.read = end; return 0; }
  const v = verify(db, l);
  if (!v.ok) return -1;
  const { open, leaves } = v.log;
  const rows = db.prepare(`SELECT seq, ts, event, payload_json, row_hash FROM audit_log WHERE seq > ? AND event IN (${IN_EVENTS}) ORDER BY seq LIMIT ?`).all(open.at(-1)?.entry.row ?? 0, ...EVENTS, max) as AuditRow[];
  if (rows.length) {
    const added = rows.map((r, n) => ({ entry: entryOf(r, open.length + n, l.logId), key: secureRandomHex(32) }));
    const all = [...leaves, ...added.map((a) => approvalLeafHash(blindedLeaf(a.entry, a.key)))];
    const head = approvalHeads.sign(l.signer, all.length, rootOf(all), now.toISOString());
    db.transaction(() => {
      const put = db.prepare("INSERT INTO approval_log_entries (tenant_id, i, entry_json, leaf_key) VALUES (?, ?, ?, ?)");
      for (const a of added) put.run(l.tenantId, a.entry.i, canonicalJson(a.entry), a.key);
      db.prepare("DELETE FROM approval_log_heads WHERE tenant_id = ?").run(l.tenantId);
      db.prepare("INSERT INTO approval_log_heads (tenant_id, size, head_json) VALUES (?, ?, ?)").run(l.tenantId, head.size, JSON.stringify(head));
    })();
    if (!l.history) {
      const bad = added.map((a) => ({ e: a.entry, s: signatureOf(db, a.entry) })).filter((x) => x.s.state === "unsigned");
      for (const { e, s } of bad.slice(0, NAMED_AT_ONCE)) alarm(l, { kind: "unsigned", detail: `audit row ${e.row} says ${e.decision.replaceAll("_", " ")}, but ${s.why}` });
      // Each alarm is a notice to every owner: many at once are counted, not told one by one.
      if (bad.length > NAMED_AT_ONCE) alarm(l, { kind: "unsigned", detail: `${bad.length - NAMED_AT_ONCE} more like it, up to audit row ${bad.at(-1)!.e.row}: the approval log shows each` });
    }
  }
  l.read = rows.length === max ? rows.at(-1)!.seq : end;
  if (rows.length < max) l.history = false;
  return rows.length;
}

/** What goes out of Purser from leaf `from` on: the head and the blinded leaves, nothing else. Null when there is nothing new (`again`: also the same head), or the log does not verify. */
export function publishedApprovals(db: DB, from: number, again = false): { head: ApprovalHead; leaves: string[] } | null {
  const v = verifiedApprovalLog(db);
  return v?.ok && v.log.head && (v.log.head.size > from || (again && v.log.head.size === from)) ? { head: v.log.head, leaves: v.log.blinded.slice(from) } : null;
}

/** One decision as the company reads it: its opened leaf, and what the ledger holds behind it. */
export interface ApprovalLine extends OpenLeaf { leaf: string; subject: string | null; by: string | null; /** Who it pays and how much, for the person reading it. */ payment: { payee: string; amount: string; currency: string } | null; mine: boolean; signature: SignatureState; why: string | null; /** Asked for (`proofs`): the passkey's own answer, to check without Purser. */ assertion?: LoggedAssertion | null }
export interface ApprovalLogAnswer {
  on: boolean;
  /** What is wrong with the log, or ok, or off. It says nothing about whether a payment may run. */
  state: "off" | "ok" | ApprovalLogAlarmKind;
  reason: string | null;
  log_id: string | null;
  public_keys: { ed25519: string; ml_dsa_65: string } | null;
  head: ApprovalHead | null;
  entries: ApprovalLine[];
  /** The first entry of the next page (?after= it), or null at the end. */
  next: number | null;
  /** From the head of `from` entries the client saw before to this one. */
  consistency: { from_size: number; from_root: string; proof: string[] } | null;
  inclusion: { i: number; leaf_hash: string; proof: string[] } | null;
  /** Signed decisions the ledger holds that no entry stands for: the proposals they are on. */
  not_logged: string[];
  /** Asked for (`proofs`): by its hash, the text of each signed list these entries were lines of, to check that it names them. */
  batches?: Record<string, string>;
}

/** The stored passkey answer behind an entry, as the key log keeps one; null: none (a security key's too: not on record here). */
function assertionFor(db: DB, e: ApprovalEntry): LoggedAssertion | null {
  const s = e.assertion_sha256 ? db.prepare("SELECT assertion_json FROM passkey_assertions WHERE assertion_sha256 = ?").get(e.assertion_sha256) as { assertion_json: string } | undefined : undefined;
  return s ? assertionOf(JSON.parse(s.assertion_json)) : null;
}

/** The log for the company itself. `after`: entries from there on, oldest first; without it, the newest. `me`: the caller's account. */
export function approvalLogAnswer(db: DB, q: { from?: number; after?: number; limit?: number; entry?: number; proofs?: boolean; me?: string | null }): ApprovalLogAnswer {
  const l = logs.get(db);
  const none = { head: null, entries: [], next: null, consistency: null, inclusion: null, not_logged: [] };
  if (!l) return { on: false, state: "off", reason: null, log_id: null, public_keys: null, ...none };
  const base = { on: true, log_id: l.logId, public_keys: { ed25519: l.pinned.publicKey, ml_dsa_65: l.pinned.pqPublicKey } };
  const v = verify(db, l);
  if (!v.ok) return { ...base, state: v.kind, reason: v.reason, ...none };
  const { head, open, blinded, leaves } = v.log, size = open.length;
  const limit = Math.min(Math.max(1, q.limit ?? 100), 500), start = Math.min(size, q.after ?? Math.max(0, size - limit)), end = Math.min(size, start + limit);
  const row = db.prepare("SELECT subject, payload_json FROM audit_log WHERE seq = ?"), filed = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?");
  const paymentOf = (id: string | null): ApprovalLine["payment"] => {
    const p = id === null ? undefined : filed.get(id) as { kind: string; terms_json: string } | undefined;
    if (!p) return null;
    try {
      const { payee, amount, currency } = paymentOfTerms(p.kind, JSON.parse(p.terms_json) as Record<string, unknown>);
      return amount && currency ? { payee, amount, currency } : null;
    } catch { return null; /* one unreadable row does not hide the others */ }
  };
  const entries = open.slice(start, end).map((o, n): ApprovalLine => {
    const r = row.get(o.entry.row) as { subject: string | null; payload_json: string } | undefined;
    const s = signatureOf(db, o.entry);
    return { ...o, leaf: blinded[start + n]!, subject: r?.subject ?? null, by: r ? str(payloadOf(r.payload_json).approver) : null,
      payment: paymentOf(r?.subject ?? null), mine: !!q.me && !!o.entry.credential_id && accountOf(db, o.entry.credential_id) === q.me, signature: s.state, why: s.why, ...(q.proofs ? { assertion: assertionFor(db, o.entry) } : {}) };
  });
  const batches: Record<string, string> = {};
  if (q.proofs) for (const sha of new Set(entries.map((x) => x.entry.batch_sha256))) {
    const text = sha === null ? null : textOf(db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE terms_sha256 = ?").get(sha) as Filed | undefined, sha);
    if (sha !== null && text) batches[sha] = text;
  }
  const logged = new Set(open.map((o) => o.entry.assertion_sha256));
  const stored = db.prepare("SELECT assertion_sha256 AS a, proposal_id AS p FROM passkey_assertions ORDER BY verified_at").all() as { a: string; p: string }[];
  const from = q.from !== undefined && q.from >= 0 && q.from <= size ? q.from : null, one = q.entry !== undefined && q.entry >= 0 && q.entry < size ? q.entry : null;
  return {
    ...base, state: "ok", reason: null, head, entries, next: end < size ? end : null,
    consistency: from === null ? null : { from_size: from, from_root: rootOf(leaves.slice(0, from)), proof: consistencyProof(leaves, from, size) },
    inclusion: one === null ? null : { i: one, leaf_hash: leaves[one]!, proof: inclusionProof(leaves, one, size) },
    not_logged: [...new Set(stored.filter((x) => !logged.has(x.a)).map((x) => x.p))],
    ...(q.proofs ? { batches } : {}),
  };
}
