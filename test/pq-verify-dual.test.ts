// Dual-implementation ML-DSA verification (src/crypto/pqVerify.ts; docs/security/pq-assurance.md): what it protects
// against, shown by breaking one side. With @noble/post-quantum made to accept every signature (as a verification bug
// would), a forged post-quantum passkey signature is still refused by the execution guard's check
// (src/passkey/mlDsa.ts mlDsaVerifies), the disagreement is an integrity alarm, and with dual verification off the
// same forgery passes: the protection is the second implementation, nothing else. The other way round (noble refuses a
// good signature the platform accepts) is refused as well: disagreement never passes. A hybrid checkpoint's ML-DSA-65
// half (src/audit/pq.ts) carries a context: dual where this Node's OpenSSL honours it (Node 24), noble alone and said
// so where it does not (Node 22).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const broken = vi.hoisted(() => ({ acceptAll: false, refuseAll: false }));
vi.mock("@noble/post-quantum/ml-dsa.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@noble/post-quantum/ml-dsa.js")>();
  const wrap = (a: typeof real.ml_dsa65) => ({
    ...a,
    keygen: a.keygen, sign: a.sign,
    verify: (...args: Parameters<typeof a.verify>) => (broken.acceptAll ? true : broken.refuseAll ? false : a.verify(...args)),
  });
  return { ...real, ml_dsa44: wrap(real.ml_dsa44), ml_dsa65: wrap(real.ml_dsa65), ml_dsa87: wrap(real.ml_dsa87) };
});

import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { onPqDisagreement, pqDualMode, pqVerifyStatus, resetPqVerifyForTests, setPqDualVerify, mlDsaVerifyDual, type PqDisagreement } from "../src/crypto/pqVerify.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies } from "../src/passkey/mlDsa.js";
import { loadPq, mlDsaFromSeed, pqSign, pqVerify } from "../src/audit/pq.js";

const enc = new TextEncoder();
const alarms: PqDisagreement[] = [];
let off: () => void = () => {};
beforeAll(async () => {
  expect(await loadPasskeyMlDsa()).toBe(true);
  expect(await loadPq()).toBe(true);
});
afterEach(() => {
  broken.acceptAll = broken.refuseAll = false;
  setPqDualVerify(null);
  off();
  alarms.length = 0;
});
const listen = () => { off = onPqDisagreement((e) => alarms.push(e)); };

const NOBLE = { [-48]: ml_dsa44, [-49]: ml_dsa65, [-50]: ml_dsa87 } as const;

describe("a post-quantum passkey signature (the execution guard's check)", () => {
  for (const alg of [-48, -49, -50] as const) {
    const params = ML_DSA_COSE[alg]!;
    const { publicKey, secretKey } = NOBLE[alg].keygen(new Uint8Array(32).fill(Math.abs(alg)));
    const key = { alg, params, pub: publicKey };
    const data = enc.encode("authenticatorData || SHA-256(clientDataJSON) over the terms' challenge");
    const good = NOBLE[alg].sign(data, secretKey);
    const forged = new Uint8Array(params.signature).fill(0x41);

    it(`${params.name}: a good signature verifies, checked by both implementations`, () => {
      resetPqVerifyForTests();
      expect(mlDsaVerifies(key, data, good)).toBe(true);
      const s = pqVerifyStatus();
      expect(s.mode).toBe("on");
      expect(s.native[Number(params.name.slice(7)) as 44]).toMatchObject({ verify: true });
      expect(s.counts).toMatchObject({ dual: 1, agreed: 1, disagreements: 0 });
    });

    it(`${params.name}: with noble broken to accept anything, a forgery is REFUSED, and the disagreement is an integrity alarm`, () => {
      listen();
      broken.acceptAll = true;
      expect(mlDsaVerifies(key, data, forged)).toBe(false);
      expect(mlDsaVerifies(key, enc.encode("one changed cent"), good)).toBe(false);
      expect(alarms).toHaveLength(2);
      expect(alarms[0]).toMatchObject({ kind: "integrity.alarm", event: "pq.verify_disagreement", alg: params.name, where: "passkey", noble: true, native: false, context_bytes: 0 });
      expect(JSON.stringify(alarms)).not.toContain(Buffer.from(forged).toString("hex").slice(0, 64)); // no signature bytes in the log
    });

    it(`${params.name}: dual verification off, the same broken noble lets the forgery through (what the second implementation stops)`, () => {
      setPqDualVerify("off");
      broken.acceptAll = true;
      expect(pqDualMode()).toBe("off");
      expect(mlDsaVerifies(key, data, forged)).toBe(true);
    });

    it(`${params.name}: noble refusing a good signature that the platform accepts is refused too (disagreement never passes)`, () => {
      listen();
      broken.refuseAll = true;
      expect(mlDsaVerifies(key, data, good)).toBe(false);
      expect(alarms[0]).toMatchObject({ noble: false, native: true });
    });
  }

  it("PURSER_PQ_DUAL_VERIFY=off turns it off; anything else (or nothing) leaves it on", () => {
    const prev = process.env.PURSER_PQ_DUAL_VERIFY;
    try {
      for (const [v, mode] of [["off", "off"], ["0", "off"], ["false", "off"], ["on", "on"], ["", "on"], ["yes", "on"]] as const) {
        process.env.PURSER_PQ_DUAL_VERIFY = v;
        expect(pqDualMode(), v).toBe(mode);
      }
      delete process.env.PURSER_PQ_DUAL_VERIFY;
      expect(pqDualMode()).toBe("on");
    } finally {
      if (prev === undefined) delete process.env.PURSER_PQ_DUAL_VERIFY; else process.env.PURSER_PQ_DUAL_VERIFY = prev;
    }
  });
});

describe("a hybrid record's ML-DSA-65 half (src/audit/pq.ts, under a FIPS 204 context)", () => {
  // Made in the tests, after beforeAll's loadPq(): src/audit/pq.ts then holds the (breakable) mocked noble.
  const signer = () => mlDsaFromSeed(new Uint8Array(32).fill(9));
  const msg = '{"schema":"purser.checkpoint/v1","head":"…"}';

  it("verifies; checked by both where this OpenSSL honours a context, by noble alone (and said so) where it does not", () => {
    resetPqVerifyForTests();
    const k = signer(), sig = pqSign("checkpoint", msg, k);
    expect(pqVerify("checkpoint", msg, sig, k.publicKey)).toBe(true);
    expect(pqVerify("manifest", msg, sig, k.publicKey)).toBe(false); // another kind of record's context
    const s = pqVerifyStatus();
    if (s.native[65]?.context) expect(s.counts.single).toBe(0);
    else expect(s.native[65]).toMatchObject({ verify: true, context: false, why: expect.stringMatching(/context/) });
  });

  it("with noble broken to accept anything: refused where OpenSSL honours the context; otherwise only noble stands (the Ed25519 half still must verify)", () => {
    resetPqVerifyForTests();
    const k = signer(), sig = pqSign("checkpoint", msg, k);
    broken.acceptAll = true;
    const forged = Buffer.from(new Uint8Array(3309).fill(1)).toString("base64url");
    const verdict = pqVerify("checkpoint", msg, forged, k.publicKey);
    expect(verdict).toBe(!pqVerifyStatus().native[65]?.context);
    expect(pqVerify("checkpoint", msg, sig, k.publicKey)).toBe(true);
  });
});

describe("mlDsaVerifyDual refuses what is not an ML-DSA check, without asking either side", () => {
  const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32));
  const msg = enc.encode("m"), sig = ml_dsa65.sign(msg, secretKey);
  const base = { level: 65 as const, publicKey, message: msg, signature: sig, noble: ml_dsa65, where: "test" };
  it("a context over 255 bytes, a wrong-length key or signature, an unknown level", () => {
    expect(mlDsaVerifyDual(base)).toBe(true);
    expect(mlDsaVerifyDual({ ...base, context: new Uint8Array(256) })).toBe(false);
    expect(mlDsaVerifyDual({ ...base, publicKey: publicKey.subarray(1) })).toBe(false);
    expect(mlDsaVerifyDual({ ...base, signature: new Uint8Array([...sig, 0]) })).toBe(false);
    expect(mlDsaVerifyDual({ ...base, level: 66 as never })).toBe(false);
    expect(mlDsaVerifyDual({ ...base, signature: "not bytes" as never })).toBe(false);
  });
});

describe("the self-test keeps a native implementation that fails it out", () => {
  const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(2));
  const msg = enc.encode("m"), sig = ml_dsa65.sign(msg, secretKey);
  const check = () => mlDsaVerifyDual({ level: 65, publicKey, message: msg, signature: sig, noble: ml_dsa65, where: "test" });
  /** node:crypto replaced by `fake` for the length of `f`. */
  function withNative(fake: object | undefined, f: () => void): void {
    const real = process.getBuiltinModule.bind(process);
    const spy = vi.spyOn(process, "getBuiltinModule").mockImplementation(((id: string) => (id === "node:crypto" ? fake : real(id))) as never);
    try { resetPqVerifyForTests(); f(); } finally { spy.mockRestore(); resetPqVerifyForTests(); }
  }

  it("one that accepts a changed signature: an integrity alarm, never asked again, noble alone", () => {
    listen();
    withNative({ createPublicKey: () => ({}), verify: () => true }, () => {
      expect(check()).toBe(true);
      expect(check()).toBe(true);
      const s = pqVerifyStatus();
      expect(s.native[65]).toMatchObject({ verify: false, why: expect.stringMatching(/failed the self-test .*changed ACCEPTED/) });
      expect(s.counts).toMatchObject({ single: 2, dual: 0 });
      expect(alarms).toHaveLength(1);
      expect(alarms[0]).toMatchObject({ kind: "integrity.alarm", event: "pq.self_test_failed", alg: "ML-DSA-65", noble: null });
    });
  });

  it("one that refuses a good signature: the same", () => {
    listen();
    withNative({ createPublicKey: () => ({}), verify: () => false }, () => {
      expect(check()).toBe(true);
      expect(pqVerifyStatus().native[65]).toMatchObject({ verify: false, why: expect.stringMatching(/valid REFUSED/) });
      expect(alarms).toHaveLength(1);
    });
  });

  it("one that cannot import an ML-DSA key (an older workerd): noble alone, no alarm", () => {
    listen();
    withNative({ createPublicKey: () => { throw new Error("Failed to parse public key"); }, verify: () => true }, () => {
      expect(check()).toBe(true);
      expect(pqVerifyStatus().native[65]).toMatchObject({ verify: false, why: expect.stringMatching(/cannot import an ML-DSA-65 key/) });
      expect(alarms).toEqual([]);
    });
  });

  it("no node:crypto at all: noble alone", () => {
    withNative(undefined, () => {
      expect(check()).toBe(true);
      expect(pqVerifyStatus().native[65]).toMatchObject({ verify: false, why: "no node:crypto here" });
    });
  });
});
