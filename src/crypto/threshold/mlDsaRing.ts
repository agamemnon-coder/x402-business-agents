// FIPS 204 (ML-DSA, August 2024) arithmetic and encodings, written out for the threshold ML-DSA prototype
// (./mlDsa.ts, docs/security/threshold-mldsa.md). Only what a threshold signer and combiner need: the ring
// R_q = Z_q[X]/(X^256 + 1) and its NTT (Algorithms 41, 42), ExpandA (32) with RejNTTPoly (30), RejBoundedPoly (31),
// SampleInBall (29), Power2Round (35), Decompose / HighBits (36, 37), MakeHint (39), and the byte encodings of a public
// key (pkEncode, 22), of w1 (w1Encode, 28) and of a signature (sigEncode, 26, with BitPack 17 and HintBitPack 20).
//
// There is no verifier here on purpose: every signature this prototype outputs is checked by @noble/post-quantum's
// unmodified ml_dsa verify (a separate implementation), which is the claim the prototype exists to test.
//
// Coefficients are JavaScript numbers (q < 2^23, so a product of two reduced coefficients is below 2^46 and exact).
// None of this is constant-time: a research prototype, off the money path (docs/security/threshold-mldsa.md).

import { createHash } from "node:crypto";

export const Q = 8380417;
export const N = 256;
export const D = 13;
const ZETA = 1753;
/** 256^-1 mod q (FIPS 204 Algorithm 42, the constant f). */
const N_INV = 8347681;

export type Level = 44 | 65 | 87;

/** One ML-DSA parameter set (FIPS 204 Table 1). */
export interface MlDsaParams {
  level: Level;
  k: number;
  l: number;
  eta: number;
  tau: number;
  gamma1: number;
  gamma2: number;
  omega: number;
  /** λ/4: the length of c̃ in bytes. */
  ctildeBytes: number;
  /** β = τ·η. */
  beta: number;
}

export const ML_DSA: Readonly<Record<Level, MlDsaParams>> = {
  44: { level: 44, k: 4, l: 4, eta: 2, tau: 39, gamma1: 1 << 17, gamma2: (Q - 1) / 88, omega: 80, ctildeBytes: 32, beta: 78 },
  65: { level: 65, k: 6, l: 5, eta: 4, tau: 49, gamma1: 1 << 19, gamma2: (Q - 1) / 32, omega: 55, ctildeBytes: 48, beta: 196 },
  87: { level: 87, k: 8, l: 7, eta: 2, tau: 60, gamma1: 1 << 19, gamma2: (Q - 1) / 32, omega: 75, ctildeBytes: 64, beta: 120 },
};

export type Poly = Int32Array;
export type PolyVec = Poly[];

/** a mod q in [0, q). */
export const modQ = (a: number): number => { const r = a % Q; return r < 0 ? r + Q : r; };
/** a mod± q in (-(q-1)/2, (q-1)/2]. */
export const centered = (a: number): number => { const r = modQ(a); return r > (Q - 1) / 2 ? r - Q : r; };

export const newPoly = (): Poly => new Int32Array(N);
export const newVec = (len: number): PolyVec => Array.from({ length: len }, newPoly);

// --- SHAKE (FIPS 202) through node:crypto ---------------------------------------------------------------------------

export function shake256(data: Uint8Array, outLen: number): Uint8Array {
  return new Uint8Array(createHash("shake256", { outputLength: outLen }).update(data).digest());
}

/** An extendable-output reader: squeezes more by re-hashing with a longer output (SHAKE's output is prefix-stable). */
export class Xof {
  private buf: Uint8Array = new Uint8Array(0);
  private pos = 0;
  constructor(private readonly alg: "shake128" | "shake256", private readonly input: Uint8Array, private readonly chunk = 840) {}
  byte(): number {
    if (this.pos >= this.buf.length) {
      const len = Math.max(this.chunk, this.buf.length * 2);
      this.buf = new Uint8Array(createHash(this.alg, { outputLength: len }).update(this.input).digest());
    }
    return this.buf[this.pos++]!;
  }
  bytes(n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.byte();
    return out;
  }
}

export const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// --- NTT (FIPS 204 Algorithms 41, 42) ---------------------------------------------------------------------------------

const powMod = (b: number, e: number): number => {
  let r = 1n, x = BigInt(b), n = e;
  const q = BigInt(Q);
  while (n > 0) { if (n & 1) r = (r * x) % q; x = (x * x) % q; n >>= 1; }
  return Number(r);
};
const brv8 = (k: number): number => { let r = 0; for (let i = 0; i < 8; i++) r |= ((k >> i) & 1) << (7 - i); return r; };
/** zetas[k] = ζ^brv8(k) mod q (FIPS 204 Appendix B). */
const ZETAS: Int32Array = (() => { const z = new Int32Array(256); for (let k = 0; k < 256; k++) z[k] = powMod(ZETA, brv8(k)); return z; })();

const mulMod = (a: number, b: number): number => (a * b) % Q;

/** NTT in place; input coefficients in [0, q). */
export function ntt(w: Poly): Poly {
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const z = ZETAS[++m]!;
      for (let j = start; j < start + len; j++) {
        const t = mulMod(z, w[j + len]!);
        w[j + len] = modQ(w[j]! - t);
        w[j] = modQ(w[j]! + t);
      }
    }
  }
  return w;
}

/** Inverse NTT in place; output coefficients in [0, q). */
export function invNtt(w: Poly): Poly {
  let m = 256;
  for (let len = 1; len < N; len <<= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      const z = Q - ZETAS[--m]!;
      for (let j = start; j < start + len; j++) {
        const t = w[j]!;
        w[j] = modQ(t + w[j + len]!);
        w[j + len] = mulMod(z, modQ(t - w[j + len]!));
      }
    }
  }
  for (let j = 0; j < N; j++) w[j] = mulMod(N_INV, w[j]!);
  return w;
}

/** A copy of p reduced into [0, q) and taken to the NTT domain. */
export const nttOf = (p: Poly): Poly => { const c = newPoly(); for (let i = 0; i < N; i++) c[i] = modQ(p[i]!); return ntt(c); };

export function pointwise(a: Poly, b: Poly): Poly {
  const c = newPoly();
  for (let i = 0; i < N; i++) c[i] = mulMod(a[i]!, b[i]!);
  return c;
}

/** Â·v̂ for Â (k × l, NTT domain) and v̂ (l, NTT domain), back in the normal domain, in [0, q). */
export function matVec(aHat: PolyVec[], vHat: PolyVec): PolyVec {
  return aHat.map((row) => {
    const acc = new Float64Array(N);
    row.forEach((aij, j) => { const v = vHat[j]!; for (let i = 0; i < N; i++) acc[i] = (acc[i]! + aij[i]! * v[i]!) % Q; });
    const out = newPoly();
    for (let i = 0; i < N; i++) out[i] = acc[i]!;
    return invNtt(out);
  });
}

export const addVec = (a: PolyVec, b: PolyVec): PolyVec => a.map((p, i) => { const o = newPoly(); const q = b[i]!; for (let j = 0; j < N; j++) o[j] = modQ(p[j]! + q[j]!); return o; });
export const subVec = (a: PolyVec, b: PolyVec): PolyVec => a.map((p, i) => { const o = newPoly(); const q = b[i]!; for (let j = 0; j < N; j++) o[j] = modQ(p[j]! - q[j]!); return o; });

/** c·v for c and v̂ in the NTT domain, back in the normal domain, centered. */
export function mulPolyVecCentered(cHat: Poly, vHat: PolyVec): PolyVec {
  return vHat.map((v) => { const p = invNtt(pointwise(cHat, v)); for (let i = 0; i < N; i++) p[i] = centered(p[i]!); return p; });
}

export const infNorm = (v: PolyVec): number => { let m = 0; for (const p of v) for (let i = 0; i < N; i++) { const a = Math.abs(centered(p[i]!)); if (a > m) m = a; } return m; };

// --- Sampling (FIPS 204 Algorithms 29-32) -----------------------------------------------------------------------------

/** ExpandA (Algorithm 32): Â[r][s] = RejNTTPoly(ρ ‖ s ‖ r), already in the NTT domain. */
export function expandA(rho: Uint8Array, p: MlDsaParams): PolyVec[] {
  const a: PolyVec[] = [];
  for (let r = 0; r < p.k; r++) {
    const row: PolyVec = [];
    for (let s = 0; s < p.l; s++) {
      const x = new Xof("shake128", concat(rho, Uint8Array.of(s, r)));
      const poly = newPoly();
      for (let j = 0; j < N;) {
        const b0 = x.byte(), b1 = x.byte(), b2 = x.byte() & 0x7f;
        const z = (b2 << 16) | (b1 << 8) | b0;
        if (z < Q) poly[j++] = z;
      }
      row.push(poly);
    }
    a.push(row);
  }
  return a;
}

/** RejBoundedPoly (Algorithm 31): coefficients in [-η, η] from SHAKE256(seed ‖ index). */
export function rejBoundedPoly(seed: Uint8Array, index: number, eta: number): Poly {
  const x = new Xof("shake256", concat(seed, Uint8Array.of(index & 0xff, index >> 8)), 272);
  const out = newPoly();
  const half = (b: number): number | null => (eta === 2 ? (b < 15 ? 2 - (b % 5) : null) : b < 9 ? 4 - b : null);
  for (let j = 0; j < N;) {
    const z = x.byte();
    const z0 = half(z & 15), z1 = half(z >> 4);
    if (z0 !== null) out[j++] = z0;
    if (z1 !== null && j < N) out[j++] = z1;
  }
  return out;
}

/** SampleInBall (Algorithm 29), the final FIPS 204 form: the whole c̃ is hashed. Coefficients in {-1, 0, 1}. */
export function sampleInBall(ctilde: Uint8Array, tau: number): Poly {
  const x = new Xof("shake256", ctilde, 136);
  const s = x.bytes(8);
  const c = newPoly();
  for (let i = N - tau, bit = 0; i < N; i++, bit++) {
    let j = x.byte();
    while (j > i) j = x.byte();
    c[i] = c[j]!;
    c[j] = ((s[bit >> 3]! >> (bit & 7)) & 1) === 1 ? -1 : 1;
  }
  return c;
}

// --- Rounding and hints (FIPS 204 Algorithms 35-39) ------------------------------------------------------------------

/** Power2Round (Algorithm 35): r = r1·2^d + r0 with r0 in (-2^(d-1), 2^(d-1)]. Returns r1. */
export function power2RoundHigh(r: number): number {
  const rp = modQ(r);
  let r0 = rp % (1 << D);
  if (r0 > 1 << (D - 1)) r0 -= 1 << D;
  return (rp - r0) / (1 << D);
}

/** Decompose (Algorithm 36): [r1, r0]. */
export function decompose(r: number, gamma2: number): [number, number] {
  const rp = modQ(r);
  const a = 2 * gamma2;
  let r0 = rp % a;
  if (r0 > a / 2) r0 -= a;
  if (rp - r0 === Q - 1) return [0, r0 - 1];
  return [(rp - r0) / a, r0];
}

export const highBits = (r: number, gamma2: number): number => decompose(r, gamma2)[0];

/** HighBits of a vector. */
export const highBitsVec = (w: PolyVec, gamma2: number): PolyVec => w.map((p) => { const o = newPoly(); for (let i = 0; i < N; i++) o[i] = highBits(p[i]!, gamma2); return o; });

// --- Encodings (FIPS 204 Algorithms 16-28) ---------------------------------------------------------------------------

/** SimpleBitPack-style little-endian packing of values in [0, 2^bits). */
export function packBits(values: ArrayLike<number>, bits: number): Uint8Array {
  const out = new Uint8Array(Math.ceil((values.length * bits) / 8));
  let acc = 0, accBits = 0, o = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v < 0 || v >= 2 ** bits || !Number.isInteger(v)) throw new RangeError(`a value does not fit ${bits} bits`);
    acc += v * 2 ** accBits;
    accBits += bits;
    while (accBits >= 8) { out[o++] = acc % 256; acc = Math.floor(acc / 256); accBits -= 8; }
  }
  if (accBits > 0) out[o] = acc;
  return out;
}

export function unpackBits(bytes: Uint8Array, bits: number, count: number): number[] {
  if (bytes.length !== Math.ceil((count * bits) / 8)) throw new RangeError(`expected ${Math.ceil((count * bits) / 8)} bytes, got ${bytes.length}`);
  const out: number[] = [];
  let acc = 0, accBits = 0, i = 0;
  while (out.length < count) {
    while (accBits < bits) { acc += bytes[i++]! * 2 ** accBits; accBits += 8; }
    const v = acc % 2 ** bits;
    out.push(v);
    acc = Math.floor(acc / 2 ** bits);
    accBits -= bits;
  }
  return out;
}

const bitlen = (x: number): number => (x === 0 ? 0 : Math.floor(Math.log2(x)) + 1);

/** pkEncode (Algorithm 22): ρ ‖ SimpleBitPack(t1[i], 2^(bitlen(q-1)-d) - 1). */
export function pkEncode(rho: Uint8Array, t1: PolyVec): Uint8Array {
  return concat(rho, ...t1.map((p) => packBits(p, bitlen(Q - 1) - D)));
}

/** w1Encode (Algorithm 28). */
export function w1Encode(w1: PolyVec, gamma2: number): Uint8Array {
  const bits = bitlen((Q - 1) / (2 * gamma2) - 1);
  return concat(...w1.map((p) => packBits(p, bits)));
}

/** sigEncode (Algorithm 26): c̃ ‖ BitPack(z[i], γ1-1, γ1) ‖ HintBitPack(h). z centered, h in {0,1}. */
export function sigEncode(ctilde: Uint8Array, z: PolyVec, h: PolyVec, p: MlDsaParams): Uint8Array {
  const zBits = bitlen(2 * p.gamma1 - 1);
  const zEnc = z.map((poly) => packBits(Array.from(poly, (c) => p.gamma1 - c), zBits));
  const y = new Uint8Array(p.omega + p.k);
  let index = 0;
  h.forEach((poly, i) => {
    for (let j = 0; j < N; j++) if (poly[j] !== 0) { if (index >= p.omega) throw new RangeError("more than ω hints"); y[index++] = j; }
    y[p.omega + i] = index;
  });
  return concat(ctilde, ...zEnc, y);
}

/** Signed 24-bit little-endian packing (the prototype's own wire format for partial responses; lossless below 2^23). */
export function packSigned24(v: PolyVec): Uint8Array {
  return packBits(v.flatMap((p) => Array.from(p, (c) => { if (c <= -(1 << 23) || c >= 1 << 23) throw new RangeError("a coefficient does not fit 24 bits"); return c < 0 ? c + (1 << 24) : c; })), 24);
}
export function unpackSigned24(bytes: Uint8Array, polys: number): PolyVec {
  const flat = unpackBits(bytes, 24, polys * N);
  return Array.from({ length: polys }, (_, i) => Int32Array.from(flat.slice(i * N, (i + 1) * N), (c) => (c >= 1 << 23 ? c - (1 << 24) : c)));
}

/** 23-bit packing of a vector mod q (the prototype's wire format for commitments w_i, as the paper's PolyQSize). */
export const packModQ = (v: PolyVec): Uint8Array => packBits(v.flatMap((p) => Array.from(p)), 23);
export function unpackModQ(bytes: Uint8Array, polys: number): PolyVec {
  const flat = unpackBits(bytes, 23, polys * N);
  if (flat.some((c) => c >= Q)) throw new RangeError("a coefficient is not below q");
  return Array.from({ length: polys }, (_, i) => Int32Array.from(flat.slice(i * N, (i + 1) * N)));
}
