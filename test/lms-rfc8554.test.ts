// LMS/HSS (RFC 8554; NIST SP 800-208) held to RFC 8554 Appendix F, byte for byte (test/fixtures/lms/, extracted from
// the RFC's text). Verification: both test cases verify, and any changed byte, a truncation, a trailing byte, a wrong
// level count or another message is refused with its reason. Signing primitives: from Test Case 2's published private
// seeds, key generation gives the RFC's public key, and signing with the RFC's randomizers gives the RFC's signature,
// every byte. Breaks if a hash input, a checksum, a path order or a length check drifts from the RFC.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hssVerify, lmsSign, lmsTree, lmsVerify, parseLmsSignature, type LmotsType, type LmsType } from "../src/crypto/lms/hss.js";

const F = JSON.parse(readFileSync(new URL("./fixtures/lms/rfc8554-appendix-f.json", import.meta.url), "utf8")) as Record<"test_case_1" | "test_case_2", { public_key: string; message: string; signature: string; private?: { top: { seed: string; I: string }; second: { seed: string; I: string } } }>;
const hex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const flip = (b: Uint8Array, at: number) => { const c = b.slice(); c[at]! ^= 0x01; return c; };

describe("RFC 8554 Appendix F: verification", () => {
  for (const name of ["test_case_1", "test_case_2"] as const) {
    const tc = F[name];
    const pub = hex(tc.public_key), msg = hex(tc.message), sig = hex(tc.signature);

    it(`${name}: verifies, two levels, with the RFC's leaf indices`, () => {
      const v = hssVerify(pub, msg, sig);
      expect(v).toEqual({ ok: true, levels: 2, q: name === "test_case_1" ? [5, 10] : [3, 4] });
    });

    it(`${name}: another message, a flipped bit anywhere that matters, or another key is refused`, () => {
      expect(hssVerify(pub, flip(msg, 0), sig).ok).toBe(false);
      expect(hssVerify(pub, msg.subarray(0, msg.length - 1), sig).ok).toBe(false);
      // Every 37th byte of the signature, and the last: each changed byte is refused (the C, y, path, types, q, child key).
      for (let at = 0; at < sig.length; at += 37) expect({ at, ok: hssVerify(pub, msg, flip(sig, at)).ok }).toEqual({ at, ok: false });
      expect(hssVerify(pub, msg, flip(sig, sig.length - 1)).ok).toBe(false);
      for (let at = 4; at < pub.length; at += 5) expect({ at, ok: hssVerify(flip(pub, at), msg, sig).ok }).toEqual({ at, ok: false });
    });

    it(`${name}: exact lengths: a truncated signature, a trailing byte, a wrong level count, a wrong key size`, () => {
      expect(hssVerify(pub, msg, sig.subarray(0, sig.length - 1))).toMatchObject({ ok: false });
      expect(hssVerify(pub, msg, new Uint8Array([...sig, 0]))).toMatchObject({ ok: false, reason: expect.stringMatching(/after its last level/) });
      const one = pub.slice(); one[3] = 1;
      expect(hssVerify(one, msg, sig)).toMatchObject({ ok: false, reason: expect.stringMatching(/1 level|2 level/) });
      const nine = pub.slice(); nine[3] = 9;
      expect(hssVerify(nine, msg, sig)).toMatchObject({ ok: false, reason: expect.stringMatching(/levels/) });
      expect(hssVerify(pub.subarray(1), msg, sig)).toMatchObject({ ok: false, reason: expect.stringMatching(/60 bytes/) });
      expect(hssVerify(pub, msg, new Uint8Array(0))).toMatchObject({ ok: false });
    });
  }

  it("refuses a type this code does not support (SHA-256/192, SHAKE: SP 800-208 sets not implemented here), never guesses", () => {
    const pub = hex(F.test_case_1.public_key);
    const other = pub.slice(); other[7] = 10; // LMS type 10: LMS_SHA256_M24_H5 (SP 800-208)
    expect(hssVerify(other, hex(F.test_case_1.message), hex(F.test_case_1.signature))).toMatchObject({ ok: false, reason: expect.stringMatching(/LMS type 10 is not supported/) });
    const ots = pub.slice(); ots[11] = 5; // LM-OTS type 5: LMOTS_SHA256_N24_W1
    expect(hssVerify(ots, hex(F.test_case_1.message), hex(F.test_case_1.signature))).toMatchObject({ ok: false, reason: expect.stringMatching(/LM-OTS type 5 is not supported/) });
  });

  it("a leaf index outside the tree is refused before any hash", () => {
    const sig = hex(F.test_case_1.signature);
    const bad = sig.slice(); bad.set([0, 0, 0, 32], 4); // q = 32 in a tree of height 5
    expect(hssVerify(hex(F.test_case_1.public_key), hex(F.test_case_1.message), bad)).toMatchObject({ ok: false, reason: expect.stringMatching(/outside a tree of height 5/) });
  });
});

describe("RFC 8554 Appendix F, Test Case 2: the signing primitives reproduce the RFC from its private seeds", { timeout: 120_000 }, () => {
  const tc = F.test_case_2;
  const priv = tc.private!;
  const sig = hex(tc.signature);
  // The RFC's signature, split: Nspk, the top LMS signature over the child key, the child key, the child signature.
  const top = parseLmsSignature(sig.subarray(4));
  if (typeof top === "string") throw new Error(top);
  const childPubAt = 4 + top.bytes;
  const childPub = sig.slice(childPubAt, childPubAt + 56);
  const bottom = parseLmsSignature(sig.subarray(childPubAt + 56));
  if (typeof bottom === "string") throw new Error(bottom);

  it("key generation gives the RFC's public keys (top: H10/W4; second level: H5/W8)", () => {
    const t = lmsTree(6 as LmsType, 3 as LmotsType, hex(priv.top.I), hex(priv.top.seed));
    expect(Buffer.from(t.publicKey).toString("hex")).toBe(tc.public_key.slice(8));
    const c = lmsTree(5 as LmsType, 4 as LmotsType, hex(priv.second.I), hex(priv.second.seed));
    expect(Buffer.from(c.publicKey).toString("hex")).toBe(Buffer.from(childPub).toString("hex"));
  });

  it("signing with the RFC's indices and randomizers gives the RFC's signature, byte for byte", () => {
    const t = lmsTree(6 as LmsType, 3 as LmotsType, hex(priv.top.I), hex(priv.top.seed));
    const c = lmsTree(5 as LmsType, 4 as LmotsType, hex(priv.second.I), hex(priv.second.seed));
    const s0 = lmsSign(t, top.q, c.publicKey, top.C);
    const s1 = lmsSign(c, bottom.q, hex(tc.message), bottom.C);
    const whole = Buffer.concat([Buffer.from([0, 0, 0, 1]), s0, c.publicKey, s1]);
    expect(whole.toString("hex")).toBe(tc.signature);
    expect(lmsVerify(t.publicKey, c.publicKey, s0)).toEqual({ ok: true, q: 3 });
  });
});
