// The CNSA 2.0 suite (X-PLAN-022): ML-KEM-1024 (FIPS 203) alone, HKDF-SHA384, AES-256-GCM, in RFC 9180's key schedule
// under its registered ids (KEM 0x0042, KDF 0x0002, AEAD 0x0002). Off by default: a company that must meet CNSA 2.0
// turns it on in the kill switch. The KEM is held to NIST's ACVP vectors; the KDF to node:crypto's own HKDF.
import { hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openWithRecipient, sealToRecipient } from "../src/crypto/pqenc/envelope.js";
import { hkdfExpand, hkdfExtract, hpkeSuiteId, KDF_HKDF_SHA384, KEM_ML_KEM_1024, AEAD_AES_256_GCM } from "../src/crypto/pqenc/hpke.js";
import { generateRecipient } from "../src/crypto/pqenc/keys.js";
import { ML_KEM_1024 } from "../src/crypto/pqenc/mlkem1024.js";
import { resolveSuite, SUITES, SUITE_ML_KEM_1024 } from "../src/crypto/pqenc/suites.js";

const ON = { allowedSuites: [SUITE_ML_KEM_1024] };
const hex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const input = (plaintext = new TextEncoder().encode("the ledger backup")) => ({ plaintext, tenant: "co_northwind", purpose: "audit-pack" as const, contentType: "application/octet-stream" });
const expectOf = { tenant: "co_northwind", purpose: "audit-pack" } as const;
const code = (f: () => unknown) => { try { f(); return "none"; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; } };

describe("HKDF-SHA384", () => {
  it("gives exactly node:crypto's HKDF-SHA384, any length up to 255 blocks", () => {
    const salt = hex("000102030405060708090a0b0c"), ikm = hex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"), info = hex("f0f1f2f3f4f5f6f7f8f9");
    for (const len of [1, 42, 48, 49, 96, 255 * 48]) {
      const ours = hkdfExpand(hkdfExtract(salt, ikm, "sha384"), info, len, "sha384");
      expect(Buffer.from(ours).toString("hex")).toBe(Buffer.from(hkdfSync("sha384", ikm, salt, info, len)).toString("hex"));
    }
    expect(() => hkdfExpand(new Uint8Array(48), info, 255 * 48 + 1, "sha384")).toThrow(RangeError);
  });
});

describe("ML-KEM-1024 as a KEM", () => {
  const kg = JSON.parse(readFileSync("test/fixtures/pq-vectors/acvp-ml-kem-keygen.json", "utf8")) as { testGroups: { parameterSet: string; tests: Record<string, string>[] }[] };
  const ed = JSON.parse(readFileSync("test/fixtures/pq-vectors/acvp-ml-kem-encapdecap.json", "utf8")) as { testGroups: { parameterSet: string; function: string; tests: Record<string, string>[] }[] };
  it("its key from the 64-byte seed d || z is NIST's", () => {
    for (const t of kg.testGroups.find((g) => g.parameterSet === "ML-KEM-1024")!.tests) {
      expect(Buffer.from(ML_KEM_1024.keygen(hex(t.d! + t.z!)).publicKey).toString("hex")).toBe(t.ek!.toLowerCase());
    }
  });
  it("encapsulates with ACVP's m exactly", () => {
    for (const t of ed.testGroups.find((g) => g.parameterSet === "ML-KEM-1024" && g.function === "encapsulation")!.tests) {
      const r = ML_KEM_1024.encap(hex(t.ek!), hex(t.m!));
      expect(Buffer.from(r.enc).toString("hex")).toBe(t.c!.toLowerCase());
      expect(Buffer.from(r.sharedSecret).toString("hex")).toBe(t.k!.toLowerCase());
    }
  });
  it("round-trips from a seed, and refuses keys and ciphertexts of the wrong length", () => {
    const seed = new Uint8Array(64).fill(7);
    const { publicKey, secretKey } = ML_KEM_1024.keygen(seed);
    expect(secretKey.length).toBe(64);
    const { enc, sharedSecret } = ML_KEM_1024.encap(publicKey, new Uint8Array(32).fill(1));
    expect(ML_KEM_1024.decap(enc, secretKey, publicKey)).toEqual(sharedSecret);
    expect(() => ML_KEM_1024.keygen(new Uint8Array(32))).toThrow(/64/);
    expect(() => ML_KEM_1024.encap(publicKey.slice(1), new Uint8Array(32))).toThrow(/1568/);
    expect(() => ML_KEM_1024.decap(enc.slice(1), secretKey, publicKey)).toThrow(/1568/);
  });
});

describe("the suite", () => {
  it("names its registered ids and the hash of its key schedule", () => {
    expect(SUITES[SUITE_ML_KEM_1024]!.suiteId).toEqual(hpkeSuiteId(KEM_ML_KEM_1024, KDF_HKDF_SHA384, AEAD_AES_256_GCM));
    expect(resolveSuite(SUITE_ML_KEM_1024, ON)).toMatchObject({ kind: "kem", kdf: "sha384" });
  });

  it("refuse: off by default (the kill switch does not list it)", () => {
    expect(code(() => resolveSuite(SUITE_ML_KEM_1024))).toBe("suite_disabled");
  });

  it("seals and opens; one flipped byte, another tenant or the suite turned off refuses", () => {
    const r = generateRecipient(SUITE_ML_KEM_1024, ON);
    const sealed = sealToRecipient(input(), r, ON);
    expect(new TextDecoder().decode(openWithRecipient(sealed, r, expectOf, ON).plaintext)).toBe("the ledger backup");
    const bad = new Uint8Array(sealed); bad[bad.length - 5]! ^= 1;
    expect(code(() => openWithRecipient(bad, r, expectOf, ON))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(sealed, r, { ...expectOf, tenant: "co_other" }, ON))).toBe("tenant_mismatch");
    expect(code(() => openWithRecipient(sealed, r, expectOf))).toBe("suite_disabled");
  });

  it("is not the X-Wing suite: an envelope under one never opens under the other's key", () => {
    const cnsa = generateRecipient(SUITE_ML_KEM_1024, ON);
    const sealed = sealToRecipient(input(), cnsa, ON);
    const xw = generateRecipient(undefined, { allowedSuites: ["purser.pqenc/x-wing-aes256gcm/v1", SUITE_ML_KEM_1024] });
    expect(code(() => openWithRecipient(sealed, xw, expectOf, { allowedSuites: ["purser.pqenc/x-wing-aes256gcm/v1", SUITE_ML_KEM_1024] }))).not.toBe("none");
  });
});
