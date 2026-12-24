// C2SP Wycheproof's AES-GCM, HKDF-SHA256, HMAC-SHA256 and X25519 vectors against the product's own functions:
//
//   AES-256-GCM   aeadSeal / aeadOpen (src/crypto/pqenc/hpke.ts, node:crypto) and unseal (cloud/src/sealed.ts, WebCrypto).
//                 The product seals with a 256-bit key, a 96-bit nonce and a 128-bit tag, and nothing else: those cases
//                 give Wycheproof's verdict and bytes. The other nonce sizes are not sealed with; none may open wrongly.
//   HKDF          hkdfExtract and hkdfExpand (src/crypto/pqenc/hpke.ts), and hkdfSync, which the seeds are derived with.
//   HMAC          hkdfExtract, which is HMAC(salt, message), and hmacValid (cloud/src/crypto.ts), which takes text.
//   X25519        inside X-Wing (src/crypto/xwingLean.ts): the shared secret that reaches the combiner.
import { createHash, hkdfSync } from "node:crypto";
import { x25519 } from "@noble/curves/ed25519.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { describe, expect, it } from "vitest";
import { hmacValid } from "../../cloud/src/crypto.js";
import { sealKey, unseal } from "../../cloud/src/sealed.js";
import { openBound } from "../../notary/src/bankKey.js";
import { AEAD_AES_256_GCM, aeadOpen, aeadSeal, hkdfExpand, hkdfExtract, hpkeSuiteId, KDF_HKDF_SHA256, KEM_X_WING, keySchedule } from "../../src/crypto/pqenc/hpke.js";
import { xwingEncap, xwingKeygen } from "../../src/crypto/xwingLean.js";
import { b64u, hex, read, type Case, type VectorFile } from "./wycheproof.js";

interface Aead extends Case { key: string; iv: string; aad: string; msg: string; ct: string; tag: string }
const GCM = read<VectorFile<{ ivSize: number; keySize: number; tagSize: number; tests: Aead[] }>>("aes_gcm.json").testGroups.filter((g) => g.keySize === 256);
/** Strict UTF-8, or null: for a function that takes text. */
const text = (h: string): string | null => { try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(hex(h)); } catch { return null; } };
const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const orNull = async <T>(f: () => T | Promise<T>): Promise<T | null> => { try { return await f(); } catch { return null; } };

describe("AES-256-GCM", () => {
  it("aeadOpen and aeadSeal, a 96-bit nonce: Wycheproof's bytes and verdict", () => {
    const n = { valid: 0, invalid: 0 };
    for (const t of GCM.filter((g) => g.ivSize === 96).flatMap((g) => g.tests)) {
      const opened = aeadOpen(hex(t.key), hex(t.iv), hex(t.aad), hex(t.ct + t.tag));
      expect(opened && toHex(opened), `tcId ${t.tcId}`).toBe(t.result === "valid" ? t.msg : null);
      if (t.result === "valid") expect(toHex(aeadSeal(hex(t.key), hex(t.iv), hex(t.aad), hex(t.msg))), `tcId ${t.tcId}`).toBe(t.ct + t.tag);
      n[t.result === "valid" ? "valid" : "invalid"]++;
    }
    expect(n.valid + n.invalid).toBe(66);
    expect(n.invalid).toBeGreaterThan(20);
  });

  it("aeadOpen refuses a tag cut to any shorter length", () => {
    const t = GCM.find((g) => g.ivSize === 96)!.tests.find((x) => x.result === "valid" && x.msg !== "")!;
    for (let n = 0; n < 16; n++) expect(aeadOpen(hex(t.key), hex(t.iv), hex(t.aad), hex(t.ct + t.tag.slice(0, 2 * n))), `a ${n}-byte tag`).toBeNull();
  });

  it("another nonce size never opens what Wycheproof calls invalid, and never gives other bytes", async () => {
    for (const t of GCM.filter((g) => g.ivSize !== 96).flatMap((g) => g.tests)) {
      const opened = await orNull(() => aeadOpen(hex(t.key), hex(t.iv), hex(t.aad), hex(t.ct + t.tag)));
      if (t.result !== "valid") expect(opened, `tcId ${t.tcId}`).toBeNull();
      else if (opened) expect(toHex(opened), `tcId ${t.tcId}`).toBe(t.msg);
    }
  });

  it("unseal (Purser Cloud's stored secrets): the 96-bit cases whose AAD is text", async () => {
    let opened = 0, refused = 0;
    for (const t of GCM.filter((g) => g.ivSize === 96).flatMap((g) => g.tests)) {
      const aad = text(t.aad);
      if (aad === null) continue;
      const key = await sealKey(Buffer.from(hex(t.key)).toString("base64"));
      const got = await orNull(() => unseal(key, `v1.${b64u(hex(t.iv))}.${b64u(hex(t.ct + t.tag))}`, aad));
      expect(got, `tcId ${t.tcId}`).toBe(t.result === "valid" ? new TextDecoder().decode(hex(t.msg)) : null);
      if (got === null) refused++; else opened++;
    }
    expect(opened).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(20);
  });
});

describe("HKDF-SHA256", () => {
  interface Hkdf extends Case { ikm: string; salt: string; info: string; size: number; okm: string }
  const cases = read<VectorFile<{ tests: Hkdf[] }>>("hkdf_sha256.json").testGroups.flatMap((g) => g.tests);
  it("hkdfExtract then hkdfExpand, and hkdfSync: 83 outputs, and 3 sizes too large refused", async () => {
    let n = 0;
    for (const t of cases) {
      const own = await orNull(() => toHex(hkdfExpand(hkdfExtract(hex(t.salt), hex(t.ikm)), hex(t.info), t.size)));
      const node = await orNull(() => Buffer.from(hkdfSync("sha256", hex(t.ikm), hex(t.salt), hex(t.info), t.size)).toString("hex"));
      expect([own, node], `tcId ${t.tcId}`).toEqual(t.result === "valid" ? [t.okm, t.okm] : [null, null]);
      if (t.result === "valid") n++;
    }
    expect([n, cases.length]).toEqual([83, 86]);
  });
});

describe("HMAC-SHA256", () => {
  interface Mac extends Case { key: string; msg: string; tag: string }
  const groups = read<VectorFile<{ keySize: number; tagSize: number; tests: Mac[] }>>("hmac_sha256.json").testGroups;
  it("hkdfExtract is HMAC(salt, message): all 174 tags, the short ones by their first bytes", () => {
    let n = 0;
    for (const g of groups) {
      for (const t of g.tests) {
        const mac = toHex(hkdfExtract(hex(t.key), hex(t.msg))).slice(0, g.tagSize / 4);
        expect(mac === t.tag, `tcId ${t.tcId}`).toBe(t.result === "valid");
        n++;
      }
    }
    expect(n).toBe(174);
  });

  it("hmacValid (webhooks, sessions, links): the cases that are text; a tag cut to 128 bits is refused", async () => {
    let full = 0;
    for (const g of groups) {
      for (const t of g.tests) {
        const key = text(t.key), msg = text(t.msg);
        if (!key || msg === null) continue;
        expect(await hmacValid(key, msg, b64u(hex(t.tag))), `tcId ${t.tcId} (${t.comment})`).toBe(t.result === "valid" && g.tagSize === 256);
        full++;
      }
    }
    expect(full).toBeGreaterThan(0);
  });
});

describe("X25519 and X-Wing", () => {
  interface Xdh extends Case { public: string; private: string; shared: string }
  const cases = read<VectorFile<{ tests: Xdh[] }>>("x25519.json").testGroups.flatMap((g) => g.tests);
  const ZERO = "00".repeat(32);

  it("the 518 shared secrets, and none for a public key that gives zero (RFC 7748 section 6.1)", async () => {
    let zero = 0;
    for (const t of cases) {
      const got = await orNull(() => toHex(x25519.getSharedSecret(hex(t.private), hex(t.public))));
      if (t.shared === ZERO) zero++;
      expect(got, `tcId ${t.tcId}`).toBe(t.shared === ZERO ? null : t.shared);
    }
    expect([cases.length, zero]).toEqual([518, 31]);
  });

  it("xwingEncap to each public key combines ML-KEM's secret with Wycheproof's X25519 one, as the draft writes it", { timeout: 60_000 }, () => {
    const pkM = ml_kem768.keygen(new Uint8Array(64).fill(3)).publicKey, seedM = new Uint8Array(32).fill(5);
    const ssM = ml_kem768.encapsulate(pkM, seedM).sharedSecret;
    for (const t of cases.filter((_, i) => i % 5 === 0 && cases[i]!.shared !== ZERO)) {
      const { enc, sharedSecret } = xwingEncap(Uint8Array.from([...pkM, ...hex(t.public)]), Uint8Array.from([...seedM, ...hex(t.private)]));
      // ss = SHA3-256(ss_M || ss_X || ct_X || pk_X || "\.//^\")
      const want = createHash("sha3-256").update(ssM).update(hex(t.shared)).update(enc.subarray(1088)).update(hex(t.public)).update(Buffer.from("5c2e2f2f5e5c", "hex")).digest("hex");
      expect(toHex(sharedSecret), `tcId ${t.tcId}`).toBe(want);
    }
  });

  it("the notary's own HPKE opens what Purser's seals, and nothing with one bit changed", () => {
    const k = xwingKeygen(new Uint8Array(32).fill(9)), binding = new TextEncoder().encode("purser.crypto-check");
    const suite = hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
    for (const t of GCM.filter((g) => g.ivSize === 96).flatMap((g) => g.tests).filter((x) => x.result === "valid").slice(0, 12)) {
      const { enc, sharedSecret } = xwingEncap(k.publicKey, Uint8Array.from([...hex(t.key), ...new Uint8Array(32).fill(t.tcId)]));
      const ks = keySchedule(suite, sharedSecret, binding), ct = aeadSeal(ks.key, ks.baseNonce, binding, hex(t.msg));
      expect(toHex(openBound(k.secretKey, { enc: b64u(enc), ct: b64u(ct) }, binding)!)).toBe(t.msg);
      const at = t.tcId % ct.length, bad = Uint8Array.from(ct);
      bad[at] = bad[at]! ^ (1 << (t.tcId % 8));
      expect(openBound(k.secretKey, { enc: b64u(enc), ct: b64u(bad) }, binding), `byte ${at}`).toBeNull();
    }
  });
});
