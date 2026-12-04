// The browser's half of the hybrid post-quantum approval (passkey + ML-DSA-65), 4 Dec; src/passkey/pqShared.ts says
// what is signed and why. Bundled on its own (scripts/pq-approval-module.ts) and served from Purser Cloud's own origin
// at /assets/pq-approval.mjs, loaded with import() only when a key is enrolled or used, so a page that never needs it
// never runs it and the console's CSP stays as it is (script-src 'self', no CDN). The tests run this very code in Node
// (WebCrypto and getRandomValues as a browser has them).
//
// The seed of the ML-DSA key lives in this page's memory for the few milliseconds of one signature: unwrapped with a
// key derived from the passkey's PRF output, used, then overwritten with zeros, as are the PRF output and the secret key
// (the derived AES key is a non-extractable WebCrypto key; nothing here can export or zero it, and it is dropped). What
// JavaScript cannot promise: the library's own intermediate buffers and copies the engine made are not zeroed, and a
// script that runs in this page (XSS, a compromised dependency) could read the seed while it is here
// (docs/security/post-quantum.md, residual risks).

import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import {
  aadBytes, bytesToHex, concatBytes, enrolBindingInput, hexToBytes, policyBindingInput, PQ_ALG, pqAlg, PQ_APPROVE_TAG, PQ_ENROL_TAG, PQ_IV_BYTES, PQ_POLICY_TAG,
  PQ_PRF_SALT_HEX, PQ_REMOVE_TAG, PQ_SEED_BYTES, PQ_VERSION, PQ_WRAP_INFO, PQ_WRAPPED_BYTES, pqContext, pqMessage, removeBindingInput, utf8,
} from "./pqShared.js";

/** The signer of each key type (src/passkey/pqShared.ts PQ_ALGS). */
const lib = (alg: number) => {
  if (alg === -50) return ml_dsa87;
  if (alg === -49) return ml_dsa65;
  throw new Error(`COSE alg ${String(alg)} is not ML-DSA-65 (-49) or ML-DSA-87 (-50)`);
};

export { HYBRID_WORDS, CLASSICAL_WORDS, PQ_PRF_SALT_HEX } from "./pqShared.js";

/** The approval tag of every passkey challenge over a hash (src/lib/challengeDomain.ts). */
const APPROVE_TAG = "purser/approve/v1";

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("this browser has no WebCrypto: the post-quantum approval key cannot be used here");
  return s;
};

const sha256 = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await subtle().digest("SHA-256", b as BufferSource));

export function toB64u(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("not base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Overwrites each buffer with zeros. */
export function zeroize(...bufs: (Uint8Array | null | undefined)[]): void {
  for (const b of bufs) b?.fill(0);
}

/** The PRF extension input of every ceremony that may need the key: the same salt for every passkey (eval). */
export function prfExtension(): { prf: { eval: { first: Uint8Array } } } {
  return { prf: { eval: { first: hexToBytes(PQ_PRF_SALT_HEX) } } };
}

/**
 * The PRF output in a credential's client extension results (a PublicKeyCredential's getClientExtensionResults(), or
 * its JSON, where it is base64url): 32 bytes, or null when the authenticator gave none.
 */
export function prfOutputOf(results: unknown): Uint8Array | null {
  const first = (results as { prf?: { results?: { first?: unknown } } } | null)?.prf?.results?.first;
  let out: Uint8Array | null = null;
  if (typeof first === "string") { try { out = fromB64u(first); } catch { out = null; } }
  else if (first instanceof ArrayBuffer) out = new Uint8Array(first.slice(0));
  else if (ArrayBuffer.isView(first)) out = new Uint8Array(first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength));
  return out && out.length === 32 ? out : null;
}

/** Whether the created passkey said it can give a PRF output (registration's prf.enabled; WebAuthn L3 10.1.4). */
export function prfEnabledOf(results: unknown): boolean | null {
  const e = (results as { prf?: { enabled?: unknown } } | null)?.prf?.enabled;
  return typeof e === "boolean" ? e : null;
}

/**
 * A credential's JSON without its PRF output: toJSON() includes it (WebAuthn L3 10.1.4), and it must never leave this
 * page. Every other field is kept; the server refuses a credential that still carries one.
 */
export function withoutPrf<T>(credentialJson: T): T {
  const c = JSON.parse(JSON.stringify(credentialJson)) as { clientExtensionResults?: Record<string, unknown> };
  const r = c.clientExtensionResults;
  if (r && typeof r === "object" && "prf" in r) {
    const prf = r.prf as { enabled?: unknown } | null;
    if (prf && typeof prf === "object" && typeof prf.enabled === "boolean") r.prf = { enabled: prf.enabled };
    else delete r.prf;
  }
  return c as T;
}

/** The AES-256-GCM key that wraps the seed: HKDF-SHA-256 of the PRF output, info PQ_WRAP_INFO, no salt. Not extractable. */
async function wrappingKey(prf: Uint8Array): Promise<CryptoKey> {
  if (prf.length !== 32) throw new Error("a PRF output is 32 bytes");
  const ikm = await subtle().importKey("raw", prf as BufferSource, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: utf8(PQ_WRAP_INFO) as BufferSource }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** The hash a passkey signs for a hash `hex` (scheme v1): SHA-256("purser/approve/v1" ‖ hash), as WebAuthn's challenge. */
export async function passkeyChallenge(hex: string): Promise<Uint8Array> {
  return sha256(concatBytes(utf8(APPROVE_TAG), hexToBytes(hex)));
}

/** What the server keeps of a key (its GET /v1/engine/passkey/pq answer): enough to unwrap it with the passkey's PRF. */
export interface PqKeyRecord { key_id: string; credential_id: string; company_id: string; version: number; alg: number; wrapped_seed: string; iv: string }

/** A new key, before the passkey's ceremony: the seed (kept in this page until finishEnrolment) and what the passkey signs. */
export interface NewPqKey { seed: Uint8Array; publicKey: Uint8Array; keyId: string; binding: string; challenge: Uint8Array; credentialId: string; companyId: string; alg: number }

/** A new ML-DSA key (ML-DSA-87 unless `alg` says -49) from a fresh random seed, and the challenge its enrolment ceremony signs. */
export async function newPqKey(credentialId: string, companyId: string, alg = PQ_ALG): Promise<NewPqKey> {
  const signer = lib(alg);
  const seed = globalThis.crypto.getRandomValues(new Uint8Array(PQ_SEED_BYTES));
  const { publicKey, secretKey } = signer.keygen(seed);
  zeroize(secretKey);
  const keyId = bytesToHex(await sha256(publicKey));
  const binding = bytesToHex(await sha256(enrolBindingInput(hexToBytes(keyId), credentialId, companyId, alg)));
  return { seed, publicKey, keyId, binding, challenge: await passkeyChallenge(binding), credentialId, companyId, alg };
}

/** What the page sends to enrol (POST /v1/engine/passkey/pq), beside the passkey's assertion over `challenge`. */
export interface PqEnrolment { version: number; alg: number; key_id: string; public_key: string; wrapped_seed: string; iv: string; pop_signature: string }

/**
 * After the ceremony that signed `k.challenge` and gave the PRF output: wraps the seed under the PRF's key, signs the
 * proof of possession with the ML-DSA key, and zeroes the seed, the secret key and the PRF output. Throws without a PRF output.
 */
export async function finishEnrolment(k: NewPqKey, prf: Uint8Array | null): Promise<PqEnrolment> {
  try {
    if (!prf) throw new Error("this passkey gave no PRF output: it cannot hold a post-quantum approval key, so it stays classical");
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(PQ_IV_BYTES));
    const wrapped = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aadBytes(k.credentialId, k.companyId) as BufferSource, tagLength: 128 }, await wrappingKey(prf), k.seed as BufferSource));
    const signer = lib(k.alg);
    const { secretKey } = signer.keygen(k.seed);
    try {
      const pop = signer.sign(pqMessage(PQ_ENROL_TAG, k.binding), secretKey, { context: pqContext(PQ_ENROL_TAG) });
      return { version: PQ_VERSION, alg: k.alg, key_id: k.keyId, public_key: toB64u(k.publicKey), wrapped_seed: toB64u(wrapped), iv: toB64u(iv), pop_signature: toB64u(pop) };
    } finally {
      zeroize(secretKey);
    }
  } finally {
    zeroize(k.seed, prf);
  }
}

/** The seed of `rec`, unwrapped with the PRF output; throws (AES-GCM refuses) when the PRF output or the record is not this key's. */
async function unwrap(rec: PqKeyRecord, prf: Uint8Array | null): Promise<Uint8Array> {
  if (!prf) throw new Error("this device's passkey gave no PRF output, so it cannot unlock your post-quantum approval key; nothing was sent");
  const wrapped = fromB64u(rec.wrapped_seed), iv = fromB64u(rec.iv);
  if (wrapped.length !== PQ_WRAPPED_BYTES || iv.length !== PQ_IV_BYTES || rec.version !== PQ_VERSION) throw new Error("the post-quantum approval key's record is not version 1; nothing was sent");
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aadBytes(rec.credential_id, rec.company_id, rec.version) as BufferSource, tagLength: 128 }, await wrappingKey(prf), wrapped as BufferSource));
  } catch {
    throw new Error("the passkey's PRF output does not unlock this post-quantum approval key (AES-GCM refused it); nothing was sent");
  }
}

/** Unwraps the key, checks it is the one on record, signs `message` under `tag`, and zeroes the seed, secret key and PRF output. */
async function signWith(rec: PqKeyRecord, prf: Uint8Array | null, tag: string, hashHex: string): Promise<string> {
  let seed: Uint8Array | null = null;
  let secretKey: Uint8Array | null = null;
  try {
    const params = pqAlg(rec.alg);
    if (!params) throw new Error("the post-quantum approval key's record names no ML-DSA-65 or ML-DSA-87 key; nothing was sent");
    const signer = lib(rec.alg);
    seed = await unwrap(rec, prf);
    const keys = signer.keygen(seed);
    secretKey = keys.secretKey;
    if (keys.publicKey.length !== params.publicKey || bytesToHex(await sha256(keys.publicKey)) !== rec.key_id) throw new Error("the unwrapped key is not the enrolled one; nothing was sent");
    return toB64u(signer.sign(pqMessage(tag, hashHex), secretKey, { context: pqContext(tag) }));
  } finally {
    zeroize(seed, secretKey, prf);
  }
}

/**
 * The post-quantum leg of an approval: ML-DSA over "purser/approve-pq/v1" ‖ the hash the passkey signed in the same
 * ceremony (the proposal's terms_sha256), with the PRF output that ceremony gave.
 */
export async function signApproval(rec: PqKeyRecord, prf: Uint8Array | null, signedSha256: string): Promise<{ key_id: string; signature: string }> {
  return { key_id: rec.key_id, signature: await signWith(rec, prf, PQ_APPROVE_TAG, signedSha256) };
}

/** The removal's binding (what the passkey's ceremony signs, through passkeyChallenge) for this key. */
export async function removalBinding(rec: PqKeyRecord): Promise<string> {
  return bytesToHex(await sha256(removeBindingInput(rec.key_id, rec.credential_id, rec.company_id)));
}

/** The post-quantum leg of a removal of `rec`: ML-DSA over "purser/pq-remove/v1" ‖ the removal binding. */
export async function signRemoval(rec: PqKeyRecord, prf: Uint8Array | null): Promise<{ key_id: string; signature: string }> {
  return { key_id: rec.key_id, signature: await signWith(rec, prf, PQ_REMOVE_TAG, await removalBinding(rec)) };
}

/** The binding of turning the company's "require hybrid approvals" on or off at `version` (what the passkey's ceremony signs, through passkeyChallenge). */
export async function policyBinding(on: boolean, version: number, companyId: string): Promise<string> {
  return bytesToHex(await sha256(policyBindingInput(on, version, companyId)));
}

/** The post-quantum leg of that change, by `rec`: ML-DSA over "purser/pq-policy/v1" ‖ the binding. */
export async function signPolicy(rec: PqKeyRecord, prf: Uint8Array | null, on: boolean, version: number): Promise<{ key_id: string; signature: string }> {
  return { key_id: rec.key_id, signature: await signWith(rec, prf, PQ_POLICY_TAG, await policyBinding(on, version, rec.company_id)) };
}
