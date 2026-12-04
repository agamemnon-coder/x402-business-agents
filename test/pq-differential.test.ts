// Differential tests (docs/security/pq-assurance.md): @noble/post-quantum against an independent implementation, the
// platform's own ML-DSA and SLH-DSA (OpenSSL 3.5 through node:crypto), for random keys, messages, contexts and
// mutations (fast-check, one seed: test/support/fastCheckSeed.ts). What each side can do is found out here, never
// assumed:
//   Node 22.23.5 (OpenSSL 3.5.9, CI)  verifies ML-DSA and SLH-DSA keys imported as SPKI, with an empty context only (it
//                                     ignores a context); cannot generate or sign
//   Node 24                           also signs, and honours a FIPS 204/205 context
// So: noble signs and OpenSSL verifies (everywhere); OpenSSL signs and noble verifies (Node 24); both refuse the same
// mutated signatures, wrong keys and wrong messages; and every committed Wycheproof and ACVP verification case gives
// OpenSSL the verdict it gives noble. Tests a side cannot run here are skipped, with the reason in their name.
import { createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_192s } from "@noble/post-quantum/slh-dsa.js";
import { beforeAll, describe, expect, it } from "vitest";
import { ML_DSA_LEVELS, mlDsaSpkiDer, mlDsaVerifyDual, pqVerifyStatus, resetPqVerifyForTests, setPqDualVerify, type MlDsaLevel } from "../src/crypto/pqVerify.js";
import { FIXTURE_DIR } from "../scripts/pq-vectors-fetch.js";
import type { AcvpGroup, VectorFile, WyGroup } from "../scripts/pq-vectors.js";

const NOBLE = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;
const LEVELS = [44, 65, 87] as const;
const root = new URL("..", import.meta.url).pathname;
const hex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));

/** SLH-DSA-SHA2-192s SPKI: SEQUENCE { SEQUENCE { OID 2.16.840.1.101.3.4.3.22 }, BIT STRING { 00 || pk (48) } } (RFC 9909). */
const slhSpki = (pk: Uint8Array) => Buffer.concat([Buffer.from("3040300b0609608648016503040316033100", "hex"), pk]);

function importMlDsa(level: MlDsaLevel, pk: Uint8Array): KeyObject | null {
  try { return createPublicKey({ key: Buffer.from(mlDsaSpkiDer(level, pk)), format: "der", type: "spki" }); } catch { return null; }
}
/** OpenSSL's verdict: false for a refusal of any kind (a key it will not import, a shape it throws on). */
function osslVerify(key: KeyObject | null, msg: Uint8Array, sig: Uint8Array, context?: Uint8Array): boolean {
  if (!key) return false;
  try { return nodeVerify(null, msg, context && context.length ? { key, context } as never : key, sig); } catch { return false; }
}
function nobleVerify(level: MlDsaLevel, pk: Uint8Array, msg: Uint8Array, sig: Uint8Array, context?: Uint8Array): boolean {
  try { return NOBLE[level].verify(sig, msg, pk, context && context.length ? { context } : undefined); } catch { return false; }
}

// What this Node's OpenSSL can do, found out with noble-made keys (deterministic, from a fixed seed).
const probe = (() => {
  const seed = new Uint8Array(32).fill(7), msg = new TextEncoder().encode("probe"), ctx = new TextEncoder().encode("ctx");
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  const key = importMlDsa(65, publicKey);
  const verify = osslVerify(key, msg, ml_dsa65.sign(msg, secretKey, { extraEntropy: false }));
  const withCtx = ml_dsa65.sign(msg, secretKey, { context: ctx, extraEntropy: false });
  const context = verify && osslVerify(key, msg, withCtx, ctx) && !osslVerify(key, msg, withCtx);
  let signs = false;
  try { generateKeyPairSync("ml-dsa-65" as never); signs = true; } catch { /* Node 22: no ML-DSA key generation */ }
  return { verify, context, signs };
})();
const node = `Node ${process.versions.node}, OpenSSL ${process.versions.openssl}`;

/** Flips one bit of a copy. */
const flip = (u: Uint8Array, bit: number) => { const c = u.slice(); c[(bit >> 3) % c.length]! ^= 1 << (bit & 7); return c; };

describe(`what OpenSSL can do here (${node})`, () => {
  it("verifies ML-DSA (the differential tests below need it; Node 22.23.5 and later do)", () => {
    expect(probe.verify).toBe(true);
  });
});

describe("noble signs, OpenSSL verifies; both refuse the same mutations (empty context)", () => {
  for (const level of LEVELS) {
    it(`ML-DSA-${level}: random keys and messages, deterministic and hedged; any flipped bit, another key, another message refused by both`, () => {
      fc.assert(fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }), fc.uint8Array({ maxLength: 1024 }), fc.boolean(), fc.nat(), fc.uint8Array({ minLength: 1, maxLength: 64 }),
        (seed, msg, hedged, bit, other) => {
          const { publicKey, secretKey } = NOBLE[level].keygen(seed);
          const sig = NOBLE[level].sign(msg, secretKey, hedged ? {} : { extraEntropy: false });
          const key = importMlDsa(level, publicKey);
          expect(osslVerify(key, msg, sig)).toBe(true);
          const bad = flip(sig, bit % (sig.length * 8));
          expect([nobleVerify(level, publicKey, msg, bad), osslVerify(key, msg, bad)]).toEqual([false, false]);
          const otherMsg = Buffer.concat([msg, other]);
          expect([nobleVerify(level, publicKey, otherMsg, sig), osslVerify(key, otherMsg, sig)]).toEqual([false, false]);
          const otherKey = NOBLE[level].keygen(flip(seed, bit % 256)).publicKey;
          expect([nobleVerify(level, otherKey, msg, sig), osslVerify(importMlDsa(level, otherKey), msg, sig)]).toEqual([false, false]);
        }), { numRuns: 40 });
    });
  }

  it("the SPKI Purser builds is the one Wycheproof gives for each key (RFC 9881), byte for byte", () => {
    for (const level of LEVELS) {
      const f = JSON.parse(readFileSync(join(root, FIXTURE_DIR, `wycheproof-mldsa-${level}-verify.json`), "utf8")) as VectorFile<WyGroup>;
      let n = 0;
      for (const g of f.testGroups) {
        const pk = hex(g.publicKey!);
        if (pk.length !== ML_DSA_LEVELS[level].publicKey) continue; // the wrong-length keys have no SPKI to compare
        expect(Buffer.from(mlDsaSpkiDer(level, pk)).toString("hex")).toBe(g.publicKeyDer!.toLowerCase());
        n++;
      }
      expect(n).toBeGreaterThanOrEqual(10);
    }
  });
});

describe.skipIf(!probe.context)(`with a FIPS 204 context (${probe.context ? "this OpenSSL honours it" : `skipped: ${node} ignores a context`})`, () => {
  for (const level of LEVELS) {
    it(`ML-DSA-${level}: noble signs under a random context (0 to 255 bytes); OpenSSL verifies under it and refuses any other`, () => {
      fc.assert(fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), fc.uint8Array({ maxLength: 256 }), fc.uint8Array({ maxLength: 255 }), fc.uint8Array({ maxLength: 255 }),
        (seed, msg, ctx, ctx2) => {
          const { publicKey, secretKey } = NOBLE[level].keygen(seed);
          const sig = NOBLE[level].sign(msg, secretKey, { context: ctx });
          const key = importMlDsa(level, publicKey);
          expect(osslVerify(key, msg, sig, ctx)).toBe(true);
          if (Buffer.compare(ctx, ctx2) !== 0) expect([nobleVerify(level, publicKey, msg, sig, ctx2), osslVerify(key, msg, sig, ctx2)]).toEqual([false, false]);
        }), { numRuns: 25 });
    });
  }
});

describe.skipIf(!probe.signs)(`OpenSSL signs, noble verifies (${probe.signs ? "this Node generates and signs ML-DSA" : `skipped: ${node} cannot generate or sign ML-DSA`})`, () => {
  for (const level of LEVELS) {
    it(`ML-DSA-${level}: OpenSSL's keys and signatures (hedged, as OpenSSL signs by default), with and without a context`, () => {
      const { publicKey, privateKey } = generateKeyPairSync(`ml-dsa-${level}` as never) as unknown as { publicKey: KeyObject; privateKey: KeyObject };
      const spki = publicKey.export({ format: "der", type: "spki" });
      const pk = new Uint8Array(spki.subarray(spki.length - ML_DSA_LEVELS[level].publicKey));
      expect(Buffer.from(mlDsaSpkiDer(level, pk)).equals(spki)).toBe(true);
      fc.assert(fc.property(fc.uint8Array({ maxLength: 1024 }), fc.uint8Array({ maxLength: 255 }), fc.nat(), (msg, ctx, bit) => {
        const sig = new Uint8Array(probe.context ? nodeSign(null, msg, { key: privateKey, context: ctx } as never) : nodeSign(null, msg, privateKey));
        const c = probe.context ? ctx : undefined;
        expect(nobleVerify(level, pk, msg, sig, c)).toBe(true);
        const bad = flip(sig, bit % (sig.length * 8));
        expect([nobleVerify(level, pk, msg, bad, c), osslVerify(publicKey, msg, bad, c)]).toEqual([false, false]);
      }), { numRuns: 30 });
    });
  }
});

describe("SLH-DSA-SHA2-192s: noble's signature, OpenSSL's verdict; mutations refused by both", () => {
  // One signature (seconds in JavaScript), then many cheap mutations of it.
  let pk: Uint8Array, msg: Uint8Array, sig: Uint8Array, key: KeyObject | null;
  beforeAll(() => {
    const k = slh_dsa_sha2_192s.keygen(new Uint8Array(72).fill(3));
    pk = k.publicKey;
    msg = new TextEncoder().encode("purser.anchor-root/v1 differential");
    sig = slh_dsa_sha2_192s.sign(msg, k.secretKey, { extraEntropy: false });
    try { key = createPublicKey({ key: slhSpki(pk), format: "der", type: "spki" }); } catch { key = null; }
  }, 120_000);
  const slhVerify = (m: Uint8Array, s: Uint8Array) => { try { return slh_dsa_sha2_192s.verify(s, m, pk); } catch { return false; } };

  it("OpenSSL verifies noble's signature", () => {
    expect(key).not.toBeNull();
    expect(osslVerify(key, msg, sig)).toBe(true);
  });

  it("any flipped bit, a truncated or extended signature, another message: both refuse", () => {
    fc.assert(fc.property(fc.nat(), fc.integer({ min: -64, max: 64 }), (bit, cut) => {
      const bad = flip(sig, bit % (sig.length * 8));
      expect([slhVerify(msg, bad), osslVerify(key, msg, bad)]).toEqual([false, false]);
      if (cut !== 0) {
        const resized = cut < 0 ? sig.slice(0, sig.length + cut) : Buffer.concat([sig, new Uint8Array(cut)]);
        expect([slhVerify(msg, resized), osslVerify(key, msg, resized)]).toEqual([false, false]);
      }
      const other = flip(msg, bit % (msg.length * 8));
      expect([slhVerify(other, sig), osslVerify(key, other, sig)]).toEqual([false, false]);
    }), { numRuns: 60 });
  }, 60_000);
});

describe("every committed verification vector gives OpenSSL the verdict it gives noble", () => {
  for (const level of LEVELS) {
    it(`Wycheproof ML-DSA-${level} verify: OpenSSL agrees with the expected result on every case it can check here`, () => {
      const f = JSON.parse(readFileSync(join(root, FIXTURE_DIR, `wycheproof-mldsa-${level}-verify.json`), "utf8")) as VectorFile<WyGroup>;
      let checked = 0;
      const wrong: string[] = [];
      for (const g of f.testGroups) {
        let key: KeyObject | null = null;
        try { key = createPublicKey({ key: Buffer.from(g.publicKeyDer!, "hex"), format: "der", type: "spki" }); } catch { /* an invalid key: refused */ }
        for (const t of g.tests) {
          const ctx = t.ctx === undefined ? new Uint8Array(0) : hex(t.ctx);
          if (ctx.length > 0 && !probe.context) continue;
          if (ctx.length > 255) continue; // node:crypto refuses such a context before OpenSSL sees it; the wrapper refuses it too
          const says = osslVerify(key, hex(t.msg!), hex(t.sig!), ctx);
          if (says !== (t.result === "valid")) wrong.push(`tcId ${t.tcId} (${t.comment}): OpenSSL ${says}`);
          checked++;
        }
      }
      expect(wrong).toEqual([]);
      expect(checked).toBeGreaterThan(40);
    });
  }

  it("ACVP ML-DSA sigVer, external pure interface: OpenSSL agrees on every case it can check here", () => {
    const f = JSON.parse(readFileSync(join(root, FIXTURE_DIR, "acvp-ml-dsa-sigver.json"), "utf8")) as VectorFile<AcvpGroup>;
    let checked = 0;
    for (const g of f.testGroups.filter((x) => x.signatureInterface === "external" && x.preHash === "pure")) {
      const level = Number(g.parameterSet.slice(7)) as MlDsaLevel;
      for (const t of g.tests) {
        const ctx = hex(t.context as string);
        if (ctx.length > 0 && !probe.context) continue;
        expect(osslVerify(importMlDsa(level, hex(t.pk as string)), hex(t.message as string), hex(t.signature as string), ctx), `tcId ${t.tcId}`).toBe(t.testPassed);
        checked++;
      }
    }
    if (probe.context) expect(checked).toBe(15);
  });
});

describe("the dual verifier (src/crypto/pqVerify.ts) over every committed Wycheproof case", () => {
  it("gives the expected verdict, never throws, and its two sides never disagree", () => {
    resetPqVerifyForTests();
    setPqDualVerify("on");
    for (const level of LEVELS) {
      const f = JSON.parse(readFileSync(join(root, FIXTURE_DIR, `wycheproof-mldsa-${level}-verify.json`), "utf8")) as VectorFile<WyGroup>;
      for (const g of f.testGroups) for (const t of g.tests) {
        const r = mlDsaVerifyDual({ level, publicKey: hex(g.publicKey!), message: hex(t.msg!), signature: hex(t.sig!), ...(t.ctx === undefined ? {} : { context: hex(t.ctx) }), noble: NOBLE[level], where: "test" });
        expect(r, `ML-DSA-${level} tcId ${t.tcId} (${t.comment})`).toBe(t.result === "valid");
      }
    }
    const s = pqVerifyStatus();
    expect(s.counts.disagreements).toBe(0);
    expect(s.counts.dual).toBeGreaterThan(100); // OpenSSL took part (empty contexts at least)
    for (const level of LEVELS) expect(s.native[level]).toMatchObject({ verify: true, context: probe.context });
    setPqDualVerify(null);
  });
});
