// Hybrid post-quantum approval (passkey + ML-DSA-87, or ML-DSA-65), 4 Dec: what the browser and the server must agree on, byte for
// byte. Platform passkeys (iCloud Keychain, Google Password Manager, Windows Hello) make their keys inside the
// authenticator and offer ES256, EdDSA or RS256 only, so Face ID cannot sign with ML-DSA itself. What can be built today
// is a second, post-quantum key that only the passkey unlocks: the WebAuthn PRF extension (W3C WebAuthn Level 3,
// section 10.1.4) gives the browser 32 bytes that only this passkey, after user verification, produces for our salt; an
// HKDF-SHA-256 key from them wraps (AES-256-GCM) the seed of an ML-DSA key pair the browser made. The server keeps
// the public key and the wrapped seed, never the seed or the PRF output, and cannot unwrap.
//
// Nothing here hashes or signs: it builds the exact bytes, so the page (src/passkey/pqClient.ts, WebCrypto) and the
// server (src/passkey/pqApproval.ts, node:crypto) hash the same thing. Every variable field is length-prefixed (a
// 4-byte big-endian length, then the bytes), so no two different field lists give the same bytes.
//
// What each signature covers (a tag of its own per purpose, also used as ML-DSA's context string, the ctx of pure ML-DSA signing):
//   approval:  ML-DSA over "purser/approve-pq/v1" ‖ the 32 bytes of the hash the passkey signs (terms_sha256),
//              context "purser/approve-pq/v1"; the passkey signs its challenge unchanged, SHA-256("purser/approve/v1" ‖ hash)
//   enrolment: binding = SHA-256(framed "purser/pq-enrol/v1", SHA-256(ML-DSA public key), credential id, company id, version, alg);
//              the passkey signs SHA-256("purser/approve/v1" ‖ binding), as an endorsement does (src/lib/challengeDomain.ts),
//              and the ML-DSA key signs "purser/pq-enrol/v1" ‖ binding, context "purser/pq-enrol/v1" (proof of possession)
//   removal:   binding = SHA-256(framed "purser/pq-remove/v1", key id, credential id, company id); both legs as for enrolment
// The wrapped seed's AES-GCM additional data: framed "purser/pq-approval-key/aad/v1", credential id, company id, version.

/**
 * The key types, by COSE alg (RFC 9964), with FIPS 204 Table 2's sizes in bytes. A new key is ML-DSA-87 (category 5,
 * the highest; measured 4 Dec on @noble/post-quantum 0.7.1, Node 22, one 2.1 GHz Xeon core: keygen 7.1 ms, sign 23.7 ms,
 * verify 7.6 ms, against 4.9, 20.9 and 4.7 ms for ML-DSA-65; a leg is 1318 bytes more, within every route's limit).
 * An ML-DSA-65 key (category 3) is still accepted, for a page that chose it.
 */
export const PQ_ALGS: Readonly<Record<number, { name: "ML-DSA-65" | "ML-DSA-87"; publicKey: number; signature: number }>> = {
  [-49]: { name: "ML-DSA-65", publicKey: 1952, signature: 3309 },
  [-50]: { name: "ML-DSA-87", publicKey: 2592, signature: 4627 },
};
/** The key type of a new key: ML-DSA-87. */
export const PQ_ALG = -50;
export const PQ_ALG_NAME = "ML-DSA-87";
/** The largest of each, for the size limits of what is sent. */
export const PQ_PUBLIC_KEY_BYTES = 2592;
export const PQ_SIGNATURE_BYTES = 4627;
/** The parameters of `alg`, or null when it is not one of the two. */
export const pqAlg = (alg: unknown) => (typeof alg === "number" && PQ_ALGS[alg]) || null;
/** The version of the wrapping and of every binding below. */
export const PQ_VERSION = 1;
/** The seed: FIPS 204 ML-DSA.KeyGen's 32-byte xi. Wrapped, with AES-GCM's 16-byte tag: 48 bytes. */
export const PQ_SEED_BYTES = 32;
export const PQ_WRAPPED_BYTES = PQ_SEED_BYTES + 16;
/** AES-GCM's IV: 96 bits, random for each wrapping (a new seed, a new IV). */
export const PQ_IV_BYTES = 12;

/** The PRF input (eval.first): SHA-256 of this label. The browser then hashes it again with "WebAuthn PRF" ‖ 0x00. */
export const PQ_PRF_LABEL = "purser/pq-approval-key/v1";
/** SHA-256(PQ_PRF_LABEL), hex (test/passkey-pq-hybrid.test.ts recomputes it). */
export const PQ_PRF_SALT_HEX = "654b77c5e034280f93b443c62255cd7f6b02bfc26424c82693cc27cc24c2e25c";
/** HKDF-SHA-256's info for the wrapping key (no salt: the PRF output is already 32 uniformly random bytes). */
export const PQ_WRAP_INFO = "purser/pq-approval-key/wrap/v1";
export const PQ_AAD_TAG = "purser/pq-approval-key/aad/v1";
export const PQ_APPROVE_TAG = "purser/approve-pq/v1";
export const PQ_ENROL_TAG = "purser/pq-enrol/v1";
export const PQ_REMOVE_TAG = "purser/pq-remove/v1";

export const PQ_POLICY_TAG = "purser/pq-policy/v1";

/** What the console calls each kind of approval key. */
export const hybridWords = (name = PQ_ALG_NAME) => `hybrid post-quantum approval (passkey + ${name})`;
export const HYBRID_WORDS = hybridWords();
export const CLASSICAL_WORDS = "classical (no post-quantum leg)";

const HEX64 = /^[0-9a-f]{64}$/;

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error("not lowercase hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += (x < 16 ? "0" : "") + x.toString(16);
  return s;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);

/** Each part as a 4-byte big-endian length followed by its bytes. */
export function framed(parts: Uint8Array[]): Uint8Array {
  return concatBytes(...parts.flatMap((p) => [u32(p.length), p]));
}

const text = (name: string, v: string) => {
  if (typeof v !== "string" || v.length === 0 || v.length > 1024) throw new Error(`${name} is a non-empty string of at most 1024 characters`);
  return utf8(v);
};

/** The AES-GCM additional data of a wrapped seed: which passkey, which company, which version. */
export function aadBytes(credentialId: string, companyId: string, version = PQ_VERSION): Uint8Array {
  return framed([utf8(PQ_AAD_TAG), text("the credential id", credentialId), text("the company id", companyId), u32(version)]);
}

/** What SHA-256 of is the enrolment binding (the hash both enrolment signatures cover). */
export function enrolBindingInput(publicKeySha256: Uint8Array, credentialId: string, companyId: string, alg = PQ_ALG, version = PQ_VERSION): Uint8Array {
  if (publicKeySha256.length !== 32) throw new Error("the public key's SHA-256 is 32 bytes");
  if (!pqAlg(alg)) throw new Error(`COSE alg ${String(alg)} is not ML-DSA-65 (-49) or ML-DSA-87 (-50)`);
  return framed([utf8(PQ_ENROL_TAG), publicKeySha256, text("the credential id", credentialId), text("the company id", companyId), u32(version), u32(-alg)]);
}

/** What SHA-256 of is the binding of a change of the company's "require hybrid approvals" (on or off), at its next version. */
export function policyBindingInput(on: boolean, version: number, companyId: string): Uint8Array {
  if (!Number.isInteger(version) || version < 1) throw new Error("a policy version is a whole number from 1");
  return framed([utf8(PQ_POLICY_TAG), utf8(on ? "on" : "off"), u32(version), text("the company id", companyId)]);
}

/** What SHA-256 of is the removal binding. */
export function removeBindingInput(keyId: string, credentialId: string, companyId: string): Uint8Array {
  if (!HEX64.test(keyId)) throw new Error("a key id is 64 lowercase hex characters");
  return framed([utf8(PQ_REMOVE_TAG), hexToBytes(keyId), text("the credential id", credentialId), text("the company id", companyId)]);
}

/** The message ML-DSA signs for `tag` over a 32-byte hash (hex): the tag's UTF-8 bytes, then the hash's bytes. */
export function pqMessage(tag: string, hashHex: string): Uint8Array {
  if (!HEX64.test(hashHex)) throw new Error("a hash is 64 lowercase hex characters");
  return concatBytes(utf8(tag), hexToBytes(hashHex));
}

/** ML-DSA's context string for `tag` (FIPS 204: at most 255 bytes). */
export const pqContext = (tag: string): Uint8Array => utf8(tag);
