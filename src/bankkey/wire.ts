// The bank-key quorum's bytes on Purser's side (docs/security/bank-key-quorum.md). The notary's side is written apart in
// notary/src/bankKey.ts, as the rest of the notary is (it imports nothing from Purser); test/bank-key-quorum.test.ts holds
// the two to the same bytes, sealing on one side and opening on the other, both ways.
//
// What is sealed, and to whom: one Shamir share of the bank credential (src/crypto/shamir.ts arithmetic, GF(2^8)), twice:
//   at rest   to the notary's own X-Wing key, bound to ("store", company, manifest hash, notary key id, notary KEM key id)
//   released  to the executor's one-use X-Wing key, bound to ("release", company, manifest hash, terms hash, request id,
//             nonce, not-after, notary key id, executor KEM key id)
// Each seal is RFC 9180 HPKE, base mode, one message: KEM X-Wing (0x647a, ML-KEM-768 + X25519), KDF HKDF-SHA256, AEAD
// AES-256-GCM, with the binding as BOTH the HPKE info (so the key itself is derived from it) and the AEAD's additional
// data. A share released for other terms, another request id, another nonce, after its window or to another key does
// not open: the AEAD refuses it, and nothing of the share is learnt.
//
// A share's plaintext is binary, so every copy of it is a byte buffer that is wiped after use (a JavaScript string
// cannot be wiped): "PBKS" ‖ 0x01 ‖ set id (16) ‖ k ‖ n ‖ x ‖ commitment (32) ‖ y (the credential's length). The
// commitment is src/crypto/shamir.ts's (SHA-256, domain-separated, salted with the set id), so a reconstruction from
// the wrong shares is refused, never returned.

import { timingSafeEqual } from "node:crypto";
import { BANK_KEY_FORMAT, canonicalJson, sha256Hex, wipe } from "./format.js";
import { commitmentOf, gfInv, gfMul, splitSecret } from "../crypto/shamir.js";
import { X_WING } from "../crypto/pqenc/kems.js";
import { AEAD_AES_256_GCM, aeadOpen, aeadSeal, hpkeSuiteId, KDF_HKDF_SHA256, KEM_X_WING, keySchedule } from "../crypto/pqenc/hpke.js";
import { secureRandomBytes } from "../crypto/random.js";

export { BANK_KEY_FORMAT, canonicalJson, sha256Hex, wipe };

export const RELEASE_CONTEXT = "purser.bank-key/release/v1";
const SUITE = hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
const enc = new TextEncoder();
const MAGIC = enc.encode("PBKS");
const HEADER = 4 + 1 + 16 + 3 + 32;

export const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
export const unb64u = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));


function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** "purser.bank-key/v1/" ‖ kind ‖ 0x00 ‖ each field as a 4-byte length and its UTF-8: no two field lists give the same bytes. */
export function framed(kind: string, fields: readonly string[]): Uint8Array {
  return concat(enc.encode(`${BANK_KEY_FORMAT}/${kind}`), new Uint8Array([0]), ...fields.flatMap((f) => { const b = enc.encode(f); return [u32(b.length), b]; }));
}

export interface StoreBinding { company: string; manifest_sha256: string; notary_key_id: string; kem_kid: string }
export interface ReleaseBinding { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; not_after: string; notary_key_id: string; executor_kid: string }

export const storeBinding = (b: StoreBinding): Uint8Array => framed("store", [b.company, b.manifest_sha256, b.notary_key_id, b.kem_kid]);
export const releaseBinding = (b: ReleaseBinding): Uint8Array => framed("release-seal", [b.company, b.manifest_sha256, b.terms_sha256, b.request_id, b.nonce, b.not_after, b.notary_key_id, b.executor_kid]);

/** What the executor signs with its pinned identity key, naming the one-use key a share may be sealed to. */
export const executorKeyMessage = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor_kid: string; sent_at: string }): Uint8Array =>
  framed("executor-key", [r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor_kid, r.sent_at]);

/** The release request's wire versions (notary/src/bankKey.ts): v2 is signed with the executor's Ed25519 key alone, v3 with both of its keys. */
export const BANK_KEY_RELEASE_V2 = "purser.bank-key.release/v2";
export const BANK_KEY_RELEASE_V3 = "purser.bank-key.release/v3";
/** The FIPS 204 context of the executor's ML-DSA-65 signature over executorKeyMessageV3. */
export const EXECUTOR_CONTEXT = "purser.bank-key/executor-key/v3";
/**
 * What the executor signs for a v3 request, with BOTH of its pinned identity keys (Ed25519, and ML-DSA-65 under
 * EXECUTOR_CONTEXT): another kind than v2's, carrying the version and the executor's name, so a v2 signature is not one.
 */
export const executorKeyMessageV3 = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor: string; executor_kid: string; sent_at: string }): Uint8Array =>
  framed("executor-key-v3", [BANK_KEY_RELEASE_V3, r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor, r.executor_kid, r.sent_at]);

/** What a notary signs (Ed25519 and ML-DSA-65, context RELEASE_CONTEXT) for every share it releases. */
export const releaseMessage = (r: { company: string; manifest_sha256: string; terms_sha256: string; request_id: string; nonce: string; executor_kid: string; sealed_sha256: string; released_at: string; not_after: string; key_id: string }): Uint8Array =>
  framed("release", [r.company, r.manifest_sha256, r.terms_sha256, r.request_id, r.nonce, r.executor_kid, r.sealed_sha256, r.released_at, r.not_after, r.key_id]);

/** The id of an X-Wing public key, as Purser names a recipient key (purser.pqenc/kid/v1). */
export const kemKid = (pk: Uint8Array): string => sha256Hex(concat(enc.encode("purser.pqenc/kid/v1\nx-wing\n"), pk));

export interface Sealed { enc: string; ct: string }

/** HPKE-seals `plain` to an X-Wing public key, bound to `binding` (info and AAD). `rand`: 64 bytes, tests only. */
export function sealBound(publicKey: Uint8Array, plain: Uint8Array, binding: Uint8Array, rand?: Uint8Array): Sealed {
  const r = rand ?? secureRandomBytes(X_WING.encapRandomBytes);
  const { enc: e, sharedSecret } = X_WING.encap(publicKey, r);
  const ks = keySchedule(SUITE, sharedSecret, binding);
  try {
    return { enc: b64u(e), ct: b64u(aeadSeal(ks.key, ks.baseNonce, binding, plain)) };
  } finally {
    wipe(sharedSecret, ks.key, ks.exporterSecret, rand ? null : r);
  }
}

/** The plaintext of a bound seal, or null: another binding, another key, or tampered bytes all open to nothing. */
export function openBound(secretKey: Uint8Array, publicKey: Uint8Array, s: Sealed, binding: Uint8Array): Uint8Array | null {
  let e: Uint8Array;
  try { e = unb64u(s.enc); } catch { return null; }
  if (e.length !== X_WING.encBytes) return null;
  let ss: Uint8Array;
  try { ss = X_WING.decap(e, secretKey, publicKey); } catch { return null; }
  const ks = keySchedule(SUITE, ss, binding);
  try {
    return aeadOpen(ks.key, ks.baseNonce, binding, unb64u(s.ct));
  } finally {
    wipe(ss, ks.key, ks.exporterSecret);
  }
}

/** A one-use X-Wing key pair (the executor's, per release). */
export function oneUseKem(): { publicKey: Uint8Array; secretKey: Uint8Array; kid: string } {
  const seed = secureRandomBytes(X_WING.seedBytes);
  const { publicKey, secretKey } = X_WING.keygen(seed);
  wipe(seed);
  return { publicKey, secretKey, kid: kemKid(publicKey) };
}

// --- The share, as bytes ------------------------------------------------------------------------------------------------

export interface ShareHeader { setId: string; k: number; n: number; x: number; commitment: string; len: number }

export function encodeShareBytes(h: Omit<ShareHeader, "len">, y: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEADER + y.length);
  out.set(MAGIC, 0);
  out[4] = 1;
  out.set(Buffer.from(h.setId, "hex"), 5);
  out[21] = h.k; out[22] = h.n; out[23] = h.x;
  out.set(Buffer.from(h.commitment, "hex"), 24);
  out.set(y, HEADER);
  return out;
}

/** A share's header (public facts: set, k, n, x, commitment, length), or null when the bytes are not a share. */
export function shareHeader(b: Uint8Array): ShareHeader | null {
  if (b.length <= HEADER || !timingSafeEqual(Buffer.from(b.subarray(0, 4)), Buffer.from(MAGIC)) || b[4] !== 1) return null;
  const [k, n, x] = [b[21]!, b[22]!, b[23]!];
  if (k < 2 || k > n || x < 1 || x > n) return null;
  return { setId: Buffer.from(b.subarray(5, 21)).toString("hex"), k, n, x, commitment: Buffer.from(b.subarray(24, 56)).toString("hex"), len: b.length - HEADER };
}

/**
 * The ceremony's split: the credential into n binary shares, any k of which recover it. Runs where the owner holds the
 * credential (offline), never in the engine; the hex shares splitSecret makes are converted at once.
 */
export function splitCredential(credential: Uint8Array, k: number, n: number): { setId: string; commitment: string; shares: Uint8Array[] } {
  const s = splitSecret(credential, { k, n });
  return { setId: s.setId, commitment: s.commitment, shares: s.shares.map((sh) => encodeShareBytes({ setId: sh.set_id, k: sh.k, n: sh.n, x: sh.x, commitment: sh.commitment }, new Uint8Array(Buffer.from(sh.y, "hex")))) };
}

export class CombineError extends Error {
  constructor(readonly code: "too_few" | "mixed" | "duplicate" | "commitment", message: string) { super(message); this.name = "CombineError"; }
}

/**
 * The credential from k shares of the set the manifest names (set id, commitment, k), checked against its commitment.
 * Every intermediate buffer is wiped; on any refusal nothing is returned and the partial result is wiped too.
 */
export function combineShareBytes(shares: readonly Uint8Array[], expect: { setId: string; commitment: string; k: number }): Uint8Array {
  const hs = shares.map(shareHeader);
  if (hs.some((h) => !h || h.setId !== expect.setId || h.commitment !== expect.commitment || h.k !== expect.k || h.len !== hs[0]!.len)) throw new CombineError("mixed", "a released share is not of the sealed bank key the manifest names");
  const heads = hs as ShareHeader[];
  if (new Set(heads.map((h) => h.x)).size !== heads.length) throw new CombineError("duplicate", "the same share was released twice");
  if (heads.length < expect.k) throw new CombineError("too_few", `${heads.length} share${heads.length === 1 ? "" : "s"} released, ${expect.k} needed: fewer reveal nothing about the key`);
  const use = heads.slice(0, expect.k);
  const xs = use.map((h) => h.x);
  // Lagrange weights at 0 (public: the x-coordinates only).
  const w = xs.map((xi, i) => xs.reduce((acc, xj, j) => (j === i ? acc : gfMul(acc, gfMul(xj, gfInv(xi ^ xj)))), 1));
  const len = use[0]!.len;
  const out = new Uint8Array(len);
  for (let b = 0; b < len; b++) {
    let acc = 0;
    for (let i = 0; i < use.length; i++) acc ^= gfMul(shares[i]![HEADER + b]!, w[i]!);
    out[b] = acc;
  }
  if (commitmentOf(Buffer.from(expect.setId, "hex"), out) !== expect.commitment) {
    wipe(out);
    throw new CombineError("commitment", "the released shares do not rebuild the sealed bank key (its commitment does not match): nothing is used");
  }
  return out;
}

/** The credential's bytes: "airwallex/v1\n" ‖ client id ‖ "\n" ‖ API key. */
export function encodeAirwallexCredential(clientId: string, apiKey: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(clientId) || !/^[A-Za-z0-9_.-]{8,512}$/.test(apiKey)) throw new Error("an Airwallex client id and API key are plain tokens");
  return enc.encode(`airwallex/v1\n${clientId}\n${apiKey}`);
}

/** The two strings an Airwallex login needs. Strings cannot be wiped: they exist only for the one login call. */
export function decodeAirwallexCredential(b: Uint8Array): { clientId: string; apiKey: string } {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(b);
  const m = /^airwallex\/v1\n([A-Za-z0-9_-]{1,128})\n([A-Za-z0-9_.-]{8,512})$/.exec(text);
  if (!m) throw new Error("the rebuilt bank key is not an Airwallex client id and API key");
  return { clientId: m[1]!, apiKey: m[2]! };
}

