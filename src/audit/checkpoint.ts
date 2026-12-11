// Signed audit checkpoints (outside audit, finding 1.4): the hash chain (src/audit/log.ts) proves the rows link up, but
// someone who can write the SQLite file can cut its tail or rewrite it and recompute every hash. A checkpoint pins the
// chain from outside the database: {n, entries, head, ts, key_id} signed with an Ed25519 key that is never in the
// ledger (src/audit/checkpointer.ts loads it from the environment). The checkpoints are one JSON line each in an
// append-only file, each linking to the one before, so the file is a chain of its own.
//
// This module is the verifier: pure functions over the checkpoint lines and the audit rows, no database, no files. It
// finds, each by its own code:
// - truncated:        the ledger has fewer rows than the latest checkpoint covers;
// - rewritten:        a row a checkpoint covers no longer has the hash it signed (a full-chain rewrite, recomputed);
// - replay:           an old checkpoint presented as the latest (re-appended, or the file cut back to it while a newer
//                     one is known); rollback when a later checkpoint covers fewer rows;
// - uncovered_money:  a forged append: a money row after the latest checkpoint that no signed intent announced (the
//                     process that records a money row signs an intent for its exact hash before committing it, and
//                     a checkpoint right after), and bad_signature for a line that was forged or changed;
// - unknown_key / rotated_out_key: a checkpoint signed by a key the chain never introduced, or by one it retired. A
//                     new key is introduced only by a checkpoint signed with the old one (rotate_to);
// - untrusted:        no checkpoint is signed by a key the verifier pinned, so the whole file could be anyone's;
// - downgrade:        an Ed25519-only checkpoint or intent after the chain went hybrid;
// - pq_not_checked:   a hybrid checkpoint or intent whose ML-DSA-65 half could not be checked here (the library is not
//                     installed): its Ed25519 half is checked, and the result is never ok.
//
// Hybrid post-quantum signatures (30 Nov; src/audit/pq.ts, docs/security/post-quantum.md): a checkpoint signed with a
// signer's ML-DSA-65 key as well carries sig_scheme "ed25519+ml-dsa-65" and its ML-DSA-65 public key inside the body
// both keys sign, and pq_sig beside sig; it verifies only when both do. Once a chain has a hybrid checkpoint, every
// checkpoint after it must be hybrid under the chain's ML-DSA-65 key (handed on by rotate_to, as the Ed25519 key is).
// Checkpoints without the marker are Ed25519-only, verify as before, and are counted as such (schemes). A pinned
// ML-DSA-65 key (trusted) asks for more: a hybrid checkpoint that carries it, signed by a pinned Ed25519 key.
// A money row's intent is hybrid too since 4 Dec (it was Ed25519-only before, for the CPU budget; the cost measured per
// money row is in docs/security/post-quantum.md): signed with both keys under its own FIPS 204 context
// (purser.checkpoint-intent/v1), and once a chain has a hybrid checkpoint or intent, an Ed25519-only intent after it is
// a downgrade. So a forger of Ed25519 can no longer make an intent excuse a forged money row after the latest
// checkpoint. Intents written before are Ed25519-only, verify as before and are counted as such (intentSchemes).
//
// 4 Dec: a second hybrid suite, "ed25519+ml-dsa-87" (src/audit/pq.ts), for checkpoints and intents alike; a new chain
// takes the first hybrid suite of the crypto-agility list (src/config/cryptoAgility.ts), an existing one keeps its
// own. The suites are ranked (Ed25519 alone < ML-DSA-65 < ML-DSA-87): once a chain has a record at one rank, a line at a
// lower rank is a downgrade, so an ML-DSA-87 chain refuses an ML-DSA-65 or an Ed25519-only line after it. A record whose
// sig_scheme is neither suite, or whose ML-DSA key or signature is not of its suite's size (an ML-DSA-87 leg with an
// ML-DSA-65 key), is malformed. And every line's suite must be on the crypto-agility list: one taken off it is refused
// (scheme_disabled, naming the switch), fail closed.

import { createHash, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { sha256Hex } from "../lib/terms.js";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import {
  ED25519_ONLY, HYBRID_SCHEMES, isHybridScheme, isMlDsaPublicKey, isMlDsaSignature, levelOf, levelOfScheme, ML_DSA_65, ML_DSA_87, mlDsaKeyLevel, PQ_LIBRARY,
  pqKeyIdOf, pqSign, pqVerify, type HybridScheme, type PqSigner, type SigScheme,
} from "./pq.js";
import { MONEY_EVENTS } from "../provenance/origin.js";
import { GENESIS, verifyAuditRowsFrom, type AuditRowStored } from "./log.js";

export const CHECKPOINT_SCHEMA = "purser.checkpoint/v1";

export interface CheckpointBody {
  v: typeof CHECKPOINT_SCHEMA;
  /** The checkpoint's own sequence number, 1, 2, 3… with no gaps. */
  n: number;
  /** The audit rows it covers: seq 1..entries (the ledger's seqs run without gaps, so this is also the last seq). */
  entries: number;
  /** row_hash of row `entries` (the genesis hash when entries is 0). */
  head: string;
  /** When it was signed (the signer's clock). */
  ts: string;
  /** The first 16 hex of SHA-256 over the raw public key. */
  key_id: string;
  /** The raw Ed25519 public key that signed it, base64url (32 bytes). Whether it may sign is the chain's to say. */
  public_key: string;
  /** checkpointId of the checkpoint before, or the genesis hash for n = 1. */
  prev: string;
  /** Key rotation: the key that signs every checkpoint after this one. This one is still signed by the old key. */
  rotate_to?: { key_id: string; public_key: string; pq_public_key?: string };
  /** A hybrid checkpoint: Ed25519 and ML-DSA-65 (or, since 4 Dec, ML-DSA-87) both sign this body (absent: Ed25519 alone, as before 30 Nov). */
  sig_scheme?: HybridScheme;
  /** A hybrid checkpoint's raw ML-DSA public key, base64url (1952 bytes; ML-DSA-87: 2592). */
  pq_public_key?: string;
}

export interface Checkpoint extends CheckpointBody {
  sig: string;
  /** A hybrid checkpoint's ML-DSA-65 signature over the same body, base64url (3309 bytes). */
  pq_sig?: string;
}

/** The scheme a checkpoint or an intent is signed with. */
export const schemeOf = (x: { sig_scheme?: string }): SigScheme => (isHybridScheme(x.sig_scheme) ? x.sig_scheme : ED25519_ONLY);
/** A suite's rank on a chain: Ed25519 alone 0, ML-DSA-65 65, ML-DSA-87 87. A line below the chain's rank is a downgrade. */
export const schemeRank = (s: SigScheme): number => levelOfScheme(s) ?? 0;
const pqName = (s: SigScheme) => `ML-DSA-${levelOfScheme(s) ?? 65}`;

export type ProblemCode =
  | "malformed" | "bad_signature" | "unknown_key" | "rotated_out_key" | "broken_link" | "replay" | "rollback" | "untrusted"
  | "no_checkpoint" | "chain_broken" | "truncated" | "rewritten" | "uncovered_money" | "stale_tail" | "key_rotated" | "downgrade" | "pq_not_checked"
  | "scheme_disabled";

export interface Problem { code: ProblemCode; n?: number; seq?: number; detail: string }

const HEX64 = /^[0-9a-f]{64}$/;
const KEY_ID = /^[0-9a-f]{16}$/;
const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;

/** The raw public key of an Ed25519 key (private or public), base64url. */
export function rawPublicKey(key: KeyObject): string {
  const pub = key.type === "private" ? createPublicKey(key) : key;
  if (pub.asymmetricKeyType !== "ed25519") throw new Error(`a checkpoint key is Ed25519, not ${pub.asymmetricKeyType ?? "unknown"}`);
  const x = pub.export({ format: "jwk" }).x;
  if (typeof x !== "string") throw new Error("the key has no public part");
  return x;
}

export function keyIdOf(publicKey: string): string {
  return createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex").slice(0, 16);
}

/**
 * A public key given as base64url raw bytes, standard base64, or a PEM (SPKI): its base64url raw form. An Ed25519 key
 * is 32 bytes; an ML-DSA-65 key (a hybrid chain's, pinned beside it) 1952, optionally prefixed ml-dsa-65:; an ML-DSA-87
 * key 2592, optionally prefixed ml-dsa-87:.
 */
export function normalisePublicKey(text: string): string {
  const t = text.trim();
  if (t.includes("BEGIN PUBLIC KEY")) return rawPublicKey(createPublicKey(t));
  const bare = t.replace(/^(ed25519|ml-dsa-65|ml-dsa-87):/, "");
  const raw = Buffer.from(bare, /[+/=]/.test(bare) ? "base64" : "base64url");
  if (raw.length !== 32 && raw.length !== ML_DSA_65.publicKey && raw.length !== ML_DSA_87.publicKey) throw new Error(`a checkpoint public key is 32 bytes, base64url; got ${raw.length} bytes (an ML-DSA-65 key is ${ML_DSA_65.publicKey}, an ML-DSA-87 key ${ML_DSA_87.publicKey})`);
  return raw.toString("base64url");
}

function publicKeyObject(publicKey: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
}

function bodyOf(cp: Checkpoint): CheckpointBody {
  const { sig: _sig, pq_sig: _pq, ...body } = cp;
  return body;
}

/** Ed25519 over the body's canonical JSON; with `pq`, the body names its hybrid suite and ML-DSA (its level) signs it too. */
export function signCheckpoint(body: CheckpointBody, key: KeyObject, pq?: PqSigner): Checkpoint {
  const b: CheckpointBody = pq ? { ...body, sig_scheme: HYBRID_SCHEMES[levelOf(pq)], pq_public_key: pq.publicKey } : body;
  const msg = jcs(b as unknown as Json);
  return { ...b, sig: edSign(null, Buffer.from(msg, "utf8"), key).toString("base64url"), ...(pq ? { pq_sig: pqSign("checkpoint", msg, pq) } : {}) };
}

/** A checkpoint's id: SHA-256 over its canonical JSON, signature included. The next checkpoint's prev. */
export function checkpointId(cp: Checkpoint): string {
  return sha256Hex(jcs(cp as unknown as Json));
}

/** Which signature of a record did not verify: Ed25519, its ML-DSA half, or its ML-DSA half was not checked here. */
export type SignatureFailure = "Ed25519" | "ML-DSA-65" | "ML-DSA-87" | "ML-DSA-65 not checked" | "ML-DSA-87 not checked";
const pqFailed = (f: SignatureFailure | null): boolean => f === "ML-DSA-65" || f === "ML-DSA-87";
const pqUnchecked = (f: SignatureFailure | null): boolean => f === "ML-DSA-65 not checked" || f === "ML-DSA-87 not checked";

/**
 * Which of a checkpoint's signatures does not verify (Ed25519 first), "ML-DSA-65 not checked" (or -87) when a hybrid
 * checkpoint's Ed25519 half verifies and the ML-DSA code is not here, or null when every one it carries verifies.
 */
export function signatureFailure(cp: Checkpoint, skipPq = false): SignatureFailure | null {
  const msg = jcs(bodyOf(cp) as unknown as Json);
  try {
    if (!edVerify(null, Buffer.from(msg, "utf8"), publicKeyObject(cp.public_key), Buffer.from(cp.sig, "base64url"))) return "Ed25519";
  } catch {
    return "Ed25519";
  }
  const level = levelOfScheme(cp.sig_scheme);
  if (level === null || skipPq) return null;
  const pq = cp.pq_public_key && cp.pq_sig ? pqVerify("checkpoint", msg, cp.pq_sig, cp.pq_public_key, level) : false;
  return pq === true ? null : pq === "unavailable" ? `ML-DSA-${level} not checked` : `ML-DSA-${level}`;
}

/** Whether every signature a checkpoint carries verifies: Ed25519, and ML-DSA-65 too on a hybrid one (checked, not assumed). */
export function signatureValid(cp: Checkpoint): boolean {
  return signatureFailure(cp) === null;
}

/**
 * A money row's intent: written by the process that records the row, signed, before the row is committed. A crash
 * between the commit and the next checkpoint (a SIGKILL) then leaves a money row no checkpoint covers but that the key
 * holder announced, which is told apart from one appended by someone else, who cannot sign one. An intent whose row was
 * never committed (rolled back, or the crash came first) excuses nothing: it names that row's exact hash.
 */
export interface IntentBody {
  v: typeof INTENT_SCHEMA; seq: number; row_hash: string; ts: string; key_id: string; public_key: string;
  /** A hybrid intent (since 4 Dec): Ed25519 and ML-DSA-65 (or ML-DSA-87) both sign this body (absent: Ed25519 alone, as before). */
  sig_scheme?: HybridScheme;
  /** A hybrid intent's raw ML-DSA-65 public key, base64url: the chain's, as its checkpoints carry it. */
  pq_public_key?: string;
}
export interface Intent extends IntentBody {
  sig: string;
  /** A hybrid intent's ML-DSA-65 signature over the same body (context purser.checkpoint-intent/v1), base64url. */
  pq_sig?: string;
}

export const INTENT_SCHEMA = "purser.checkpoint-intent/v1";

export const intentKey = (seq: number, rowHash: string) => `${seq}:${rowHash}`;

/** Ed25519 over the intent's canonical JSON; with `pq`, the body names its hybrid suite and ML-DSA (its level) signs it too. */
export function signIntent(body: IntentBody, key: KeyObject, pq?: PqSigner): Intent {
  const b: IntentBody = pq ? { ...body, sig_scheme: HYBRID_SCHEMES[levelOf(pq)], pq_public_key: pq.publicKey } : body;
  const msg = jcs(b as unknown as Json);
  return { ...b, sig: edSign(null, Buffer.from(msg, "utf8"), key).toString("base64url"), ...(pq ? { pq_sig: pqSign("intent", msg, pq) } : {}) };
}

/** As signatureFailure, for a money row's intent. */
export function intentSignatureFailure(i: Intent, skipPq = false): SignatureFailure | null {
  const { sig, pq_sig: _pq, ...body } = i;
  const msg = jcs(body as unknown as Json);
  try {
    if (!edVerify(null, Buffer.from(msg, "utf8"), publicKeyObject(i.public_key), Buffer.from(sig, "base64url"))) return "Ed25519";
  } catch {
    return "Ed25519";
  }
  const level = levelOfScheme(i.sig_scheme);
  if (level === null || skipPq) return null;
  const pq = i.pq_public_key && i.pq_sig ? pqVerify("intent", msg, i.pq_sig, i.pq_public_key, level) : false;
  return pq === true ? null : pq === "unavailable" ? `ML-DSA-${level} not checked` : `ML-DSA-${level}`;
}

/**
 * A checkpoint's or an intent's hybrid fields: all three or none, sig_scheme one of the two suites (an unknown suite is
 * refused), and the ML-DSA key and signature of exactly that suite's sizes (an ML-DSA-87 leg with an ML-DSA-65 key is refused).
 */
function hybridFieldsProblem(c: Record<string, unknown>): string | null {
  const has = [c.sig_scheme, c.pq_public_key, c.pq_sig].filter((x) => x !== undefined).length;
  if (has === 0) return null;
  const suites = Object.values(HYBRID_SCHEMES).join(" or ");
  if (c.sig_scheme === undefined) return `pq_public_key and pq_sig need sig_scheme ${suites}`;
  const level = levelOfScheme(c.sig_scheme);
  if (level === null) return `sig_scheme ${JSON.stringify(String(c.sig_scheme).slice(0, 60))} is not a suite this code knows (${suites})`;
  if (has !== 3) return `sig_scheme ${String(c.sig_scheme)} needs pq_public_key and pq_sig`;
  if (!isMlDsaPublicKey(c.pq_public_key, level)) {
    const other = mlDsaKeyLevel(c.pq_public_key);
    return other !== null ? `pq_public_key is an ML-DSA-${other} key, but sig_scheme ${String(c.sig_scheme)} is ML-DSA-${level}` : `pq_public_key is not a raw ML-DSA-${level} key`;
  }
  if (!isMlDsaSignature(c.pq_sig, level)) return `pq_sig is not an ML-DSA-${level} signature`;
  return null;
}

function parseIntent(c: Record<string, unknown>): Intent | string {
  const extra = Object.keys(c).filter((k) => !["v", "seq", "row_hash", "ts", "key_id", "public_key", "sig", "sig_scheme", "pq_public_key", "pq_sig"].includes(k));
  if (extra.length) return `unknown field(s) ${extra.join(", ")}`;
  if (!Number.isInteger(c.seq) || (c.seq as number) < 1) return "seq is not a positive integer";
  if (typeof c.row_hash !== "string" || !HEX64.test(c.row_hash)) return "row_hash is not a SHA-256 hex digest";
  if (typeof c.ts !== "string" || Number.isNaN(Date.parse(c.ts))) return "ts is not a time";
  if (typeof c.public_key !== "string" || !B64URL_32.test(c.public_key)) return "public_key is not a raw Ed25519 key";
  if (typeof c.key_id !== "string" || c.key_id !== keyIdOf(c.public_key)) return "key_id does not match public_key";
  if (typeof c.sig !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(c.sig)) return "sig is not an Ed25519 signature";
  return hybridFieldsProblem(c) ?? (c as unknown as Intent);
}

export const isIntent = (x: Checkpoint | Intent): x is Intent => x.v === INTENT_SCHEMA;

/** One line of the checkpoint file (a checkpoint or a money row's intent), or why it is neither. */
export function parseCheckpoint(line: string): Checkpoint | Intent | string {
  let o: unknown;
  try { o = JSON.parse(line); } catch { return "not JSON"; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return "not an object";
  const c = o as Record<string, unknown>;
  if (c.v === INTENT_SCHEMA) return parseIntent(c);
  const allowed = new Set(["v", "n", "entries", "head", "ts", "key_id", "public_key", "prev", "rotate_to", "sig", "sig_scheme", "pq_public_key", "pq_sig"]);
  const extra = Object.keys(c).filter((k) => !allowed.has(k));
  if (extra.length) return `unknown field(s) ${extra.join(", ")}`;
  if (c.v !== CHECKPOINT_SCHEMA) return `schema is not ${CHECKPOINT_SCHEMA}`;
  if (!Number.isInteger(c.n) || (c.n as number) < 1) return "n is not a positive integer";
  if (!Number.isInteger(c.entries) || (c.entries as number) < 0) return "entries is not a count";
  if (typeof c.head !== "string" || !HEX64.test(c.head)) return "head is not a SHA-256 hex digest";
  if (typeof c.prev !== "string" || !HEX64.test(c.prev)) return "prev is not a SHA-256 hex digest";
  if (typeof c.ts !== "string" || Number.isNaN(Date.parse(c.ts))) return "ts is not a time";
  if (typeof c.public_key !== "string" || !B64URL_32.test(c.public_key)) return "public_key is not a raw Ed25519 key";
  if (typeof c.key_id !== "string" || !KEY_ID.test(c.key_id) || c.key_id !== keyIdOf(c.public_key)) return "key_id does not match public_key";
  if (typeof c.sig !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(c.sig)) return "sig is not an Ed25519 signature";
  const hybrid = hybridFieldsProblem(c);
  if (hybrid) return hybrid;
  if (c.rotate_to !== undefined) {
    const r = c.rotate_to as Record<string, unknown> | null;
    const keys = r && typeof r === "object" ? Object.keys(r) : [];
    if (!r || typeof r !== "object" || typeof r.public_key !== "string" || !B64URL_32.test(r.public_key) || r.key_id !== keyIdOf(r.public_key)
      || keys.some((k) => !["key_id", "public_key", "pq_public_key"].includes(k)) || (r.pq_public_key !== undefined && mlDsaKeyLevel(r.pq_public_key) === null)) return "rotate_to is not {key_id, public_key}";
    if (r.public_key === c.public_key) return "rotate_to names the key that signs it";
    const level = levelOfScheme(c.sig_scheme);
    if (level !== null && r.pq_public_key === undefined) return `a hybrid checkpoint's rotate_to names the new ML-DSA-${level} key (pq_public_key)`;
    if (level === null && r.pq_public_key !== undefined) return "rotate_to names an ML-DSA key, but the checkpoint is signed with Ed25519 alone";
    // A rotation keeps the chain's suite: the new ML-DSA key is of the same level (a step down would be a downgrade).
    if (level !== null && !isMlDsaPublicKey(r.pq_public_key, level)) return `rotate_to names an ML-DSA-${mlDsaKeyLevel(r.pq_public_key)} key, but the checkpoint is ML-DSA-${level}: a rotation keeps the chain's suite`;
  }
  return c as unknown as Checkpoint;
}

/** Never a silent pass: hybrid checkpoints and intents whose ML-DSA-65 half was not checked here, as a problem. */
export function pqNotChecked(st: ChainState): Problem | null {
  const ns = st.pqUnchecked, is = st.pqUncheckedIntents;
  if (!ns.length && !is.length) return null;
  const list = (xs: number[]) => (xs.length > 3 ? `${xs[0]}..${xs[xs.length - 1]}` : xs.join(", "));
  const what = [ns.length ? `${ns.length} hybrid checkpoint(s) (${list(ns)})` : "", is.length ? `${is.length} hybrid intent(s) (row ${list(is)})` : ""].filter(Boolean).join(" and ");
  return { code: "pq_not_checked", ...(ns.length ? { n: ns[0] } : { seq: is[0] }), detail: `the ML-DSA half of ${what} was NOT checked: ${PQ_LIBRARY} is not installed here; only their Ed25519 half verified. Install it (npm ci) and verify again` };
}

/** Where the walk over the checkpoints stands: what the next one must link to and who may sign it. */
export interface ChainState {
  count: number;
  prevId: string;
  entries: number;
  /** The key that may sign the next checkpoint (null before the first). */
  active: string | null;
  retired: string[];
  /** Whether a checkpoint so far is signed by a pinned key. */
  trustedSeen: boolean;
  ids: string[];
  latest: Checkpoint | null;
  /** Intents before the first checkpoint: valid only if the first checkpoint's key signed them. */
  early: { key: string; intent: string }[];
  /** The chain's ML-DSA key once a checkpoint or an intent was hybrid: every line after must be hybrid under it. */
  pqActive: string | null;
  /**
   * The highest suite a line of the chain has had (absent in a state from before 4 Dec: read from pqActive's size). A
   * line of a lower rank after it is a downgrade: Ed25519 alone after a hybrid line, ML-DSA-65 after ML-DSA-87.
   */
  rank?: SigScheme;
  /** The first hybrid checkpoint's number. */
  hybridFrom: number | null;
  /** The row of the first hybrid intent (since 4 Dec). */
  hybridIntentFrom: number | null;
  /** The good checkpoints by scheme. */
  schemes: Record<SigScheme, number>;
  /** The good intents by scheme: Ed25519 only (written before 4 Dec) and hybrid. */
  intentSchemes: Record<SigScheme, number>;
  /** Hybrid checkpoints whose ML-DSA-65 half could not be checked here (the library is not installed). */
  pqUnchecked: number[];
  /** The rows of hybrid intents whose ML-DSA-65 half could not be checked here. */
  pqUncheckedIntents: number[];
}

// prevId is the genesis hash (GENESIS), spelled out: log.ts imports this module (through the checkpointer) before
// its own constants exist, so nothing from it may be read while this module loads.
export const EMPTY_CHAIN: ChainState = {
  count: 0, prevId: "0".repeat(64), entries: 0, active: null, retired: [], trustedSeen: false, ids: [], latest: null, early: [],
  pqActive: null, rank: ED25519_ONLY, hybridFrom: null, hybridIntentFrom: null,
  schemes: { "ed25519": 0, "ed25519+ml-dsa-65": 0, "ed25519+ml-dsa-87": 0 }, intentSchemes: { "ed25519": 0, "ed25519+ml-dsa-65": 0, "ed25519+ml-dsa-87": 0 },
  pqUnchecked: [], pqUncheckedIntents: [],
};

/** Pinned keys split by kind: Ed25519 (32 bytes) and ML-DSA (ML-DSA-65: 1952; ML-DSA-87: 2592). */
export function splitTrusted(trusted: string[]): { ed: string[]; pq: string[] } {
  return { ed: trusted.filter((k) => mlDsaKeyLevel(k) === null), pq: trusted.filter((k) => mlDsaKeyLevel(k) !== null) };
}

/** The chain's rank so far: what the state says, or (a state from before 4 Dec) its ML-DSA key's suite. */
const rankOf = (st: ChainState): SigScheme => st.rank ?? (st.pqActive === null ? ED25519_ONLY : HYBRID_SCHEMES[mlDsaKeyLevel(st.pqActive) ?? 65]);

export interface Walk { state: ChainState; good: Checkpoint[]; intents: string[]; problem: Problem | null }

/**
 * Walks the checkpoint file's lines on from a state (EMPTY_CHAIN for the whole file). Stops at the first problem:
 * nothing after a broken line can be trusted. Returns the state after the last good checkpoint, the checkpoints that
 * were good and the intents (intentKey) that were: each signed by the key in force where it stands in the file.
 */
export interface WalkOptions {
  /**
   * A checkpoint this host signed or verified before (its number and id, kept outside the store: Purser Cloud's anchor
   * in D1, or this process's memory). The ML-DSA-65 signatures of the lines up to it are not verified again (a few
   * milliseconds each, at every start of a Durable Object): those lines are pinned by the hash links up to its id, which
   * is checked here, and a store that does not reach it, or reaches another one, stops the walk (replay). Ed25519 is
   * verified on every line regardless.
   */
  pqCheckedThrough?: { n: number; id: string } | null;
}

export function walkCheckpoints(lines: (Checkpoint | Intent | string)[], trusted: string[], from: ChainState = EMPTY_CHAIN, o: WalkOptions = {}): Walk {
  const through = o.pqCheckedThrough && o.pqCheckedThrough.n > from.count ? o.pqCheckedThrough : null;
  let skipped = false;
  const st: ChainState = {
    ...from, retired: [...from.retired], ids: [...from.ids], early: [...from.early], schemes: { ...from.schemes }, intentSchemes: { ...from.intentSchemes },
    pqUnchecked: [...from.pqUnchecked], pqUncheckedIntents: [...from.pqUncheckedIntents],
  };
  // Hybrid intents under the anchor whose ML-DSA-65 half was not verified on the way: checked at the end, those that
  // could still excuse a row (one after the latest checkpoint), never taken on trust.
  const deferred: Intent[] = [];
  st.rank = rankOf(st);
  const hybridSince = () => (st.hybridFrom !== null ? `at checkpoint ${st.hybridFrom}` : `with the intent for row ${st.hybridIntentFrom}`);
  const rankWords = () => (st.rank === ED25519_ONLY ? "Ed25519 alone" : `Ed25519 + ${pqName(st.rank!)}`);
  /** Why a line's suite may not stand here: off the crypto-agility list, or a step down from the chain's rank. */
  const suiteProblem = (scheme: SigScheme, where: { n?: number; seq?: number }, what: string): Problem | null => {
    const off = cryptoRefusal("record-suite", scheme);
    if (off) return { code: "scheme_disabled", ...where, detail: `${what} is signed with ${scheme}: ${off}` };
    if (schemeRank(scheme) < schemeRank(st.rank!)) {
      return {
        code: "downgrade", ...where,
        detail: scheme === ED25519_ONLY
          ? `${what} is signed with Ed25519 alone, but the chain went hybrid (${rankWords()}) ${hybridSince()}: an Ed25519-only line cannot follow it (a forger who can break Ed25519 would write exactly this${where.seq !== undefined ? " to excuse a forged money row" : ""})`
          : `${what} is signed with Ed25519 + ${pqName(scheme)}, but the chain has had ${rankWords()} lines ${hybridSince()}: a lower security level cannot follow a higher one`,
      };
    }
    return null;
  };
  const pins = splitTrusted(trusted);
  const good: Checkpoint[] = [];
  const intents: string[] = [];
  const stop = (problem: Problem): Walk => ({ state: st, good, intents, problem });
  for (const cp of lines) {
    const at = st.count + 1;
    if (typeof cp === "string") return stop({ code: "malformed", n: at, detail: `a line after checkpoint ${st.count}: ${cp}` });
    if (isIntent(cp)) {
      const scheme = schemeOf(cp);
      const hybridIntent = scheme !== ED25519_ONLY;
      // ML-DSA is verified at the end for an intent under the anchor (deferred), here for every other.
      const skipPq = through !== null && st.count < through.n;
      const failed = intentSignatureFailure(cp, skipPq);
      if (failed === "Ed25519") return stop({ code: "bad_signature", seq: cp.seq, detail: `the intent for row ${cp.seq} does not verify under key ${cp.key_id}: the line was forged or changed` });
      const suite = suiteProblem(scheme, { seq: cp.seq }, `the intent for row ${cp.seq}`);
      if (suite) return stop(suite);
      if (hybridIntent && st.pqActive !== null && cp.pq_public_key !== st.pqActive) {
        return stop({ code: "unknown_key", seq: cp.seq, detail: `the intent for row ${cp.seq} carries ${pqName(scheme)} key ${pqKeyIdOf(cp.pq_public_key!)}, which no checkpoint introduced; ${pqName(st.rank!)} key ${pqKeyIdOf(st.pqActive)} signs now` });
      }
      if (pqFailed(failed)) return stop({ code: "bad_signature", seq: cp.seq, detail: `the intent for row ${cp.seq}: its ${pqName(scheme)} signature does not verify under ${pqName(scheme)} key ${pqKeyIdOf(cp.pq_public_key!)}: the line was forged or changed (its Ed25519 signature alone is not enough for a hybrid intent)` });
      if (pqUnchecked(failed)) st.pqUncheckedIntents.push(cp.seq);
      if (hybridIntent && skipPq) deferred.push(cp);
      if (hybridIntent && st.pqActive === null) { st.pqActive = cp.pq_public_key!; st.hybridIntentFrom ??= cp.seq; }
      if (schemeRank(scheme) > schemeRank(st.rank!)) st.rank = scheme;
      st.intentSchemes[scheme] = (st.intentSchemes[scheme] ?? 0) + 1;
      if (st.active === null) st.early.push({ key: cp.public_key, intent: intentKey(cp.seq, cp.row_hash) });
      else if (cp.public_key === st.active) intents.push(intentKey(cp.seq, cp.row_hash));
      else return stop(st.retired.includes(cp.public_key)
        ? { code: "rotated_out_key", seq: cp.seq, detail: `the intent for row ${cp.seq} is signed by key ${cp.key_id}, rotated out earlier` }
        : { code: "unknown_key", seq: cp.seq, detail: `the intent for row ${cp.seq} is signed by key ${cp.key_id}, which no checkpoint introduced` });
      continue;
    }
    const id = checkpointId(cp);
    if (cp.n <= st.count || st.ids.includes(id)) {
      return stop({ code: "replay", n: cp.n, detail: `checkpoint ${cp.n} comes after checkpoint ${st.count}: an old checkpoint presented again as the latest` });
    }
    if (cp.n !== at) return stop({ code: "broken_link", n: cp.n, detail: `checkpoint ${cp.n} follows checkpoint ${st.count}: a checkpoint is missing` });
    if (cp.prev !== st.prevId) return stop({ code: "broken_link", n: cp.n, detail: `checkpoint ${cp.n} does not link to checkpoint ${st.count} (prev ${cp.prev.slice(0, 12)}…)` });
    if (st.active !== null && cp.public_key !== st.active) {
      return stop(st.retired.includes(cp.public_key)
        ? { code: "rotated_out_key", n: cp.n, detail: `checkpoint ${cp.n} is signed by key ${cp.key_id}, rotated out earlier; key ${keyIdOf(st.active)} signs now` }
        : { code: "unknown_key", n: cp.n, detail: `checkpoint ${cp.n} is signed by key ${cp.key_id}, which no checkpoint introduced; key ${keyIdOf(st.active)} signs now` });
    }
    const scheme = schemeOf(cp);
    const hybrid = scheme !== ED25519_ONLY;
    const suite = suiteProblem(scheme, { n: cp.n }, `checkpoint ${cp.n}`);
    if (suite) return stop(suite);
    if (hybrid && st.pqActive !== null && cp.pq_public_key !== st.pqActive) {
      return stop({ code: "unknown_key", n: cp.n, detail: `checkpoint ${cp.n} carries ${pqName(scheme)} key ${pqKeyIdOf(cp.pq_public_key!)}, which no checkpoint introduced; ${pqName(st.rank!)} key ${pqKeyIdOf(st.pqActive)} signs now` });
    }
    const skip = through !== null && cp.n <= through.n;
    if (skip && cp.n === through.n && id !== through.id) return stop({ code: "replay", n: cp.n, detail: `checkpoint ${cp.n} is not the one signed and kept before (${through.id.slice(0, 12)}…): the store was replaced` });
    skipped ||= skip && hybrid;
    const failed = signatureFailure(cp, skip);
    if (failed === "Ed25519") return stop({ code: "bad_signature", n: cp.n, detail: `checkpoint ${cp.n}'s signature does not verify under key ${cp.key_id}: the line was forged or changed` });
    if (pqUnchecked(failed)) st.pqUnchecked.push(cp.n);
    else if (failed) return stop({ code: "bad_signature", n: cp.n, detail: `checkpoint ${cp.n}'s ${pqName(scheme)} signature does not verify under ${pqName(scheme)} key ${pqKeyIdOf(cp.pq_public_key!)}: the line was forged or changed (its Ed25519 signature alone is not enough for a hybrid checkpoint)` });
    if (cp.entries < st.entries) return stop({ code: "rollback", n: cp.n, detail: `checkpoint ${cp.n} covers ${cp.entries} rows; checkpoint ${st.count} already covered ${st.entries}` });
    if (cp.entries === 0 && cp.head !== GENESIS) return stop({ code: "malformed", n: cp.n, detail: `checkpoint ${cp.n} covers no rows but its head is not the genesis hash` });
    if (st.active === null) {
      const stranger = st.early.find((e) => e.key !== cp.public_key);
      if (stranger) return stop({ code: "unknown_key", detail: `an intent before the first checkpoint is signed by key ${keyIdOf(stranger.key)}, not the first checkpoint's ${cp.key_id}` });
      intents.push(...st.early.map((e) => e.intent));
      st.early = [];
    }
    // A pinned ML-DSA-65 key asks for a hybrid checkpoint that carries it, signed by a pinned Ed25519 key.
    if (pins.ed.includes(cp.public_key) && (!pins.pq.length || (hybrid && pins.pq.includes(cp.pq_public_key!)))) st.trustedSeen = true;
    st.schemes[scheme] = (st.schemes[scheme] ?? 0) + 1;
    if (schemeRank(scheme) > schemeRank(st.rank!)) st.rank = scheme;
    if (hybrid) { st.hybridFrom ??= cp.n; st.pqActive = cp.rotate_to?.pq_public_key ?? cp.pq_public_key!; }
    if (cp.rotate_to) { st.retired.push(cp.public_key); st.active = cp.rotate_to.public_key; } else st.active = cp.public_key;
    st.count = cp.n; st.prevId = id; st.entries = cp.entries; st.ids.push(id); st.latest = cp;
    good.push(cp);
  }
  if (skipped && through && st.count < through.n) return stop({ code: "replay", n: through.n, detail: `the checkpoints end at checkpoint ${st.count}, but checkpoint ${through.n} was signed and kept before: the store was cut back` });
  // A deferred intent for a row the latest checkpoint covers excuses nothing (only rows after it are looked up); one for
  // a row after it is verified now. Written by Purser, there is none: a checkpoint follows each intent.
  for (const i of deferred) {
    if (i.seq <= st.entries) continue;
    const failed = intentSignatureFailure(i);
    if (pqUnchecked(failed)) st.pqUncheckedIntents.push(i.seq);
    else if (failed) return stop({ code: "bad_signature", seq: i.seq, detail: `the intent for row ${i.seq}: its ${pqName(schemeOf(i))} signature does not verify under ${pqName(schemeOf(i))} key ${pqKeyIdOf(i.pq_public_key!)}: the line was forged or changed (its Ed25519 signature alone is not enough for a hybrid intent)` });
  }
  return { state: st, good, intents, problem: null };
}

/** The lines of a checkpoint file. A blank or cut-off line is kept, so it is reported as malformed, never skipped. */
export function splitCheckpointFile(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** A copy of the checkpoint file kept earlier (or the latest checkpoint seen): each of its checkpoints must still be there, the same. */
export function checkKnown(ids: string[], known: { n: number; id: string }[]): Problem | null {
  for (const k of known) {
    if (ids.length < k.n) return { code: "replay", n: k.n, detail: `the checkpoint file ends at checkpoint ${ids.length}, but checkpoint ${k.n} was seen before: the file was cut back to an old checkpoint` };
    if (ids[k.n - 1] !== k.id) return { code: "replay", n: k.n, detail: `checkpoint ${k.n} is not the one seen before: the file was replaced` };
  }
  return null;
}

/** The ledger as the checks need it: the hash of a row, and the rows after a point. */
export interface LedgerView {
  /** The highest seq, 0 when empty. */
  last(): number;
  rowHash(seq: number): string | null;
  after(seq: number): AuditRowStored[];
}

export function rowsView(rows: AuditRowStored[]): LedgerView {
  const bySeq = new Map(rows.map((r) => [r.seq, r]));
  return {
    last: () => rows.reduce((m, r) => Math.max(m, r.seq), 0),
    rowHash: (seq) => bySeq.get(seq)?.row_hash ?? null,
    after: (seq) => rows.filter((r) => r.seq > seq).sort((a, b) => a.seq - b.seq),
  };
}

export interface LedgerCheckOptions {
  /** Money rows after the latest checkpoint that the key holder announced (intentKey of each valid intent). */
  intents?: Set<string>;
  /** A money row after the latest checkpoint that is still allowed (this process wrote it and checkpoints it next). */
  exempt?: (row: AuditRowStored) => boolean;
  /** With real clocks: a row may stay uncovered this long at most, and none may predate the latest checkpoint. */
  maxTailAgeMs?: number;
  now?: Date;
}

/** Clock skew allowed between the ledger's writer and the checkpoint's signer before a row counts as backdated. */
export const BACKDATE_SKEW_MS = 60_000;

/**
 * The ledger against the checkpoints already walked: every checkpoint's head is still the row it signed, the rows run
 * on from the latest one, and nothing after it is a money row no checkpoint covers. The rows' own hashes are checked
 * by verifyAuditRows / auditChainRefusal; run that too (verifyCheckpointedLedger does).
 */
export function checkLedger(view: LedgerView, cps: Checkpoint[], o: LedgerCheckOptions = {}): Problem[] {
  const latest = cps[cps.length - 1];
  if (!latest) return [];
  const last = view.last();
  if (last < latest.entries) return [{ code: "truncated", n: latest.n, seq: last, detail: `the ledger has ${last} rows; checkpoint ${latest.n} covers ${latest.entries}: rows were cut off the end` }];
  for (const cp of cps) {
    const h = cp.entries === 0 ? GENESIS : view.rowHash(cp.entries);
    if (h === null) return [{ code: "truncated", n: cp.n, seq: cp.entries, detail: `row ${cp.entries}, which checkpoint ${cp.n} covers, is gone` }];
    if (h !== cp.head) return [{ code: "rewritten", n: cp.n, seq: cp.entries, detail: `row ${cp.entries} has hash ${h.slice(0, 12)}…; checkpoint ${cp.n} signed ${cp.head.slice(0, 12)}…: the history up to it was rewritten` }];
  }
  const tail = view.after(latest.entries);
  const linked = verifyAuditRowsFrom(tail, { seq: latest.entries, head: latest.head });
  if (!linked.ok) return [{ code: "chain_broken", seq: linked.seq, detail: `row ${linked.seq} after checkpoint ${latest.n}: ${linked.reason}` }];
  const problems: Problem[] = [];
  const money = tail.filter((r) => MONEY_EVENTS.has(r.event) && !o.intents?.has(intentKey(r.seq, r.row_hash)) && !(o.exempt?.(r) ?? false));
  if (money.length) {
    problems.push({ code: "uncovered_money", n: latest.n, seq: money[0]!.seq, detail: `${money.length} money row(s) after checkpoint ${latest.n} that no checkpoint covers and no signed intent announced (first: row ${money[0]!.seq}, ${money[0]!.event}): appended outside Purser's code` });
  }
  if (o.maxTailAgeMs !== undefined && tail.length) {
    const now = (o.now ?? new Date()).getTime();
    const cpAt = Date.parse(latest.ts);
    const old = tail.find((r) => now - Date.parse(r.ts) > o.maxTailAgeMs!);
    const backdated = tail.find((r) => Date.parse(r.ts) < cpAt - BACKDATE_SKEW_MS);
    if (backdated) problems.push({ code: "stale_tail", n: latest.n, seq: backdated.seq, detail: `row ${backdated.seq} is dated ${backdated.ts}, before checkpoint ${latest.n} (${latest.ts}) that does not cover it: appended later and backdated` });
    else if (old) problems.push({ code: "stale_tail", n: latest.n, seq: old.seq, detail: `row ${old.seq} (${old.ts}) has gone uncovered longer than the checkpoint schedule allows: the checkpoints stopped, or it was appended past them` });
  }
  return problems;
}

export interface VerifyInput {
  rows: AuditRowStored[];
  /** The checkpoint file's text. */
  checkpoints: string;
  /** Pinned public keys (base64url raw): at least one checkpoint must be signed by one of them. */
  trusted: string[];
  /** A copy of the checkpoint file kept earlier: it must still be a prefix of this one. */
  known?: string;
  maxTailAgeMs?: number;
  now?: Date;
}

export interface VerifyResult {
  ok: boolean; problems: Problem[]; latest: Checkpoint | null; checkpoints: number; rows: number; keys: string[];
  /** The good checkpoints by scheme: Ed25519 only (signed before hybrid signatures) and Ed25519 + ML-DSA-65. */
  schemes: Record<SigScheme, number>;
  /** The first hybrid checkpoint's number, or null when none is. */
  hybridFrom: number | null;
  /** The good intents by scheme: Ed25519 only (written before 4 Dec) and Ed25519 + ML-DSA-65. */
  intentSchemes: Record<SigScheme, number>;
  /** P03-017: how many rows each assurance label holds (assuranceOf over the good checkpoints). */
  assurance: Record<"post-quantum" | "classical-only" | "uncovered", number>;
}

/** The whole check, offline: the chain's own hashes, the checkpoint file, and the one against the other. */
export function verifyCheckpointedLedger(input: VerifyInput): VerifyResult {
  const problems: Problem[] = [];
  const sorted = [...input.rows].sort((a, b) => a.seq - b.seq);
  const chain = verifyAuditRowsFrom(sorted, { seq: 0, head: GENESIS });
  if (!chain.ok) problems.push({ code: "chain_broken", seq: chain.seq, detail: `row ${chain.seq}: ${chain.reason}` });
  const lines = splitCheckpointFile(input.checkpoints);
  const walk = walkCheckpoints(lines.map(parseCheckpoint), input.trusted);
  if (walk.problem) problems.push(walk.problem);
  if (!lines.length) problems.push({ code: "no_checkpoint", detail: "there is no checkpoint" });
  else if (walk.good.length && !walk.state.trustedSeen) {
    const pins = splitTrusted(input.trusted);
    problems.push({ code: "untrusted", detail: `no checkpoint is signed by a pinned key (signed by ${[...new Set(walk.good.map((c) => c.key_id))].join(", ")}; pinned ${pins.ed.map(keyIdOf).join(", ") || "none"})`
      + (pins.pq.length ? `; ML-DSA-65 key ${pins.pq.map(pqKeyIdOf).join(", ")} is pinned, and no hybrid checkpoint signed by a pinned Ed25519 key carries it` : "") });
  }
  if (input.known !== undefined) {
    const known = splitCheckpointFile(input.known).map(parseCheckpoint).filter((c): c is Checkpoint => typeof c !== "string" && !isIntent(c)).map((c) => ({ n: c.n, id: checkpointId(c) }));
    const k = checkKnown(walk.state.ids, known);
    if (k) problems.push(k);
  }
  problems.push(...checkLedger(rowsView(sorted), walk.good, { intents: new Set(walk.intents), maxTailAgeMs: input.maxTailAgeMs, now: input.now }));
  const unchecked = pqNotChecked(walk.state);
  if (unchecked) problems.push(unchecked);
  return {
    ok: problems.length === 0, problems, latest: walk.state.latest, checkpoints: walk.good.length, rows: sorted.length, keys: [...new Set(walk.good.map((c) => c.key_id))],
    schemes: walk.state.schemes, hybridFrom: walk.state.hybridFrom, intentSchemes: walk.state.intentSchemes,
    assurance: assuranceCounts(sorted.length, walk.good),
  };
}

/** The rows by assurance label, rows 1..total: whole ranges at once (labels change only at a checkpoint's entries). */
function assuranceCounts(total: number, good: readonly Checkpoint[]): VerifyResult["assurance"] {
  const out = { "post-quantum": 0, "classical-only": 0, uncovered: 0 };
  const bounds = [...new Set([0, ...good.map((c) => Math.min(c.entries, total)), total])].sort((a, b) => a - b);
  for (let i = 1; i < bounds.length; i++) if (bounds[i]! > bounds[i - 1]!) out[assuranceOf(bounds[i]!, good).label] += bounds[i]! - bounds[i - 1]!;
  return out;
}

/**
 * A row's assurance (P03-017): what protects audit row `seq` against a forger, from the checkpoints that cover it (a
 * checkpoint covers rows 1..entries; each row's hash is chained into the head it signs with SHA-256). Post-quantum once
 * a hybrid checkpoint (Ed25519 + ML-DSA) covers it, even a row written before hybrid checkpoints began: that later
 * signature over the head re-anchors the classical-only history. Classical-only when only Ed25519 checkpoints cover it;
 * uncovered when none does. Pure; the caller passes checkpoints whose signatures it has verified.
 */
export function assuranceOf(seq: number, checkpoints: readonly { n: number; entries: number; sig_scheme?: string }[]):
  { label: "post-quantum" | "classical-only" | "uncovered"; checkpoint: number | null; scheme: string | null; note: string } {
  const covering = Number.isInteger(seq) && seq >= 1 ? [...checkpoints].filter((c) => c.entries >= seq).sort((a, b) => a.n - b.n) : [];
  const hybrid = covering.find((c) => isHybridScheme(c.sig_scheme));
  if (hybrid) {
    const earlier = covering[0] && covering[0].n < hybrid.n && !isHybridScheme(covering[0].sig_scheme);
    return { label: "post-quantum", checkpoint: hybrid.n, scheme: hybrid.sig_scheme!, note: earlier ? `written before hybrid checkpoints covered it; re-anchored by hybrid checkpoint ${hybrid.n} over a later head` : `covered by hybrid checkpoint ${hybrid.n}` };
  }
  if (covering.length) return { label: "classical-only", checkpoint: covering[0]!.n, scheme: ED25519_ONLY, note: `covered by Ed25519 checkpoints only (first: ${covering[0]!.n}); a later hybrid checkpoint will re-anchor it` };
  return { label: "uncovered", checkpoint: null, scheme: null, note: "no checkpoint covers this row yet" };
}
