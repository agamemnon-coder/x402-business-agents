// The HPKE key schedule (RFC 9180, section 5.1), base mode, single shot, with HKDF-SHA256 (KDF id 0x0001; HKDF-SHA384,
// 0x0002, for the CNSA 2.0 suite with ML-KEM-1024, KEM id 0x0042) and
// AES-256-GCM (AEAD id 0x0002) as Purser seals with them (docs/security/pq-encryption.md). With the X-Wing KEM (id
// 0x647a, draft-connolly-cfrg-xwing-kem-11 section 5.6; draft-ietf-hpke-pq-05 names the same codepoint MLKEM768-X25519)
// this is plain RFC 9180 HPKE: test/pq-encryption.test.ts reproduces draft-ietf-hpke-pq-05 appendix A.5 byte for byte
// (its key, base_nonce and exporter_secret). Purser's own suites (the two-family KEM, the local key) run the same
// schedule under their own suite_id, so they can never be confused with a registered HPKE suite.
//
// Only what Purser needs: one message per setup (sequence number 0, so the nonce is base_nonce), no PSK and no Auth
// mode (X-Wing has no AuthEncap; draft-ietf-hpke-pq-05 section 7.2), no export interface beyond exporter_secret.

import { createCipheriv, createDecipheriv, createHmac } from "node:crypto";

const HPKE_V1 = new TextEncoder().encode("HPKE-v1");
const MODE_BASE = 0x00;
/** The KDF's hash: SHA-256 (KDF id 0x0001, Purser's default) or SHA-384 (0x0002, for the CNSA 2.0 suite). */
export type KdfHash = "sha256" | "sha384";
/** The hash's output length (Nh). */
const NH_OF: Readonly<Record<KdfHash, number>> = { sha256: 32, sha384: 48 };
/** AES-256-GCM: key (Nk), nonce (Nn) and tag (Nt) lengths. */
export const NK = 32;
export const NN = 12;
export const NT = 16;

export const KDF_HKDF_SHA256 = 0x0001;
export const KDF_HKDF_SHA384 = 0x0002;
/** ML-KEM-1024 alone (draft-ietf-hpke-pq: MLKEM1024 = 0x0042): the CNSA 2.0 KEM. */
export const KEM_ML_KEM_1024 = 0x0042;
export const AEAD_AES_256_GCM = 0x0002;
/** ChaCha20Poly1305: only so a test can reproduce a published vector's key schedule; Purser never seals with it. */
export const AEAD_CHACHA20_POLY1305 = 0x0003;
export const KEM_X_WING = 0x647a;

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function i2osp(n: number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = len - 1, v = n; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v & 0xff;
  return out;
}

/** RFC 9180's suite_id for a registered suite: "HPKE" || I2OSP(kem_id, 2) || I2OSP(kdf_id, 2) || I2OSP(aead_id, 2). */
export function hpkeSuiteId(kemId: number, kdfId: number, aeadId: number): Uint8Array {
  return concatBytes(ascii("HPKE"), i2osp(kemId, 2), i2osp(kdfId, 2), i2osp(aeadId, 2));
}

/** HKDF-Extract (RFC 5869): HMAC(salt, ikm); an empty salt is Nh zero bytes. */
export function hkdfExtract(salt: Uint8Array, ikm: Uint8Array, hash: KdfHash = "sha256"): Uint8Array {
  return new Uint8Array(createHmac(hash, salt.length ? salt : new Uint8Array(NH_OF[hash])).update(ikm).digest());
}

/** HKDF-Expand (RFC 5869), up to 255 blocks. */
export function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number, hash: KdfHash = "sha256"): Uint8Array {
  const nh = NH_OF[hash];
  if (!Number.isInteger(length) || length < 1 || length > 255 * nh) throw new RangeError(`HKDF-Expand cannot give ${length} bytes`);
  const out = new Uint8Array(Math.ceil(length / nh) * nh);
  let t: Uint8Array = new Uint8Array(0);
  for (let i = 1; (i - 1) * nh < length; i++) {
    t = new Uint8Array(createHmac(hash, prk).update(concatBytes(t, info, new Uint8Array([i]))).digest());
    out.set(t, (i - 1) * nh);
  }
  return out.slice(0, length);
}

/** RFC 9180 LabeledExtract. */
export function labeledExtract(suiteId: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array, hash: KdfHash = "sha256"): Uint8Array {
  return hkdfExtract(salt, concatBytes(HPKE_V1, suiteId, ascii(label), ikm), hash);
}

/** RFC 9180 LabeledExpand. */
export function labeledExpand(suiteId: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array, length: number, hash: KdfHash = "sha256"): Uint8Array {
  return hkdfExpand(prk, concatBytes(i2osp(length, 2), HPKE_V1, suiteId, ascii(label), info), length, hash);
}

export interface KeySchedule { key: Uint8Array; baseNonce: Uint8Array; exporterSecret: Uint8Array }

/** RFC 9180 KeySchedule<ROLE>() in base mode (no PSK): the AEAD key, base nonce and exporter secret. */
export function keySchedule(suiteId: Uint8Array, sharedSecret: Uint8Array, info: Uint8Array, hash: KdfHash = "sha256"): KeySchedule {
  const empty = new Uint8Array(0);
  const pskIdHash = labeledExtract(suiteId, empty, "psk_id_hash", empty, hash);
  const infoHash = labeledExtract(suiteId, empty, "info_hash", info, hash);
  const context = concatBytes(new Uint8Array([MODE_BASE]), pskIdHash, infoHash);
  const secret = labeledExtract(suiteId, sharedSecret, "secret", empty, hash);
  return {
    key: labeledExpand(suiteId, secret, "key", context, NK, hash),
    baseNonce: labeledExpand(suiteId, secret, "base_nonce", context, NN, hash),
    exporterSecret: labeledExpand(suiteId, secret, "exp", context, NH_OF[hash], hash),
  };
}

/** AES-256-GCM: ciphertext || 16-byte tag. */
export function aeadSeal(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const c = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: NT });
  c.setAAD(aad);
  return concatBytes(c.update(plaintext), c.final(), c.getAuthTag());
}

/** AES-256-GCM open; null when the tag does not verify (wrong key, changed ciphertext, nonce or AAD). */
export function aeadOpen(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Uint8Array | null {
  if (sealed.length < NT) return null;
  const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: NT });
  d.setAAD(aad);
  d.setAuthTag(sealed.subarray(sealed.length - NT));
  try {
    return concatBytes(d.update(sealed.subarray(0, sealed.length - NT)), d.final());
  } catch {
    return null;
  }
}
