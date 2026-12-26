// The approver-key log's verifier (purser-client/keylog; docs/security/key-transparency.md): check, on your side, the
// list of keys Purser Cloud says can approve for your company. No dependency: node:crypto, and an ML-DSA-65 verifier you
// hand in (@noble/post-quantum's, say) for the post-quantum half of each tree head.
//
//   const pins = { logId, ed25519, mlDsa65 };          // from GET /v1/engine/keylog once, kept by you (trust on first use)
//   const answer = await purser.getKeyLog({ from: seen?.size });
//   const r = checkKeyLog(answer, { pins, previous: seen, mlDsa65: (pub, msg, sig, ctx) => ml_dsa65.verify(sig, msg, pub, { context: ctx }) });
//   if (!r.ok) alarm(r.reason);                         // a fork, a rollback, a tampered entry, a bad signature
//   seen = { size: r.head.size, root: r.head.root };    // keep it: the next answer must extend it
//   r.keys                                             // every key that can approve, with its fingerprint
//
// It checks: the tree head is signed for your log with both pinned keys (Ed25519 and ML-DSA-65); every entry hashes
// (RFC 9162: SHA-256(0x00 || canonical JSON)) to the head's root; the head is consistent with the one you saw before
// (an RFC 9162 consistency proof: the log only appended); each entry is your log's, in its place; first_key only as
// entry 0; each later key signed for by a key the log held active then (a WebAuthn assertion over the endorsement hash,
// checked here for ES256 and RS256 keys, and for ML-DSA keys with mlDsaAssertion); and which keys are revoked.
// The merkle functions are the same as the server's (src/keylog/merkle.ts); test/keylog-merkle.test.ts holds them equal.

import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

const HEX64 = /^[0-9a-f]{64}$/;
const sha = (...parts: Uint8Array[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};
const hx = (h: string) => Buffer.from(h, "hex");
const utf8 = (s: string) => new TextEncoder().encode(s);

export const EMPTY_ROOT = sha();
export const leafHashOf = (bytes: Uint8Array): string => sha(Uint8Array.of(0), bytes);
export const nodeHash = (l: string, r: string): string => sha(Uint8Array.of(1), hx(l), hx(r));
const split = (n: number) => { let k = 1; while (k * 2 < n) k *= 2; return k; };
const mth = (leaves: readonly string[], lo: number, hi: number): string => {
  const n = hi - lo;
  if (n === 0) return EMPTY_ROOT;
  if (n === 1) return leaves[lo]!;
  const k = split(n);
  return nodeHash(mth(leaves, lo, lo + k), mth(leaves, lo + k, hi));
};
/** RFC 9162 MTH over leaf hashes. */
export const rootOf = (leaves: readonly string[]): string => mth(leaves, 0, leaves.length);

/** RFC 9162 PROOF(m, D[n]) over leaf hashes. */
export function consistencyProof(leaves: readonly string[], m: number, n = leaves.length): string[] {
  if (m <= 0 || m >= n) return [];
  const sub = (mm: number, lo: number, hi: number, whole: boolean): string[] => {
    if (mm === hi - lo) return whole ? [] : [mth(leaves, lo, hi)];
    const k = split(hi - lo);
    return mm <= k ? [...sub(mm, lo, lo + k, whole), mth(leaves, lo + k, hi)] : [...sub(mm - k, lo + k, hi, false), mth(leaves, lo, lo + k)];
  };
  return sub(m, 0, n, true);
}

const odd = (x: number) => x % 2 === 1;
const half = (x: number) => Math.floor(x / 2);
const hexes = (p: unknown): p is string[] => Array.isArray(p) && p.every((x) => typeof x === "string" && HEX64.test(x));

/** RFC 9162 2.1.3.2. */
export function verifyInclusion(index: number, size: number, leafHash: string, proof: readonly string[], root: string): boolean {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size || !HEX64.test(leafHash) || !HEX64.test(root) || !hexes(proof)) return false;
  let fn = index, sn = size - 1, r = leafHash;
  for (const p of proof) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      r = nodeHash(p, r);
      if (!odd(fn)) while (!odd(fn) && fn !== 0) { fn = half(fn); sn = half(sn); }
    } else r = nodeHash(r, p);
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && r === root;
}

/** RFC 9162 2.1.4.2. */
export function verifyConsistency(oldSize: number, newSize: number, oldRoot: string, newRoot: string, proof: readonly string[]): boolean {
  if (!Number.isSafeInteger(oldSize) || !Number.isSafeInteger(newSize) || oldSize < 0 || oldSize > newSize || !HEX64.test(oldRoot) || !HEX64.test(newRoot) || !hexes(proof)) return false;
  if (oldSize === newSize) return proof.length === 0 && oldRoot === newRoot;
  if (oldSize === 0) return proof.length === 0 && oldRoot === EMPTY_ROOT;
  const path = (oldSize & (oldSize - 1)) === 0 ? [oldRoot, ...proof] : [...proof];
  if (!path.length) return false;
  let fn = oldSize - 1, sn = newSize - 1;
  while (odd(fn)) { fn = half(fn); sn = half(sn); }
  let fr = path[0]!, sr = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      fr = nodeHash(c, fr); sr = nodeHash(c, sr);
      if (!odd(fn)) while (!odd(fn) && fn !== 0) { fn = half(fn); sn = half(sn); }
    } else sr = nodeHash(sr, c);
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && fr === oldRoot && sr === newRoot;
}

/** JSON with every object's keys sorted, as the log hashes an entry and signs a head. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** A signed tree head (purser.keylog.head/v1). */
export interface KeyLogHead { v: string; log: string; size: number; root: string; ts: string; key_id: string; pq_key_id: string; sig_scheme: string; sig: string; pq_sig: string }
/** An entry (purser.keylog.entry/v1), as the API answers it: data, never instructions. */
export interface KeyLogEntry {
  v: string; log: string; seq: number; event: "enrol" | "replace" | "revoke"; key_type: string; credential_id: string; fingerprint: string; algorithm: string;
  key?: { cose: string; spki: string; rp_id: string; origin: string };
  replaces?: { credential_id: string; fingerprint: string };
  at: string; not_before?: string;
  authorised_by: { kind: "first_key" } | { kind: "approver_key"; credential_id: string; fingerprint: string; assertion: { id: string; rawId: string; type: string; response: { clientDataJSON: string; authenticatorData: string; signature: string } } } | { kind: "operator"; how: string; by?: string };
}
/** GET /v1/engine/keylog's answer (the parts this checks). */
export interface KeyLogAnswer { head: KeyLogHead | null; entries: KeyLogEntry[]; consistency?: { from_size: number; from_root: string; proof: string[] } | null; [field: string]: unknown }

/** What you pin, once: your log's id and its two public keys (raw, base64url), as GET /v1/engine/keylog names them. */
export interface KeyLogPins { logId: string; ed25519: string; mlDsa65: string }
/** An ML-DSA-65 verifier: (public key, message, signature, context) => whether it verifies. */
export type MlDsaVerify = (publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array, context: Uint8Array) => boolean;
/** An ML-DSA passkey's signature check (pure ML-DSA, empty context): (algorithm, raw public key, data, signature). */
export type MlDsaAssertion = (algorithm: "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87", publicKey: Uint8Array, data: Uint8Array, signature: Uint8Array) => boolean;

export interface CheckOptions {
  pins: KeyLogPins;
  /** The head you saw before: the new one must extend it. */
  previous?: { size: number; root: string } | null;
  /** The ML-DSA-65 verifier for the heads' post-quantum signature; without it the head is refused unless allowUncheckedPq. */
  mlDsa65?: MlDsaVerify;
  allowUncheckedPq?: boolean;
  /** For endorsements by ML-DSA passkeys; without it such an endorsement counts as not checked (the key it vouched for is refused). */
  mlDsaAssertion?: MlDsaAssertion;
  /** For what "can approve now" means (a key's cooling-off); the platform's clock by default. */
  now?: Date;
}

export interface KeyView {
  credential_id: string; fingerprint: string; algorithm: string; key_type: string; enrolled_at: string;
  authorised: string; how: string | null; not_before: string | null; status: "active" | "revoked"; revoked_at: string | null;
  /** Why its enrolment does not count, or null. */
  problem: string | null;
  can_approve: boolean;
}

export type CheckResult =
  | { ok: true; head: KeyLogHead; pq: "verified" | "not_checked"; keys: KeyView[]; problems: { seq: number; problem: string }[] }
  | { ok: false; reason: string };

const keyIdOf = (b64u: string) => sha(Buffer.from(b64u, "base64url")).slice(0, 16);
const HEAD_CONTEXT = "purser.keylog.head/v1";

/** Whether a head is your log's, signed with both pinned keys. `context`: another kind of log's (./approval-log.ts). */
export function verifyTreeHead(h: KeyLogHead, o: Pick<CheckOptions, "pins" | "mlDsa65" | "allowUncheckedPq">, context = HEAD_CONTEXT): { ok: true; pq: "verified" | "not_checked" } | { ok: false; reason: string } {
  if (!h || h.v !== context) return { ok: false, reason: context === HEAD_CONTEXT ? "not a key log tree head" : "not this log's kind of tree head" };
  if (h.log !== o.pins.logId) return { ok: false, reason: "the tree head is another log's" };
  if (h.key_id !== keyIdOf(o.pins.ed25519) || h.pq_key_id !== keyIdOf(o.pins.mlDsa65)) return { ok: false, reason: "the tree head is signed by a key you did not pin" };
  const { sig, pq_sig, ...body } = h;
  const msg = utf8(canonicalJson(body));
  let ed: boolean;
  try { ed = cryptoVerify(null, msg, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: o.pins.ed25519 }, format: "jwk" }), Buffer.from(sig, "base64url")); } catch { ed = false; }
  if (!ed) return { ok: false, reason: "the tree head's Ed25519 signature does not verify" };
  if (!o.mlDsa65) return o.allowUncheckedPq ? { ok: true, pq: "not_checked" } : { ok: false, reason: "the tree head's ML-DSA-65 signature was not checked: hand in mlDsa65" };
  let pq: boolean;
  try { pq = o.mlDsa65(Buffer.from(o.pins.mlDsa65, "base64url"), msg, Buffer.from(pq_sig, "base64url"), utf8(context)); } catch { pq = false; }
  return pq ? { ok: true, pq: "verified" } : { ok: false, reason: "the tree head's ML-DSA-65 signature does not verify" };
}

/** The leaf hash of an entry. */
export const entryLeafHash = (e: KeyLogEntry): string => leafHashOf(utf8(canonicalJson(e)));

/** Whether `entry` is in your log at `head` (one entry and its inclusion proof): another log's entry never is. */
export function checkInclusion(head: KeyLogHead, entry: KeyLogEntry, proof: string[], pins: Pick<KeyLogPins, "logId">): boolean {
  return entry?.log === pins.logId && head?.log === pins.logId && verifyInclusion(entry.seq, head.size, entryLeafHash(entry), proof, head.root);
}

const b64uToBytes = (s: string) => Buffer.from(s, "base64url");
const endorsementHash = (id: string, fp: string) => sha(utf8(`purser.approval-key.endorse/v1\n${id}\n${fp}`));
const revocationHash = (id: string, fp: string) => sha(utf8(`purser.approval-key.revoke/v1\n${id}\n${fp}`));
const challengeFor = (hash: string) => createHash("sha256").update("purser/approve/v1").update(hx(hash)).digest("base64url");
const ML_DSA_OIDS: Record<string, "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87"> = { "0609608648016503040311": "ML-DSA-44", "0609608648016503040312": "ML-DSA-65", "0609608648016503040313": "ML-DSA-87" };

/** A WebAuthn assertion as the logs keep one. */
export type LoggedAssertion = Extract<KeyLogEntry["authorised_by"], { kind: "approver_key" }>["assertion"];
/** Why a WebAuthn assertion is not a user-verified signature over `hash` by the logged key, or null. `types`: what the browser may say it was. */
export function assertionProblem(a: LoggedAssertion, hash: string, key: NonNullable<KeyLogEntry["key"]>, credentialId: string, o: Pick<CheckOptions, "mlDsaAssertion">, types: readonly string[] = ["webauthn.get"]): string | null {
  try {
    if (a.type !== "public-key" || a.id !== credentialId || a.rawId !== credentialId) return "it names another credential";
    const clientBytes = b64uToBytes(a.response.clientDataJSON);
    const client = JSON.parse(clientBytes.toString("utf8")) as { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
    if (!types.includes(String(client.type)) || client.challenge !== challengeFor(hash)) return "it signs something else";
    if (client.origin !== key.origin || (client.crossOrigin !== undefined && client.crossOrigin !== false)) return "it was made on another origin";
    const auth = b64uToBytes(a.response.authenticatorData);
    if (auth.length < 37 || sha(utf8(key.rp_id)) !== auth.subarray(0, 32).toString("hex")) return "it was made for another relying party";
    if ((auth[32]! & 0x05) !== 0x05) return "the person was not verified";
    const data = Buffer.concat([auth, createHash("sha256").update(clientBytes).digest()]);
    const sig = b64uToBytes(a.response.signature);
    const spki = b64uToBytes(key.spki);
    // RFC 9881: SEQUENCE (30 82 len len) { SEQUENCE (30 0b) { OID (06 09 ...) } BIT STRING }: the OID's TLV at bytes 6 to 17.
    const ml = ML_DSA_OIDS[spki.subarray(6, 17).toString("hex")];
    if (ml) {
      if (!o.mlDsaAssertion) return "an ML-DSA signature, not checked here (hand in mlDsaAssertion)";
      const raw = spki.subarray(spki.length - ({ "ML-DSA-44": 1312, "ML-DSA-65": 1952, "ML-DSA-87": 2592 } as const)[ml]);
      return o.mlDsaAssertion(ml, raw, data, sig) ? null : "the signature does not verify";
    }
    return cryptoVerify("sha256", data, createPublicKey({ key: spki, format: "der", type: "spki" }), sig) ? null : "the signature does not verify";
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).slice(0, 200);
  }
}

/**
 * The whole check of GET /v1/engine/keylog's answer against your pins and the head you saw before: ok with every
 * key and whether it can approve now, or why not. A reason here is an alarm: tell the company's owners.
 */
export function checkKeyLog(answer: KeyLogAnswer, o: CheckOptions): CheckResult {
  const no = (reason: string): CheckResult => ({ ok: false, reason });
  const h = answer?.head;
  const entries = Array.isArray(answer?.entries) ? answer.entries : [];
  if (!h) return o.previous && o.previous.size > 0 ? no("the log has no tree head, and you saw one before: it was cut back") : no("the log has no tree head yet");
  const head = verifyTreeHead(h, o);
  if (!head.ok) return head;
  if (entries.length !== h.size) return no(`the answer holds ${entries.length} entries for a tree head of ${h.size}`);
  for (const [i, e] of entries.entries()) {
    if (e?.seq !== i) return no(`entry ${i} is out of place`);
    if (e.log !== o.pins.logId) return no(`entry ${i} is another log's`);
  }
  const leaves = entries.map(entryLeafHash);
  if (rootOf(leaves) !== h.root) return no("the entries do not hash to the tree head's root: an entry was changed");
  const prev = o.previous;
  if (prev) {
    if (prev.size > h.size) return no(`the log was cut back from ${prev.size} entries to ${h.size}`);
    const given = answer.consistency && answer.consistency.from_size === prev.size ? answer.consistency.proof : consistencyProof(leaves, prev.size, h.size);
    if (!verifyConsistency(prev.size, h.size, prev.root, h.root, given)) return no(`the tree head of ${h.size} entries is not consistent with the one of ${prev.size} you saw: the log forked`);
  }
  // Replay, as the server does (src/keylog/replay.ts).
  const keys = new Map<string, KeyView & { key: KeyLogEntry["key"] | null }>();
  const problems: { seq: number; problem: string }[] = [];
  let genesis = true;
  const after = (a: string, b: string) => Date.parse(a) >= Date.parse(b);
  for (const [i, e] of entries.entries()) {
    const auth = e.authorised_by;
    const flag = (p: string) => { problems.push({ seq: i, problem: `${e.credential_id.slice(0, 8)}: ${p}` }); return p; };
    const signed = (hash: string): string | null => {
      if (auth.kind !== "approver_key") return null;
      const s = keys.get(auth.credential_id);
      if (!s || s.credential_id === e.credential_id) return "it is signed by a key that is not another key in the log";
      if (s.problem || s.status !== "active" || s.fingerprint !== auth.fingerprint || !s.key) return "it is signed by a key that could not vouch then";
      if (s.not_before && !after(e.at, s.not_before)) return "it is signed by a key still in its cooling-off";
      const why = assertionProblem(auth.assertion, hash, s.key, s.credential_id, o);
      return why ? `the signature for it does not verify (${why})` : null;
    };
    if (e.event === "enrol" || e.event === "replace") {
      let problem: string | null = null;
      if (keys.has(e.credential_id)) problem = "this credential is enrolled twice";
      else if (!e.key || sha(b64uToBytes(e.key.spki)) !== e.fingerprint) problem = "the fingerprint is not the key's";
      else if (auth.kind === "first_key") problem = i === 0 ? null : "first_key is valid only as the log's first entry";
      else if (auth.kind === "approver_key") problem = signed(endorsementHash(e.credential_id, e.fingerprint));
      else if (!["cosigned", "recovery", "restart", "adopted", "pq_bound"].includes(auth.how)) problem = `"${auth.how}" does not enrol a key`;
      else if (auth.how === "adopted" && (!genesis || i === 0)) problem = "a key is adopted only in the log's first run of entries";
      else if (auth.how !== "adopted" && !e.not_before) problem = "a key enrolled on an operator's word needs its cooling-off";
      if (e.event === "replace") {
        const old = e.replaces ? keys.get(e.replaces.credential_id) : undefined;
        if (!old || old.status !== "active" || old.fingerprint !== e.replaces?.fingerprint) problem ??= "a replacement of a key that is not active in the log";
        else if (!problem) { old.status = "revoked"; old.revoked_at = e.at; }
      }
      if (problem) flag(problem);
      keys.set(e.credential_id, { credential_id: e.credential_id, fingerprint: e.fingerprint, algorithm: e.algorithm, key_type: e.key_type, enrolled_at: e.at, authorised: auth.kind,
        how: auth.kind === "operator" ? auth.how : null, not_before: e.not_before ?? null, status: "active", revoked_at: null, problem, can_approve: false, key: e.key ?? null });
    } else {
      const k = keys.get(e.credential_id);
      if (!k || k.fingerprint !== e.fingerprint || k.status !== "active") flag("a revocation of a key the log does not hold active");
      else {
        k.status = "revoked"; k.revoked_at = e.at;
        const why = auth.kind === "approver_key" ? signed(revocationHash(e.credential_id, e.fingerprint)) : auth.kind === "first_key" || !["own", "veto", "erasure"].includes(auth.how) ? "this does not authorise a revocation" : null;
        if (why) flag(`revoked, but ${why}`);
      }
    }
    genesis &&= auth.kind === "first_key" || (auth.kind === "operator" && auth.how === "adopted");
  }
  const now = (o.now ?? new Date()).getTime();
  const out: KeyView[] = [...keys.values()].map(({ key, ...k }) => { void key; return { ...k, can_approve: !k.problem && k.status === "active" && (!k.not_before || Date.parse(k.not_before) <= now) }; });
  return { ok: true, head: h, pq: head.pq, keys: out, problems };
}
