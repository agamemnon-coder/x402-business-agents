// FrodoKEM (docs/security/pq-families-research.md; docs/security/pq-encryption.md): the conservative LWE KEM over
// algebraically unstructured lattices, as ISO/IEC 18033-2:2006/Amd 2:2026 (published 5 June 2026) standardises it and
// draft-longa-cfrg-frodokem specifies it. Only what the ISO standard holds and Purser needs: the standard ("salted")
// variant, not eFrodoKEM, because a recipient key is static and many envelopes are sealed to it; the SHAKE variants
// (no AES-128 needed for the matrix A); and the two ISO parameter sets BSI TR-02102-1 (2026-01) recommends:
// FrodoKEM-976 (NIST level 3) and FrodoKEM-1344 (level 5). FrodoKEM-640 is not in the ISO amendment and is not here.
//
// A line-by-line port of the reference implementation's portable C (github.com/microsoft/PQCrypto-LWEKE,
// FrodoKEM/src/kem.c, noise.c, util.c, frodo_macrify_reference.c, at e1edeb3a of 15 Sep 2026), derandomised: the
// caller passes the randomness, so test/frodokem.test.ts holds it to the official known-answer files of that
// repository (FrodoKEM/KAT/PQCkemKAT_31296_shake.rsp and PQCkemKAT_43088_shake.rsp) for all 100 counts of each.
//
// EXPERIMENTAL in Purser: an ISO standard, not a NIST one; never a substitute for ML-KEM, only a second lattice
// family beside it (plain LWE, where ML-KEM is module LWE: an attack that needs the module structure does not reach
// it; a general attack on LWE reaches both). Behind the kill switch, off by default (src/config/cryptoAgility.ts).
//
// Side channels: the reference avoids secret-dependent branches and memory addresses; this port keeps the same
// data-independent arithmetic (sampling, the ciphertext comparison and the selection of k' or s), but JavaScript
// gives no constant-time guarantee (the JIT, the garbage collector). Purser decapsulates only offline, on the
// recipient's own machine, opening archives it chose to open: no remote party can time it.

import { createHash } from "node:crypto";
import type { Kem } from "./kems.js";

export interface FrodoParams {
  /** As the ISO amendment and the KAT files name it. */
  readonly name: "FrodoKEM-976-SHAKE" | "FrodoKEM-1344-SHAKE";
  /** n: the LWE dimension. */
  readonly n: number;
  /** B: bits encoded per matrix entry. */
  readonly extractedBits: number;
  /** len_sec in bytes: the shared secret, s and pkh (CRYPTO_BYTES). */
  readonly lenSec: number;
  /** The noise distribution's CDF table (values below 2^15). */
  readonly cdf: readonly number[];
}

const NBAR = 8;
const LOGQ = 16;
const QMASK = 0xffff;
const SEED_A_BYTES = 16;

export const FRODO_976: FrodoParams = {
  name: "FrodoKEM-976-SHAKE", n: 976, extractedBits: 3, lenSec: 24,
  cdf: [5638, 15915, 23689, 28571, 31116, 32217, 32613, 32731, 32760, 32766, 32767],
};
export const FRODO_1344: FrodoParams = {
  name: "FrodoKEM-1344-SHAKE", n: 1344, extractedBits: 4, lenSec: 32,
  cdf: [9142, 23462, 30338, 32361, 32725, 32765, 32767],
};

/** The byte lengths of one parameter set, as the reference's api_frodo*.h fixes them. */
export function frodoSizes(p: FrodoParams) {
  const mu = (p.extractedBits * NBAR * NBAR) / 8;
  const salt = 2 * p.lenSec;
  const seedSE = 2 * p.lenSec;
  const publicKey = SEED_A_BYTES + (LOGQ * p.n * NBAR) / 8;
  const c1 = (LOGQ * p.n * NBAR) / 8;
  const c2 = (LOGQ * NBAR * NBAR) / 8;
  return {
    mu, salt, seedSE, publicKey, c1, c2,
    ciphertext: c1 + c2 + salt,
    secretKey: p.lenSec + publicKey + 2 * p.n * NBAR + p.lenSec,
    sharedSecret: p.lenSec,
    /** Key generation's randomness: s || seedSE || z. */
    keygenRandom: p.lenSec + seedSE + SEED_A_BYTES,
    /** Encapsulation's randomness: mu || salt. */
    encapRandom: mu + salt,
  };
}

const shake256 = (outLen: number, ...parts: Uint8Array[]): Uint8Array => {
  const h = createHash("shake256", { outputLength: outLen });
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

/** Little-endian 16-bit words of a byte string. */
function words(b: Uint8Array, count: number): Uint16Array {
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) out[i] = b[2 * i]! | (b[2 * i + 1]! << 8);
  return out;
}

/** noise.c frodo_sample_n: in place, each 16-bit word to a sample of the CDF's distribution (two's complement mod 2^16). */
function sample(s: Uint16Array, from: number, count: number, cdf: readonly number[]): void {
  for (let i = from; i < from + count; i++) {
    const prnd = s[i]! >>> 1;
    const sign = s[i]! & 1;
    let v = 0;
    // Data-independent: every entry of the table is compared (1 when cdf[j] < prnd).
    for (let j = 0; j < cdf.length - 1; j++) v += ((cdf[j]! - prnd) >>> 31);
    s[i] = (((-sign) ^ v) + sign) & QMASK;
  }
}

/** Row i of A (n entries), from SHAKE128(LE16(i) || seedA), as frodo_macrify_reference.c generates it. */
function rowOfA(seedA: Uint8Array, i: number, n: number): Uint16Array {
  const input = new Uint8Array(2 + SEED_A_BYTES);
  input[0] = i & 0xff;
  input[1] = (i >>> 8) & 0xff;
  input.set(seedA, 2);
  return words(new Uint8Array(createHash("shake128", { outputLength: 2 * n }).update(input).digest()), n);
}

/** B = A S + E: s is S transposed (NBAR rows of n), e is n x NBAR. Out n x NBAR, mod 2^16. */
function mulAddASPlusE(s: Uint16Array, e: Uint16Array, seedA: Uint8Array, n: number): Uint16Array {
  const out = new Uint16Array(n * NBAR);
  for (let i = 0; i < n; i++) {
    const a = rowOfA(seedA, i, n);
    for (let k = 0; k < NBAR; k++) {
      let sum = 0;
      const off = k * n;
      for (let j = 0; j < n; j++) sum = (sum + Math.imul(a[j]!, s[off + j]!)) | 0;
      out[i * NBAR + k] = (e[i * NBAR + k]! + sum) & QMASK;
    }
  }
  return out;
}

/** B' = S' A + E': s and e are NBAR rows of n. Out NBAR x n, mod 2^16. */
function mulAddSAPlusE(s: Uint16Array, e: Uint16Array, seedA: Uint8Array, n: number): Uint16Array {
  const acc = new Int32Array(NBAR * n);
  for (let j = 0; j < n; j++) {
    const a = rowOfA(seedA, j, n);
    for (let k = 0; k < NBAR; k++) {
      const sk = s[k * n + j]!;
      const off = k * n;
      for (let i = 0; i < n; i++) acc[off + i] = (acc[off + i]! + Math.imul(a[i]!, sk)) | 0;
    }
  }
  const out = new Uint16Array(NBAR * n);
  for (let i = 0; i < NBAR * n; i++) out[i] = (acc[i]! + e[i]!) & QMASK;
  return out;
}

/** V = S' B + E'': s' NBAR rows of n, b n x NBAR, e'' NBAR x NBAR. */
function mulAddSBPlusE(b: Uint16Array, s: Uint16Array, e: Uint16Array, n: number): Uint16Array {
  const out = new Uint16Array(NBAR * NBAR);
  for (let k = 0; k < NBAR; k++) {
    for (let i = 0; i < NBAR; i++) {
      let sum = e[k * NBAR + i]!;
      for (let j = 0; j < n; j++) sum = (sum + Math.imul(s[k * n + j]!, b[j * NBAR + i]!)) | 0;
      out[k * NBAR + i] = sum & QMASK;
    }
  }
  return out;
}

/** W = B' S: b' NBAR rows of n, s is S transposed (NBAR rows of n). */
function mulBS(b: Uint16Array, s: Uint16Array, n: number): Uint16Array {
  const out = new Uint16Array(NBAR * NBAR);
  for (let i = 0; i < NBAR; i++) {
    for (let j = 0; j < NBAR; j++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum = (sum + Math.imul(b[i * n + k]!, s[j * n + k]!)) | 0;
      out[i * NBAR + j] = sum & QMASK;
    }
  }
  return out;
}

/** util.c frodo_pack with lsb = 16: each entry big-endian (most significant bits first). */
function pack(v: Uint16Array): Uint8Array {
  const out = new Uint8Array(2 * v.length);
  for (let i = 0; i < v.length; i++) { out[2 * i] = v[i]! >>> 8; out[2 * i + 1] = v[i]! & 0xff; }
  return out;
}

function unpack(b: Uint8Array, count: number): Uint16Array {
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) out[i] = (b[2 * i]! << 8) | b[2 * i + 1]!;
  return out;
}

/** frodo_key_encode: mu (8B bytes) to NBAR x NBAR entries, B bits each, in the top bits. */
function encodeKey(mu: Uint8Array, bits: number): Uint16Array {
  const out = new Uint16Array(NBAR * NBAR);
  const mask = (1 << bits) - 1;
  let pos = 0;
  for (let i = 0; i < (NBAR * NBAR) / 8; i++) {
    // One word: `bits` bytes, little-endian, eight pieces of `bits` bits (at most 32 bits: kept as a plain number).
    let temp = 0;
    for (let j = 0; j < bits; j++) temp += mu[i * bits + j]! * 2 ** (8 * j);
    for (let j = 0; j < 8; j++) {
      out[pos++] = ((temp % 2 ** bits) & mask) << (LOGQ - bits);
      temp = Math.floor(temp / 2 ** bits);
    }
  }
  return out;
}

/** frodo_key_decode: each entry rounded to its top `bits` bits, packed back to 8B bytes. */
function decodeKey(w: Uint16Array, bits: number): Uint8Array {
  const out = new Uint8Array(bits * 8);
  const maskex = (1 << bits) - 1;
  let index = 0;
  for (let i = 0; i < (NBAR * NBAR) / 8; i++) {
    let templong = 0;
    for (let j = 0; j < 8; j++) {
      const t = (((w[index++]! & QMASK) + (1 << (LOGQ - bits - 1))) >>> (LOGQ - bits)) & maskex;
      templong += t * 2 ** (bits * j);
    }
    for (let j = 0; j < bits; j++) { out[i * bits + j] = templong % 256; templong = Math.floor(templong / 256); }
  }
  return out;
}

function leBytes(v: Uint16Array): Uint8Array {
  const out = new Uint8Array(2 * v.length);
  for (let i = 0; i < v.length; i++) { out[2 * i] = v[i]! & 0xff; out[2 * i + 1] = v[i]! >>> 8; }
  return out;
}

function need(what: string, got: Uint8Array, len: number): void {
  if (!(got instanceof Uint8Array) || got.length !== len) throw new RangeError(`${what} is ${got?.length ?? "no"} bytes, not ${len}`);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/**
 * Key generation (crypto_kem_keypair) from its randomness s || seedSE || z (lenSec + 2 lenSec + 16 bytes).
 * Public key seedA || pack(B); secret key s || pk || S (little-endian) || SHAKE256(pk).
 */
export function frodoKeygen(p: FrodoParams, randomness: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const z = frodoSizes(p);
  need(`${p.name} key-generation randomness`, randomness, z.keygenRandom);
  const s = randomness.subarray(0, p.lenSec);
  const seedSE = randomness.subarray(p.lenSec, p.lenSec + z.seedSE);
  const zz = randomness.subarray(p.lenSec + z.seedSE);
  const seedA = shake256(SEED_A_BYTES, zz);
  const r = words(shake256(4 * p.n * NBAR, new Uint8Array([0x5f]), seedSE), 2 * p.n * NBAR);
  sample(r, 0, 2 * p.n * NBAR, p.cdf);
  const S = r.subarray(0, p.n * NBAR);
  const E = r.subarray(p.n * NBAR);
  const B = mulAddASPlusE(S, E, seedA, p.n);
  const publicKey = concat(seedA, pack(B));
  const pkh = shake256(p.lenSec, publicKey);
  const secretKey = concat(s, publicKey, leBytes(S), pkh);
  r.fill(0);
  return { publicKey, secretKey };
}

/** Encapsulation (crypto_kem_enc) with its randomness mu || salt. Ciphertext c1 || c2 || salt. */
export function frodoEncap(p: FrodoParams, publicKey: Uint8Array, randomness: Uint8Array): { ciphertext: Uint8Array; sharedSecret: Uint8Array } {
  const z = frodoSizes(p);
  need(`a ${p.name} public key`, publicKey, z.publicKey);
  need(`${p.name} encapsulation randomness`, randomness, z.encapRandom);
  const seedA = publicKey.subarray(0, SEED_A_BYTES);
  const mu = randomness.subarray(0, z.mu);
  const salt = randomness.subarray(z.mu);
  const pkh = shake256(p.lenSec, publicKey);
  const g2 = shake256(z.seedSE + p.lenSec, pkh, mu, salt);
  const seedSE = g2.subarray(0, z.seedSE);
  const k = g2.subarray(z.seedSE);
  const { c1, C } = encrypt(p, publicKey, seedA, seedSE, mu);
  const ciphertext = concat(c1, pack(C), salt);
  const sharedSecret = shake256(p.lenSec, ciphertext, k);
  g2.fill(0);
  return { ciphertext, sharedSecret };
}

/** The deterministic heart of encapsulation, shared with decapsulation's re-encryption. */
function encrypt(p: FrodoParams, publicKey: Uint8Array, seedA: Uint8Array, seedSE: Uint8Array, mu: Uint8Array): { c1: Uint8Array; Bp: Uint16Array; C: Uint16Array } {
  const n = p.n;
  const r = words(shake256(2 * (2 * n + NBAR) * NBAR, new Uint8Array([0x96]), seedSE), (2 * n + NBAR) * NBAR);
  sample(r, 0, (2 * n + NBAR) * NBAR, p.cdf);
  const Sp = r.subarray(0, n * NBAR);
  const Ep = r.subarray(n * NBAR, 2 * n * NBAR);
  const Epp = r.subarray(2 * n * NBAR);
  const Bp = mulAddSAPlusE(Sp, Ep, seedA, n);
  const B = unpack(publicKey.subarray(SEED_A_BYTES), n * NBAR);
  const V = mulAddSBPlusE(B, Sp, Epp, n);
  const M = encodeKey(mu, p.extractedBits);
  const C = new Uint16Array(NBAR * NBAR);
  for (let i = 0; i < C.length; i++) C[i] = (V[i]! + M[i]!) & QMASK;
  r.fill(0);
  return { c1: pack(Bp), Bp, C };
}

/**
 * Decapsulation (crypto_kem_dec), with implicit rejection: a ciphertext that does not re-encrypt to itself gives
 * SHAKE256(ct || s), a value unrelated to the sender's, never an error. Constant-flow as the reference is: both
 * comparisons run in full and k' or s is chosen by a mask.
 */
export function frodoDecap(p: FrodoParams, ciphertext: Uint8Array, secretKey: Uint8Array): Uint8Array {
  const z = frodoSizes(p);
  const n = p.n;
  need(`a ${p.name} ciphertext`, ciphertext, z.ciphertext);
  need(`a ${p.name} secret key`, secretKey, z.secretKey);
  const s = secretKey.subarray(0, p.lenSec);
  const pk = secretKey.subarray(p.lenSec, p.lenSec + z.publicKey);
  const S = words(secretKey.subarray(p.lenSec + z.publicKey, p.lenSec + z.publicKey + 2 * n * NBAR), n * NBAR);
  const pkh = secretKey.subarray(p.lenSec + z.publicKey + 2 * n * NBAR);
  const salt = ciphertext.subarray(z.c1 + z.c2);
  const Bp = unpack(ciphertext.subarray(0, z.c1), n * NBAR);
  const C = unpack(ciphertext.subarray(z.c1, z.c1 + z.c2), NBAR * NBAR);
  const BS = mulBS(Bp, S, n);
  const W = new Uint16Array(NBAR * NBAR);
  for (let i = 0; i < W.length; i++) W[i] = (C[i]! - BS[i]!) & QMASK;
  const muPrime = decodeKey(W, p.extractedBits);
  const g2 = shake256(z.seedSE + p.lenSec, pkh, muPrime, salt);
  const seedSEPrime = g2.subarray(0, z.seedSE);
  const kPrime = g2.subarray(z.seedSE);
  const again = encrypt(p, pk, pk.subarray(0, SEED_A_BYTES), seedSEPrime, muPrime);
  let diff = 0;
  for (let i = 0; i < Bp.length; i++) diff |= Bp[i]! ^ again.Bp[i]!;
  for (let i = 0; i < C.length; i++) diff |= C[i]! ^ again.C[i]!;
  // mask: 0xff when equal (diff 0), 0 otherwise; no branch on it.
  const mask = ((((diff | -diff) >>> 31) ^ 1) * 0xff) & 0xff;
  const chosen = new Uint8Array(p.lenSec);
  for (let i = 0; i < p.lenSec; i++) chosen[i] = (kPrime[i]! & mask) | (s[i]! & ~mask & 0xff);
  const ss = shake256(p.lenSec, ciphertext, chosen);
  g2.fill(0); chosen.fill(0); S.fill(0); muPrime.fill(0);
  return ss;
}

/**
 * FrodoKEM-976-SHAKE as a Purser KEM (./kems.ts): the second lattice family of the experimental archive suite
 * purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1 (./suites.ts). Key generation takes its 88 bytes of randomness
 * as the seed; the secret key is the ISO format (s || pk || S || pkh, 31,296 bytes), as the KAT files carry it.
 * Decapsulation reads pk and pkh from the secret key, as the reference does; a secret key whose embedded pk is not
 * the recipient's gives a different shared secret through the combiner, so the envelope does not open (fail closed).
 */
export const FRODOKEM_976_SHAKE: Kem = (() => {
  const z = frodoSizes(FRODO_976);
  return {
    id: "frodokem-976-shake",
    families: ["unstructured lattice (FrodoKEM-976, plain LWE; ISO/IEC 18033-2:2006/Amd 2:2026)"],
    publicKeyBytes: z.publicKey,
    secretKeyBytes: z.secretKey,
    encBytes: z.ciphertext,
    seedBytes: z.keygenRandom,
    encapRandomBytes: z.encapRandom,
    keygen: (seed) => frodoKeygen(FRODO_976, seed),
    encap: (publicKey, randomness) => {
      const { ciphertext, sharedSecret } = frodoEncap(FRODO_976, publicKey, randomness);
      return { enc: ciphertext, sharedSecret };
    },
    decap: (enc, secretKey) => frodoDecap(FRODO_976, enc, secretKey),
  };
})();
