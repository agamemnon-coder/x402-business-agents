// A company's approver-key log on its ledger (docs/security/key-transparency.md): the store, the append at every key
// event, and the check the execution guard makes before a passkey's signature counts.
//
// Off unless the host switches it on for this ledger (useKeyLog): Purser Cloud does, per company, with a log key derived
// from its Worker secret (cloud/src/keylog/setup.ts); a runner without it behaves exactly as before.
//
//   the store   keylog_entries and keylog_heads in the ledger's own SQLite, every row and every query by tenant id.
//               Whoever can write that SQLite can add, change or delete rows, but cannot sign a head: a row the last
//               signed head does not cover counts for nothing, and a changed one no longer hashes to the signed root.
//   last seen   the head the guard last verified ({size, root}): kept in memory and, in the cloud, in D1 outside the
//               ledger (keylog_anchors). A log cut back below it (rollback) or rewritten so it no longer extends it (a
//               fork: no consistency proof from it) is refused and raises the alarm.
//   append      appendKeyEvent: the log must verify first; the new entry is replayed against it (./replay.ts) and
//               refused when it does not count (an enrolment no active key signed for, beyond the first); then the entry
//               and a newly signed head, in the caller's transaction, so the key and its entry commit together.
//   the guard   keyLogRefusal: the key that signed must be enrolled by an entry the latest signed head covers (with an
//               inclusion proof), that head consistent with the last one seen, its enrolment valid, not revoked (or
//               revoked only after it signed, for a payment already under way), past its not_before, and the database's
//               public key for it the one the log enrolled. src/policy/signedApproval.ts asks it for every signature.

import { createHash, createPublicKey, type webcrypto } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { COSE_KTY_AKP, coseAlgName, mlDsaKeyOf, mlDsaSpki } from "../passkey/mlDsa.js";
import { sealRefusal } from "../passkey/seal.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { KEY_ALGORITHMS, KeyLogEntry, LoggedAssertion, canonicalJson, entryBytes, type Authorisation, type KeyType, type LoggedKey } from "./entry.js";
import { headRefusal, signTreeHead, TreeHead, type KeyLogPublicKeys, type KeyLogSigner } from "./head.js";
import { consistencyProof, EMPTY_ROOT, inclusionProof, leafHashOf, rootOf, verifyConsistency, verifyInclusion } from "./merkle.js";
import { keyStateRefusal, replayKeyLog, type KeyState, type Replay } from "./replay.js";

type JsonWebKey = webcrypto.JsonWebKey;

const ENTRIES_TABLE = "CREATE TABLE IF NOT EXISTS keylog_entries (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, entry_json TEXT NOT NULL, PRIMARY KEY (tenant_id, seq))";
const HEADS_TABLE = "CREATE TABLE IF NOT EXISTS keylog_heads (tenant_id TEXT NOT NULL, size INTEGER NOT NULL, head_json TEXT NOT NULL, PRIMARY KEY (tenant_id, size))";

/** What went wrong with a log, for the owners' alarm (cloud/src/keylog/setup.ts tells every owner). */
export type KeyLogAlarmKind = "fork" | "rollback" | "bad_head" | "tampered" | "unlogged_key" | "refused_entry" | "hybrid_not_on";
export interface KeyLogAlarm { kind: KeyLogAlarmKind; detail: string }

export interface KeyLogConfig {
  tenantId: string;
  /** The blinded id every entry and head carries. */
  logId: string;
  /** The keys a head must be signed with (never read from the ledger). */
  pinned: KeyLogPublicKeys;
  /** Signs new heads; null: this ledger's log is read and checked here, never written. */
  signer: KeyLogSigner | null;
  /** The head last seen, from outside the ledger (the cloud's D1 anchor); null: none yet (trust on first use). */
  lastSeen: { size: number; root: string } | null;
  /** Told of each alarm once per process (cloud/src/keylog/setup.ts queues it for the owners). */
  onAlarm?: (a: KeyLogAlarm) => void;
}

interface Live extends KeyLogConfig { verified: Set<string>; alarmed: Set<string>; replayed?: { root: string; replay: Replay } }
const logs = new WeakMap<DB, Live>();

/** Switches the key log on for this ledger (the host, before the engine acts). */
export function useKeyLog(db: DB, cfg: KeyLogConfig): void {
  db.exec(ENTRIES_TABLE);
  db.exec(HEADS_TABLE);
  logs.set(db, { ...cfg, verified: new Set(), alarmed: new Set() });
}

/** Off again (tests). */
export function dropKeyLog(db: DB): void {
  logs.delete(db);
}

export const keyLogOn = (db: DB): boolean => logs.has(db);

/** The head this process last verified, or the one it was handed at the start. */
export const keyLogLastSeen = (db: DB): { size: number; root: string } | null => logs.get(db)?.lastSeen ?? null;

function alarm(l: Live, a: KeyLogAlarm): void {
  const key = `${a.kind}:${a.detail}`;
  if (l.alarmed.has(key)) return;
  l.alarmed.add(key);
  try { l.onAlarm?.(a); } catch { /* telling never fails the check */ }
}

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** The SubjectPublicKeyInfo (DER) of a COSE key: ES256, RS256, or ML-DSA as RFC 9881 encodes it. */
export function spkiOfCose(cosePublicKey: string): { spki: Buffer; algorithm: (typeof KEY_ALGORITHMS)[number] } {
  const cose = isoCBOR.decodeFirst<Map<number, number | Uint8Array>>(new Uint8Array(Buffer.from(cosePublicKey, "base64url")));
  const kty = cose.get(1);
  const algorithm = coseAlgName(cose.get(3) as number);
  if (!(KEY_ALGORITHMS as readonly string[]).includes(algorithm)) throw new Error(`an approval key's algorithm is not one the log knows (${algorithm})`);
  if (kty === COSE_KTY_AKP) {
    const key = mlDsaKeyOf(cose);
    if (key instanceof Error) throw key;
    return { spki: Buffer.from(mlDsaSpki(key)), algorithm: algorithm as (typeof KEY_ALGORITHMS)[number] };
  }
  let jwk: JsonWebKey;
  if (kty === 2) jwk = { kty: "EC", crv: "P-256", x: b64u(cose.get(-2) as Uint8Array), y: b64u(cose.get(-3) as Uint8Array) };
  else if (kty === 3) jwk = { kty: "RSA", n: b64u(cose.get(-1) as Uint8Array), e: b64u(cose.get(-2) as Uint8Array) };
  else throw new Error(`unsupported key type ${String(kty)}`);
  return { spki: createPublicKey({ key: jwk, format: "jwk" }).export({ type: "spki", format: "der" }), algorithm: algorithm as (typeof KEY_ALGORITHMS)[number] };
}

const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** The checks of ./replay.ts with this codebase's own verifier (src/passkey/storedSignature.ts, ES256, RS256 and ML-DSA). */
export function replayChecks(logId: string) {
  return {
    logId,
    assertionCheck: (a: LoggedAssertion, hash: string, key: LoggedKey & { credential_id: string }) => {
      const v = verifyStoredSignature(a as unknown as AuthenticationResponseJSON, hash, { credential_id: key.credential_id, public_key: key.cose, rp_id: key.rp_id, origin: key.origin });
      return v.ok ? null : v.reason;
    },
    keyCheck: (key: LoggedKey, fingerprint: string) => {
      try { return sha256Hex(spkiOfCose(key.cose).spki) === fingerprint ? null : "its COSE key is not the key its SPKI describes"; } catch (e) { return (e as Error).message; }
    },
  };
}

export interface VerifiedLog { head: TreeHead | null; entries: KeyLogEntry[]; leaves: string[]; replay: Replay }
type Verification = { ok: true; log: VerifiedLog } | { ok: false; kind: KeyLogAlarmKind; reason: string };

/**
 * The log as its latest signed head covers it, checked: the head signed with the pinned keys for this log, every entry
 * it covers parsed and hashing to its root, no entry beyond it, and the head consistent with the last one seen. Ok:
 * the last seen moves up to this head.
 */
function verify(db: DB, l: Live): Verification {
  const no = (kind: KeyLogAlarmKind, reason: string): Verification => { alarm(l, { kind, detail: reason }); return { ok: false, kind, reason }; };
  const rows = db.prepare("SELECT seq, entry_json FROM keylog_entries WHERE tenant_id = ? ORDER BY seq").all(l.tenantId) as { seq: number; entry_json: string }[];
  const headRow = db.prepare("SELECT size, head_json FROM keylog_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(l.tenantId) as { size: number; head_json: string } | undefined;
  let head: TreeHead | null = null;
  if (headRow) {
    let raw: unknown;
    try { raw = JSON.parse(headRow.head_json); } catch { return no("bad_head", "its latest tree head cannot be read"); }
    if (!l.verified.has(headRow.head_json)) {
      const why = headRefusal(raw, l.pinned, l.logId);
      if (why) return no("bad_head", why);
      l.verified.add(headRow.head_json);
    }
    head = TreeHead.parse(raw);
    if (head.size !== headRow.size) return no("bad_head", "its latest tree head is stored under another size");
  }
  const size = head?.size ?? 0;
  if (rows.length !== size) return no("tampered", rows.length > size ? `it holds ${rows.length - size} entr${rows.length - size === 1 ? "y" : "ies"} no signed tree head covers` : `it holds ${rows.length} entries, and its signed tree head covers ${size}`);
  const entries: KeyLogEntry[] = [];
  for (const [i, r] of rows.entries()) {
    if (r.seq !== i) return no("tampered", `entry ${i} is missing`);
    let e: KeyLogEntry;
    try { e = KeyLogEntry.parse(JSON.parse(r.entry_json)); } catch { return no("tampered", `entry ${i} cannot be read`); }
    entries.push(e);
  }
  const leaves = entries.map((e) => leafHashOf(entryBytes(e)));
  const root = rootOf(leaves);
  if (head && root !== head.root) return no("tampered", "its entries no longer hash to the root its signed tree head names");
  const seen = l.lastSeen;
  if (seen && seen.size > size) return no("rollback", `it was cut back to ${size} entries, below the ${seen.size} of the tree head last seen`);
  if (seen && !verifyConsistency(seen.size, size, seen.root, head?.root ?? EMPTY_ROOT, consistencyProof(leaves, seen.size))) {
    return no("fork", `its tree head of ${size} entries is not consistent with the one of ${seen.size} last seen: the log was rewritten`);
  }
  l.lastSeen = { size, root: head?.root ?? EMPTY_ROOT };
  // The replay is a pure function of the entries, and the entries hash to this root (checked above, on every call): the
  // last replay is reused while the root is the same, and made again on any write (a new head, a new root).
  if (l.replayed?.root !== root) l.replayed = { root, replay: frozen(replayKeyLog(entries, replayChecks(l.logId))) };
  return { ok: true, log: { head, entries, leaves, replay: copyOf(l.replayed.replay) } };
}

/** The cached replay, frozen to its leaves: no caller can change what the next call is handed. */
function frozen(r: Replay): Replay {
  for (const k of r.keys.values()) { if (k.key) Object.freeze(k.key); Object.freeze(k); }
  for (const p of r.problems) Object.freeze(p);
  Object.freeze(r.problems);
  return r;
}
/** What each call hands out: its own map and its own key records (their frozen logged keys shared). */
const copyOf = (r: Replay): Replay => ({ keys: new Map([...r.keys].map(([id, k]) => [id, { ...k }])), problems: r.problems.map((p) => ({ ...p })) });

/** The log as its signed head covers it, verified, or why not (null: the log is off for this ledger). */
export function verifiedKeyLog(db: DB): Verification | null {
  const l = logs.get(db);
  return l ? verify(db, l) : null;
}

/**
 * Why the key `key` may not count for a signature made at `at` (live: the payment has not begun, so the key must not
 * have been revoked since either), by the company's key log; null when it may, or when the log is off for this ledger.
 */
export function keyLogRefusal(db: DB, key: { credential_id: string; public_key: string }, o: { live: boolean; at: string }): string | null {
  const l = logs.get(db);
  if (!l) return null;
  const id = key.credential_id.slice(0, 8);
  const v = verify(db, l);
  if (!v.ok) return `approval key ${id}: the company's key log does not verify (${v.reason}), so no key counts`;
  const state = v.log.replay.keys.get(key.credential_id);
  const why = keyStateRefusal(state, o);
  if (why) {
    if (!state) alarm(l, { kind: "unlogged_key", detail: `approval key ${id} signed, but the key log does not hold it` });
    return `approval key ${id} ${why}`;
  }
  let fingerprint: string;
  try { fingerprint = sha256Hex(spkiOfCose(key.public_key).spki); } catch { fingerprint = ""; }
  if (fingerprint !== state!.fingerprint) {
    alarm(l, { kind: "unlogged_key", detail: `the database's public key for ${id} is not the one the key log enrolled` });
    return `approval key ${id}: the database's public key for it is not the one the key log enrolled`;
  }
  const head = v.log.head!;
  if (!verifyInclusion(state!.enrolled_seq, head.size, v.log.leaves[state!.enrolled_seq]!, inclusionProof(v.log.leaves, state!.enrolled_seq, head.size), head.root)) {
    return `approval key ${id}: its enrolment is not included at the signed tree head`;
  }
  return null;
}

/**
 * Whether a key's enrolment in the log is one the CFO stands behind: the log's first key, a key endorsed by an active
 * approval key's signature, or a key adopted when the log was switched on (the keys the company already had); its
 * enrolment valid. A key enrolled on an operator's word (cosigned, recovery, restart, a post-quantum leg's own binding)
 * never is, cooled off or not.
 */
function cfoEnrolled(k: KeyState): boolean {
  return !k.problem && (k.authorised === "first_key" || k.authorised === "approver_key" || (k.authorised === "operator" && k.how === "adopted"));
}

/**
 * Why `key` may not have a post-quantum leg bound to it now by the company's key log, or null (also when the log is off
 * for this ledger): the log must hold it active now (keyLogRefusal: enrolled at a verified head, past its cooling-off,
 * not revoked, the database's key the one it logged) and as a key the CFO stands behind (cfoEnrolled).
 */
export function keyLogLegBindRefusal(db: DB, key: { credential_id: string; public_key: string }, at: string): string | null {
  const why = keyLogRefusal(db, key, { live: true, at });
  if (why) return why;
  const l = logs.get(db);
  if (!l) return null;
  const v = verify(db, l);
  if (!v.ok) return `approval key ${key.credential_id.slice(0, 8)}: the company's key log does not verify (${v.reason})`;
  const k = v.log.replay.keys.get(key.credential_id);
  return k && cfoEnrolled(k) ? null : `approval key ${key.credential_id.slice(0, 8)} was enrolled on an operator's word${k?.how ? ` (${k.how})` : ""}, not by the CFO: only a key the CFO stands behind binds a post-quantum leg`;
}

/**
 * A test of one post-quantum leg record against the verified log: true only when the log POSITIVELY shows that the leg
 * `legId`, bound to `partner`, was bound to a key the CFO did not stand behind as active: the log holds the leg's own
 * entry (a pq_approval_key, logged when it was bound: hooks.ts logLegEnrolment) naming exactly one key the log holds,
 * that key is `partner`, and it is either a key enrolled on an operator's word (cosigned, recovery, restart: not one
 * adopted) or a CFO key that, at the leg's place in the log, was not yet enrolled, already revoked (by log order, not by
 * the times entries carry) or still cooling off. Anything the log does not show for sure (a leg or a partner it lacks,
 * a log behind the ledger, a prefix naming no key or two, a partner whose enrolment the replay finds a problem with) is
 * false. Null when the log is off for this ledger or does not verify.
 */
export function keyLogLegNotCfos(db: DB): ((legId: string, partner: string) => boolean) | null {
  const l = logs.get(db);
  if (!l) return null;
  const v = verify(db, l);
  if (!v.ok) return null;
  const keys = v.log.replay.keys;
  return (legId, partner) => {
    const leg = keys.get(legId);
    const m = leg?.key_type === "pq_approval_key" && leg.authorised === "operator" && leg.how === "pq_bound" ? /^bound to passkey (.{16})$/.exec(leg.by ?? "") : null;
    if (!leg || !m) return false;
    const named = [...keys.values()].filter((k) => k.key_type !== "pq_approval_key" && k.credential_id.startsWith(m[1]!));
    if (named.length !== 1 || named[0]!.credential_id !== partner) return false;
    const k = named[0]!;
    // An enrolment the replay finds a problem with says nothing for sure (a verifier that drifted, a library missing
    // here): the log cannot tell, so the leg counts. Only a key positively enrolled on an operator's word, or a CFO key
    // outside its window at the leg's place (enrolled after it, revoked before it, still cooling off), uncounts it.
    if (k.problem) return false;
    if (k.authorised === "operator" && k.how !== "adopted") return true;
    const stood = k.enrolled_seq < leg.enrolled_seq && (k.revoked_seq === null || k.revoked_seq > leg.enrolled_seq)
      && (!k.not_before || Date.parse(k.not_before) <= Date.parse(leg.enrolled_at));
    return !stood;
  };
}

/** Tells the owners of something the key log's host should know (an alarm, once per process); a no-op with the log off. */
export function keyLogAlarm(db: DB, a: KeyLogAlarm): void {
  const l = logs.get(db);
  if (l) alarm(l, a);
}

/** A key event to append; the log adds its id, its place, the time, and the key's fingerprint, algorithm and SPKI. */
export interface KeyEventInput {
  event: "enrol" | "replace" | "revoke";
  key_type?: KeyType;
  credential_id: string;
  /** enrol and replace: the COSE key as the ledger pinned it, and its relying party. */
  key?: { cose: string; rp_id: string; origin: string };
  replaces?: string;
  not_before?: string | null;
  authorised_by: Authorisation;
}

/**
 * Appends one key event and signs the new head, in the caller's transaction; null when the log is off. Throws, writing
 * nothing, when the log does not verify or the event does not count (an alarm for the owners either way).
 */
export function appendKeyEvent(db: DB, ev: KeyEventInput, now: Date): KeyLogEntry | null {
  const l = logs.get(db);
  if (!l) return null;
  if (!l.signer) throw new Error("this ledger's key log is read here, never written");
  const v = verify(db, l);
  if (!v.ok) throw new Error(`the company's key log does not verify (${v.reason}): no key event is logged, and the key does not count`);
  const { entries, leaves, replay } = v.log;
  let fingerprint: string, algorithm: (typeof KEY_ALGORITHMS)[number], key: LoggedKey | undefined;
  if (ev.key) {
    const s = spkiOfCose(ev.key.cose);
    fingerprint = sha256Hex(s.spki);
    algorithm = s.algorithm;
    key = { cose: ev.key.cose, spki: b64u(s.spki), rp_id: ev.key.rp_id, origin: ev.key.origin };
  } else {
    const k = replay.keys.get(ev.credential_id);
    if (!k) throw new Error(`the key log holds no key ${ev.credential_id.slice(0, 8)} to ${ev.event}`);
    fingerprint = k.fingerprint;
    algorithm = k.algorithm as (typeof KEY_ALGORITHMS)[number];
  }
  const old = ev.replaces ? replay.keys.get(ev.replaces) : undefined;
  const entry = KeyLogEntry.parse({
    // A revocation names the key's own type as the log holds it (a post-quantum leg's is pq_approval_key).
    v: "purser.keylog.entry/v1", log: l.logId, seq: entries.length, event: ev.event, key_type: ev.key_type ?? (ev.key ? "passkey" : (replay.keys.get(ev.credential_id)?.key_type as KeyType | undefined) ?? "passkey"),
    credential_id: ev.credential_id, fingerprint, algorithm, ...(key ? { key } : {}),
    ...(ev.replaces ? { replaces: { credential_id: ev.replaces, fingerprint: old?.fingerprint ?? "0".repeat(64) } } : {}),
    at: now.toISOString(), ...(ev.not_before ? { not_before: ev.not_before } : {}), authorised_by: ev.authorised_by,
  });
  const after = replayKeyLog([...entries, entry], replayChecks(l.logId));
  const problem = after.problems.find((p) => p.seq === entry.seq);
  if (problem) {
    alarm(l, { kind: "refused_entry", detail: problem.problem });
    throw new Error(`the key log refuses this ${ev.event}: ${problem.problem}`);
  }
  const all = [...leaves, leafHashOf(entryBytes(entry))];
  const head = signTreeHead(l.signer, all.length, rootOf(all), now.toISOString());
  db.transaction(() => {
    db.prepare("INSERT INTO keylog_entries (tenant_id, seq, entry_json) VALUES (?, ?, ?)").run(l.tenantId, entry.seq, canonicalJson(entry));
    db.prepare("INSERT INTO keylog_heads (tenant_id, size, head_json) VALUES (?, ?, ?)").run(l.tenantId, head.size, JSON.stringify(head));
  })();
  return entry;
}

/**
 * The approval keys already in a ledger when its log is switched on (an empty log): the oldest as first_key, each other
 * as adopted (trust on first use, told to every owner by the caller). Only keys the enrolment ceremony sealed. Answers
 * how many were logged.
 */
export function adoptActiveKeys(db: DB, now: Date): number {
  const l = logs.get(db);
  if (!l?.signer) return 0;
  if ((db.prepare("SELECT COUNT(*) AS n FROM keylog_entries WHERE tenant_id = ?").get(l.tenantId) as { n: number }).n > 0) return 0;
  const rows = db.prepare("SELECT credential_id, public_key, rp_id, origin, label, enrolled_at FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at, rowid").all() as
    { credential_id: string; public_key: string; rp_id: string; origin: string; label: string; enrolled_at: string }[];
  let n = 0;
  db.transaction(() => {
    for (const r of rows) {
      if (sealRefusal(db, r)) continue;
      appendKeyEvent(db, { event: "enrol", credential_id: r.credential_id, key: { cose: r.public_key, rp_id: r.rp_id, origin: r.origin },
        authorised_by: n === 0 ? { kind: "first_key" } : { kind: "operator", how: "adopted", by: "the key log was switched on" } }, now);
      n++;
    }
  })();
  return n;
}

/** What a client needs to check the log: the head, every entry it covers, and the proofs asked for. */
export interface KeyLogProofs {
  head: TreeHead | null;
  entries: KeyLogEntry[];
  /** From the head of `from` entries the client saw before to this one. */
  consistency: { from_size: number; from_root: string; proof: string[] } | null;
  /** The enrolment of `credential`. */
  inclusion: { credential_id: string; seq: number; leaf_hash: string; proof: string[] } | null;
}

/** The log for a client (the console, the SDKs); null when it is off. Throws when the log does not verify here. */
export function keyLogProofs(db: DB, q: { from?: number; credential?: string } = {}): KeyLogProofs | null {
  const v = verifiedKeyLog(db);
  if (!v) return null;
  if (!v.ok) throw new Error(`the company's key log does not verify: ${v.reason}`);
  const { head, entries, leaves, replay } = v.log;
  const size = head?.size ?? 0;
  const from = q.from !== undefined && Number.isSafeInteger(q.from) && q.from >= 0 && q.from <= size ? q.from : null;
  const k = q.credential ? replay.keys.get(q.credential) : undefined;
  return {
    head, entries,
    consistency: from === null ? null : { from_size: from, from_root: rootOf(leaves.slice(0, from)), proof: consistencyProof(leaves, from, size) },
    inclusion: k && head ? { credential_id: k.credential_id, seq: k.enrolled_seq, leaf_hash: leaves[k.enrolled_seq]!, proof: inclusionProof(leaves, k.enrolled_seq, size) } : null,
  };
}

/** One key as the CFO's view lists it: from the log, with what the database says beside it. */
export interface KeyLogKeyView extends Omit<KeyState, "key"> {
  /** What the phone shows (src/passkey/ledger.ts fingerprintOf): the first 64 bits of the fingerprint. */
  fingerprint_short: string;
  /** Whether it can approve now, by the log. */
  can_approve: boolean;
  label: string | null;
  database: "active" | "revoked" | "missing" | "key_differs";
}

export interface KeyLogView {
  on: boolean;
  state: "off" | "ok" | KeyLogAlarmKind;
  reason: string | null;
  log_id: string | null;
  public_keys: { ed25519: string; ml_dsa_65: string } | null;
  head: TreeHead | null;
  keys: KeyLogKeyView[];
  /** Active keys in the database that the log does not hold (or holds with another public key): they approve nothing. */
  unlogged: { credential_id: string; label: string }[];
  problems: { seq: number; problem: string }[];
}

const short = (fp: string) => fp.slice(0, 16).toUpperCase().match(/.{4}/g)!.join("-");

/** "These are all the keys that can approve for you": the log's keys, each beside the database's row. */
export function keyLogView(db: DB, now: Date): KeyLogView {
  const l = logs.get(db);
  if (!l) return { on: false, state: "off", reason: null, log_id: null, public_keys: null, head: null, keys: [], unlogged: [], problems: [] };
  const base = { on: true, log_id: l.logId, public_keys: { ed25519: l.pinned.publicKey, ml_dsa_65: l.pinned.pqPublicKey } };
  const v = verify(db, l);
  const db_ = db.prepare("SELECT credential_id, public_key, label, status FROM passkeys").all() as { credential_id: string; public_key: string; label: string; status: string }[];
  // A post-quantum leg the log holds (pq_approval_key, src/keylog/hooks.ts logLegEnrolment) is shown beside its own row.
  let legs: typeof db_;
  try { legs = db.prepare("SELECT credential_id, public_key, label, status FROM pq_legs").all() as typeof db_; } catch { legs = []; }
  const rowOf = new Map([...legs, ...db_].map((r) => [r.credential_id, r]));
  if (!v.ok) return { ...base, state: v.kind, reason: v.reason, head: null, keys: [], unlogged: db_.filter((r) => r.status === "ACTIVE").map((r) => ({ credential_id: r.credential_id, label: r.label })), problems: [] };
  const keys: KeyLogKeyView[] = [...v.log.replay.keys.values()].map((k) => {
    const { key: _key, ...rest } = k;
    const row = rowOf.get(k.credential_id);
    let same: boolean;
    try { same = !!row && sha256Hex(spkiOfCose(row.public_key).spki) === k.fingerprint; } catch { same = false; }
    return { ...rest, fingerprint_short: short(k.fingerprint), label: row?.label ?? null,
      can_approve: keyStateRefusal(k, { live: true, at: now.toISOString() }) === null && !!row && same && row.status === "ACTIVE",
      database: !row ? "missing" : !same ? "key_differs" : row.status === "ACTIVE" ? "active" : "revoked" };
  });
  const logged = new Map(keys.map((k) => [k.credential_id, k]));
  const unlogged = db_.filter((r) => r.status === "ACTIVE" && (!logged.has(r.credential_id) || logged.get(r.credential_id)!.database === "key_differs"))
    .map((r) => ({ credential_id: r.credential_id, label: r.label }));
  for (const u of unlogged) alarm(l, { kind: "unlogged_key", detail: `approval key ${u.credential_id.slice(0, 8)} is active in the database but not in the key log` });
  return { ...base, state: "ok", reason: null, head: v.log.head, keys, unlogged, problems: v.log.replay.problems };
}

/** GET /v1/engine/keylog's answer: the view, and the head, entries and proofs a client checks itself (purser-client/keylog). */
export interface KeyLogAnswer extends KeyLogView {
  entries: KeyLogEntry[];
  consistency: KeyLogProofs["consistency"];
  inclusion: KeyLogProofs["inclusion"];
}

export function keyLogAnswer(db: DB, q: { from?: number; credential?: string }, now: Date): KeyLogAnswer {
  const view = keyLogView(db, now);
  if (view.state !== "ok") return { ...view, entries: [], consistency: null, inclusion: null };
  const p = keyLogProofs(db, q)!;
  return { ...view, head: p.head, entries: p.entries, consistency: p.consistency, inclusion: p.inclusion };
}
