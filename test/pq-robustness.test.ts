// Robustness of Purser's ML-DSA verifiers (docs/security/pq-assurance.md): malformed public keys, signatures of the
// wrong length, hint encodings FIPS 204 forbids (Algorithm 21, HintBitUnpack: counts over omega or going back,
// positions not strictly increasing, non-zero padding; the checks that make an encoding unique, so a signature cannot be
// re-encoded into another valid one), a z coefficient at the norm bound, contexts over 255 bytes, and arbitrary bytes.
// @noble/post-quantum may throw on malformed input (its API; a refusal); Purser's verifiers (src/crypto/pqVerify.ts,
// src/passkey/mlDsa.ts, src/audit/pq.ts) must answer false and never throw; and nothing here is ever accepted, by
// noble, by the platform's ML-DSA (OpenSSL) or by the dual verifier.
import { createPublicKey, verify as nodeVerify, type KeyObject } from "node:crypto";
import fc from "fast-check";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadPq, mlDsaFromSeed, pqSign, pqVerify } from "../src/audit/pq.js";
import { ML_DSA_LEVELS, mlDsaSpkiDer, mlDsaVerifyDual, pqVerifyStatus, resetPqVerifyForTests, type MlDsaLevel } from "../src/crypto/pqVerify.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies } from "../src/passkey/mlDsa.js";

const NOBLE = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;
const COSE = { 44: -48, 65: -49, 87: -50 } as const;
/** FIPS 204 Table 1: c-tilde bytes (lambda/4), omega (most hints), k (rows); z fills the rest. */
const SHAPE = { 44: { ct: 32, omega: 80, k: 4 }, 65: { ct: 48, omega: 55, k: 6 }, 87: { ct: 64, omega: 75, k: 8 } } as const;
const LEVELS = [44, 65, 87] as const;
const enc = new TextEncoder();

beforeAll(async () => {
  expect(await loadPasskeyMlDsa()).toBe(true);
  expect(await loadPq()).toBe(true);
  resetPqVerifyForTests();
});

/** Every verifier's answer for one input: never true; Purser's never a throw. */
function allRefuse(level: MlDsaLevel, pk: Uint8Array, msg: Uint8Array, sig: Uint8Array, context?: Uint8Array): void {
  let raw: boolean | "threw";
  try { raw = NOBLE[level].verify(sig, msg, pk, context ? { context } : undefined); } catch { raw = "threw"; }
  expect(raw).not.toBe(true);
  let native: boolean;
  try {
    const key: KeyObject = createPublicKey({ key: Buffer.from(mlDsaSpkiDer(level, pk)), format: "der", type: "spki" });
    native = nodeVerify(null, msg, context?.length ? ({ key, context } as never) : key, sig);
  } catch { native = false; }
  if (!context?.length) expect(native).toBe(false); // (Node 22 ignores a context: its verdict is meaningful only without one)
  expect(() => mlDsaVerifyDual({ level, publicKey: pk, message: msg, signature: sig, ...(context ? { context } : {}), noble: NOBLE[level], where: "fuzz" })).not.toThrow();
  expect(mlDsaVerifyDual({ level, publicKey: pk, message: msg, signature: sig, ...(context ? { context } : {}), noble: NOBLE[level], where: "fuzz" })).toBe(false);
  if (!context) {
    const params = ML_DSA_COSE[COSE[level]]!;
    expect(() => mlDsaVerifies({ alg: COSE[level], params, pub: pk }, msg, sig)).not.toThrow();
    expect(mlDsaVerifies({ alg: COSE[level], params, pub: pk }, msg, sig)).toBe(false);
  }
}

/** A key and a signature whose hint section has two hints in one polynomial (the strict-order check needs two). */
function signedWithHints(level: MlDsaLevel) {
  const { publicKey, secretKey } = NOBLE[level].keygen(new Uint8Array(32).fill(level));
  const { omega, k } = SHAPE[level];
  for (let i = 0; ; i++) {
    const msg = enc.encode(`hints ${i}`);
    const sig = NOBLE[level].sign(msg, secretKey, { extraEntropy: false });
    const h = sig.subarray(sig.length - omega - k);
    const counts = Array.from(h.subarray(omega));
    const per = counts.map((c, j) => c - (j === 0 ? 0 : counts[j - 1]!));
    const poly = per.findIndex((n) => n >= 2);
    if (poly >= 0 && counts[k - 1]! < omega) return { publicKey, msg, sig, counts, poly };
  }
}

describe("the hint encoding FIPS 204 forbids (Algorithm 21) is refused by every verifier", () => {
  for (const level of LEVELS) {
    it(`ML-DSA-${level}`, () => {
      const { publicKey, msg, sig, counts, poly } = signedWithHints(level);
      const { omega, k } = SHAPE[level];
      const H = sig.length - omega - k; // where the hint section starts
      expect(NOBLE[level].verify(sig, msg, publicKey)).toBe(true);
      const total = counts[k - 1]!;
      const start = poly === 0 ? 0 : counts[poly - 1]!;
      const mutate = (f: (s: Uint8Array) => void) => { const s = sig.slice(); f(s); return s; };
      const cases: [string, Uint8Array][] = [
        ["a count over omega", mutate((s) => { s[H + omega + k - 1] = omega + 1; })],
        ["a count going back", mutate((s) => { s[H + omega + poly] = start; for (let j = poly + 1; j < k; j++) s[H + omega + j] = Math.max(start, s[H + omega + j]! - 1); })],
        ["positions not strictly increasing (two swapped)", mutate((s) => { const a = s[H + start]!; s[H + start] = s[H + start + 1]!; s[H + start + 1] = a; })],
        ["a position repeated", mutate((s) => { s[H + start + 1] = s[H + start]!; })],
        ["non-zero padding after the last hint", mutate((s) => { s[H + omega - 1] = 1; })],
        ["padding set to the next position", mutate((s) => { s[H + total] = 255; })],
        ["a z coefficient at the norm bound (z = gamma1)", mutate((s) => { s[SHAPE[level].ct] = 0; s[SHAPE[level].ct + 1] = 0; s[SHAPE[level].ct + 2]! &= 0xf0; })],
      ];
      for (const [what, bad] of cases) {
        expect(Buffer.compare(bad, sig), what).not.toBe(0);
        allRefuse(level, publicKey, msg, bad);
      }
    });
  }

  it("ML-DSA-65: every single-bit flip of c-tilde and of the hint section is refused by noble and OpenSSL (no malleable bit)", () => {
    const { publicKey, msg, sig } = signedWithHints(65);
    const key = createPublicKey({ key: Buffer.from(mlDsaSpkiDer(65, publicKey)), format: "der", type: "spki" });
    const { ct, omega, k } = SHAPE[65];
    const bits = [...Array(ct * 8).keys(), ...Array.from({ length: (omega + k) * 8 }, (_, i) => (sig.length - omega - k) * 8 + i)];
    const accepted: number[] = [];
    for (const b of bits) {
      const s = sig.slice();
      s[b >> 3]! ^= 1 << (b & 7);
      let n: boolean;
      try { n = ml_dsa65.verify(s, msg, publicKey); } catch { n = false; }
      if (n || nodeVerify(null, msg, key, s)) accepted.push(b);
    }
    expect(accepted).toEqual([]);
  }, 60_000);
});

describe("malformed keys, signatures and contexts: refused, never thrown, never accepted", () => {
  for (const level of LEVELS) {
    const p = ML_DSA_LEVELS[level];
    const { publicKey, secretKey } = NOBLE[level].keygen(new Uint8Array(32).fill(1));
    const msg = enc.encode("terms_sha256 challenge");
    const sig = NOBLE[level].sign(msg, secretKey);

    it(`ML-DSA-${level}: public keys of every wrong length, and right-length keys that are zero, all-ones or random`, () => {
      fc.assert(fc.property(fc.oneof(
        fc.integer({ min: 0, max: 3 * p.publicKey }).filter((n) => n !== p.publicKey).map((n) => new Uint8Array(n).fill(0x5a)),
        fc.constantFrom(new Uint8Array(p.publicKey), new Uint8Array(p.publicKey).fill(0xff), publicKey.subarray(0, p.publicKey - 1), new Uint8Array([...publicKey, 0])),
        fc.uint8Array({ minLength: p.publicKey, maxLength: p.publicKey }),
      ), (pk) => allRefuse(level, pk, msg, sig)), { numRuns: 60 });
    });

    it(`ML-DSA-${level}: signatures of every wrong length, truncated, extended, zero, all-ones or random`, () => {
      fc.assert(fc.property(fc.oneof(
        fc.integer({ min: 0, max: 2 * p.signature }).filter((n) => n !== p.signature).map((n) => new Uint8Array(n).fill(0xa5)),
        fc.integer({ min: 1, max: 64 }).map((n) => sig.subarray(0, p.signature - n)),
        fc.integer({ min: 1, max: 64 }).map((n) => new Uint8Array([...sig, ...new Uint8Array(n)])),
        fc.constantFrom(new Uint8Array(p.signature), new Uint8Array(p.signature).fill(0xff)),
        fc.uint8Array({ minLength: p.signature, maxLength: p.signature }),
      ), (s) => allRefuse(level, publicKey, msg, s)), { numRuns: 60 });
    });

    it(`ML-DSA-${level}: a context over 255 bytes is refused (FIPS 204 allows 0 to 255)`, () => {
      const ctx = new Uint8Array(256).fill(1);
      expect(() => NOBLE[level].sign(msg, secretKey, { context: ctx })).toThrow();
      allRefuse(level, publicKey, msg, sig, ctx);
      fc.assert(fc.property(fc.integer({ min: 256, max: 4096 }), (n) => {
        expect(mlDsaVerifyDual({ level, publicKey, message: msg, signature: sig, context: new Uint8Array(n), noble: NOBLE[level], where: "fuzz" })).toBe(false);
      }), { numRuns: 20 });
    });

    it(`ML-DSA-${level}: arbitrary bytes for key, message, signature and context never pass and never throw`, () => {
      fc.assert(fc.property(fc.uint8Array({ maxLength: 3000 }), fc.uint8Array({ maxLength: 64 }), fc.uint8Array({ maxLength: 5000 }), fc.uint8Array({ maxLength: 300 }), (pk, m, s, ctx) => {
        expect(mlDsaVerifyDual({ level, publicKey: pk, message: m, signature: s, context: ctx, noble: NOBLE[level], where: "fuzz" })).toBe(false);
      }), { numRuns: 100 });
    });
  }

  it("a hybrid record's ML-DSA-65 half (src/audit/pq.ts): any string for signature and key is false, never a throw", () => {
    const k = mlDsaFromSeed(new Uint8Array(32).fill(4));
    const sig = pqSign("intent", "{}", k);
    expect(pqVerify("intent", "{}", sig, k.publicKey)).toBe(true);
    fc.assert(fc.property(fc.string({ maxLength: 5000 }), fc.string({ maxLength: 3000 }), (s, pk) => {
      expect(() => pqVerify("intent", "{}", s, pk)).not.toThrow();
      expect(pqVerify("intent", "{}", s, pk)).toBe(false);
      expect(pqVerify("intent", "{}", s, k.publicKey)).toBe(false);
    }), { numRuns: 100 });
    expect(pqVerify("intent", "{}", `${sig.slice(0, -2)}A=`, k.publicKey)).toBe(false);
  });

  it("no disagreement between the two implementations in all of the above", () => {
    expect(pqVerifyStatus().counts.disagreements).toBe(0);
  });
});
