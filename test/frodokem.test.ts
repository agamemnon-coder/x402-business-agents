// FrodoKEM (src/crypto/pqenc/frodokem.ts; docs/security/pq-families-research.md) and the experimental archive suite
// X-Wing AND FrodoKEM-976-SHAKE (src/crypto/pqenc/suites.ts). Known answers first: every one of the 100 counts of the
// official FrodoKEM-976-SHAKE and FrodoKEM-1344-SHAKE KAT files (github.com/microsoft/PQCrypto-LWEKE at e1edeb3a,
// committed as test/fixtures/frodokem/kat-shake.json by scripts/frodokem-kat.ts: seeds, SHA-256 of pk, sk and ct,
// the shared secrets in full), replayed through the NIST KAT DRBG. Then the refusals: the suite is off by default and
// no override turns it on; a suite the switch does not list fails closed on sealing and on opening; an envelope or a
// key with the FrodoKEM family removed is refused; FrodoKEM never stands without X-Wing. No network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { CRYPTO_ALLOW_LIST, cryptoAllowList, cryptoRefusal, KNOWN_SCHEMES, PQ_ENCRYPTION_ALLOWED_SUITES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { openWithRecipient, parseEnvelope, sealToRecipient, type RecipientSecret, type SealInput } from "../src/crypto/pqenc/envelope.js";
import { FRODO_1344, FRODO_976, frodoDecap, frodoEncap, frodoKeygen, FRODOKEM_976_SHAKE, frodoSizes, type FrodoParams } from "../src/crypto/pqenc/frodokem.js";
import { generateRecipient, parsePublicKeyFile, parseSecretKeyFile, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { X_WING } from "../src/crypto/pqenc/kems.js";
import { PqEncError, resolveSuite, SUITE_X_WING, SUITE_X_WING_FRODO, SUITES, type SuiteOptions } from "../src/crypto/pqenc/suites.js";
import { NistDrbg } from "./fixtures/frodokem/nistDrbg.js";

interface KatRecord { count: number; seed: string; pk_sha256: string; sk_sha256: string; ct_sha256: string; ss: string }
interface KatSet { parameter_set: string; file: string; url: string; file_sha256: string; records: KatRecord[] }
const KAT = JSON.parse(readFileSync(new URL("fixtures/frodokem/kat-shake.json", import.meta.url), "utf8")) as { source: string; commit: string; sets: KatSet[] };

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const x = (b: Uint8Array) => Buffer.from(b).toString("hex");
const code = (f: () => unknown): string => {
  try { f(); } catch (e) { if (e instanceof PqEncError) return e.code; throw e; }
  return "no refusal";
};

describe("FrodoKEM: the official known-answer files, every count, byte for byte", () => {
  it("has both ISO SHAKE parameter sets, 100 counts each, from the reference repository at a pinned commit", () => {
    expect(KAT.commit).toBe("e1edeb3af1fae0d5727683bd2f5465280ec2437a");
    expect(KAT.sets.map((s) => [s.parameter_set, s.file, s.records.length])).toEqual([
      ["FrodoKEM-976-SHAKE", "PQCkemKAT_31296_shake.rsp", 100],
      ["FrodoKEM-1344-SHAKE", "PQCkemKAT_43088_shake.rsp", 100],
    ]);
    for (const s of KAT.sets) expect(s.url).toContain(`/microsoft/PQCrypto-LWEKE/${KAT.commit}/FrodoKEM/KAT/${s.file}`);
  });

  it("has the reference's sizes (api_frodo976.h, api_frodo1344.h)", () => {
    const pick = (p: FrodoParams) => { const z = frodoSizes(p); return [z.publicKey, z.secretKey, z.ciphertext, z.sharedSecret]; };
    expect(pick(FRODO_976)).toEqual([15632, 31296, 15792, 24]);
    expect(pick(FRODO_1344)).toEqual([21520, 43088, 21696, 32]);
  });

  const params: Record<string, FrodoParams> = { "FrodoKEM-976-SHAKE": FRODO_976, "FrodoKEM-1344-SHAKE": FRODO_1344 };
  for (const set of KAT.sets) {
    it(`${set.parameter_set}: key generation, encapsulation and decapsulation give the KAT's bytes for counts 0 to 99`, () => {
      const p = params[set.parameter_set]!;
      const z = frodoSizes(p);
      for (const r of set.records) {
        const drbg = new NistDrbg(new Uint8Array(Buffer.from(r.seed, "hex")));
        const { publicKey, secretKey } = frodoKeygen(p, drbg.bytes(z.keygenRandom));
        const { ciphertext, sharedSecret } = frodoEncap(p, publicKey, drbg.bytes(z.encapRandom));
        const got = { count: r.count, pk: sha(publicKey), sk: sha(secretKey), ct: sha(ciphertext), ss: x(sharedSecret), dec: x(frodoDecap(p, ciphertext, secretKey)) };
        expect(got).toEqual({ count: r.count, pk: r.pk_sha256, sk: r.sk_sha256, ct: r.ct_sha256, ss: r.ss, dec: r.ss });
      }
    }, 180_000);
  }
});

describe("FrodoKEM: implicit rejection and lengths", () => {
  const z = frodoSizes(FRODO_976);
  const kp = frodoKeygen(FRODO_976, new Uint8Array(z.keygenRandom).map((_, i) => i));
  const { ciphertext, sharedSecret } = frodoEncap(FRODO_976, kp.publicKey, new Uint8Array(z.encapRandom).map((_, i) => 255 - i));

  it("a changed ciphertext (c1, c2 or the salt) gives SHAKE256(ct || s), never the sender's secret and never an error", () => {
    const s = kp.secretKey.subarray(0, 24);
    for (const at of [0, z.c1 + 3, z.ciphertext - 1]) {
      const bad = ciphertext.slice();
      bad[at]! ^= 0x01;
      const got = frodoDecap(FRODO_976, bad, kp.secretKey);
      expect(x(got)).not.toBe(x(sharedSecret));
      const rejection = new Uint8Array(createHash("shake256", { outputLength: 24 }).update(bad).update(s).digest());
      expect(x(got)).toBe(x(rejection));
    }
  });

  it("refuses inputs of the wrong length", () => {
    expect(() => frodoKeygen(FRODO_976, new Uint8Array(87))).toThrow(/88/);
    expect(() => frodoEncap(FRODO_976, kp.publicKey.subarray(1), new Uint8Array(z.encapRandom))).toThrow(/15632/);
    expect(() => frodoDecap(FRODO_976, ciphertext.subarray(1), kp.secretKey)).toThrow(/15792/);
    expect(() => frodoDecap(FRODO_976, ciphertext, kp.secretKey.subarray(1))).toThrow(/31296/);
  });
});

const ON: SuiteOptions = { allowedSuites: [SUITE_X_WING, SUITE_X_WING_FRODO] };
const input = (): SealInput => ({ plaintext: new TextEncoder().encode('{"archive":"2026-11","amount_cents":185000}'), tenant: "co_northwind", purpose: "invoice-archive", contentType: "application/json", now: new Date("2026-12-04T09:00:00.000Z") });
const expectOf = { tenant: "co_northwind", purpose: "invoice-archive" } as const;

function rewriteHeader(sealed: Uint8Array, f: (hd: Record<string, unknown>) => void): Uint8Array {
  const p = parseEnvelope(sealed);
  const hd = JSON.parse(JSON.stringify(p.header)) as Record<string, unknown>;
  f(hd);
  const ordered = { format: hd.format, suite: hd.suite, tenant: hd.tenant, purpose: hd.purpose, content_type: hd.content_type, created_at: hd.created_at, plaintext_bytes: hd.plaintext_bytes, recipient: hd.recipient, enc: hd.enc };
  const header = new TextEncoder().encode(JSON.stringify(ordered));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, header.length);
  return new Uint8Array([...p.framed.subarray(0, 13), ...len, ...header, ...p.body]);
}

describe("the experimental suite X-Wing AND FrodoKEM-976-SHAKE: what it is", () => {
  it("is X-Wing first and FrodoKEM second, never FrodoKEM alone: no suite uses FrodoKEM without ML-KEM", () => {
    for (const [id, def] of Object.entries(SUITES)) if (def.kems.includes(FRODOKEM_976_SHAKE.id)) expect([id, def.kems[0]]).toEqual([id, X_WING.id]);
    expect(SUITES[SUITE_X_WING_FRODO]!.kems).toEqual(["x-wing", "frodokem-976-shake"]);
    expect(SUITES[SUITE_X_WING_FRODO]!.experimental).toMatch(/ISO\/IEC 18033-2:2006\/Amd 2:2026\), not a NIST one/);
    const suite = resolveSuite(SUITE_X_WING_FRODO, ON);
    expect(suite.kind === "kem" && [suite.kem.id, suite.kem.publicKeyBytes, suite.kem.encBytes, suite.kem.families]).toEqual([
      "x-wing+frodokem-976-shake", 1216 + 15632, 1120 + 15792,
      ["module-lattice (ML-KEM-768)", "elliptic-curve (X25519)", "unstructured lattice (FrodoKEM-976, plain LWE; ISO/IEC 18033-2:2006/Amd 2:2026)"],
    ]);
    expect(suite.kind === "kem" && suite.experimental).toMatch(/not independently audited/);
  });

  it("round trips when a test lists it, with one ciphertext per family, and its key files parse back", () => {
    const r = generateRecipient(SUITE_X_WING_FRODO, ON);
    expect([r.kems, r.publicKey.length, r.secretKey.length]).toEqual([["x-wing", "frodokem-976-shake"], 16848, 32 + 31296]);
    const sealed = sealToRecipient(input(), r, ON);
    const { header, plaintext } = openWithRecipient(sealed, r, { ...expectOf, suite: SUITE_X_WING_FRODO }, ON);
    expect(plaintext).toEqual(input().plaintext);
    expect(header.enc.map((e) => [e.kem, Buffer.from(e.value, "base64url").length])).toEqual([["x-wing", 1120], ["frodokem-976-shake", 15792]]);
    const pub = parsePublicKeyFile(publicKeyFile(r), ON);
    const sec = parseSecretKeyFile(secretKeyFile(r), ON);
    expect(openWithRecipient(sealToRecipient(input(), pub, ON), sec, expectOf, ON).plaintext).toEqual(input().plaintext);
  }, 30_000);
});

describe("the kill switch: off by default, fail closed", () => {
  afterEach(() => setCryptoOverride(null));

  it("is known to the switch but not listed, so it is refused, saying it is disabled", () => {
    expect(KNOWN_SCHEMES["pq-encryption-suite"]).toContain(SUITE_X_WING_FRODO);
    expect(CRYPTO_ALLOW_LIST["pq-encryption-suite"]).not.toContain(SUITE_X_WING_FRODO);
    expect(PQ_ENCRYPTION_ALLOWED_SUITES).not.toContain(SUITE_X_WING_FRODO);
    expect(cryptoRefusal("pq-encryption-suite", SUITE_X_WING_FRODO)).toMatch(/is disabled by the crypto-agility switch .*fail closed/);
    expect(code(() => generateRecipient(SUITE_X_WING_FRODO))).toBe("suite_disabled");
  });

  it("no override turns it on: an operational override can only narrow the committed list", () => {
    setCryptoOverride({ allow: { "pq-encryption-suite": [SUITE_X_WING, SUITE_X_WING_FRODO] } });
    expect(cryptoAllowList("pq-encryption-suite")).toEqual([SUITE_X_WING]);
    expect(code(() => generateRecipient(SUITE_X_WING_FRODO))).toBe("suite_disabled");
  });

  it("an archive sealed while a drill listed it does not open, and nothing is sealed, once the switch does not", () => {
    const r = generateRecipient(SUITE_X_WING_FRODO, ON);
    const sealed = sealToRecipient(input(), r, ON);
    expect(code(() => openWithRecipient(sealed, r, expectOf))).toBe("suite_disabled");
    expect(code(() => openWithRecipient(sealed, r, expectOf, { allowedSuites: [SUITE_X_WING] }))).toBe("suite_disabled");
    expect(code(() => sealToRecipient(input(), r))).toBe("suite_disabled");
    expect(code(() => parsePublicKeyFile(publicKeyFile(r)))).toBe("suite_disabled");
  }, 30_000);
});

describe("a combination with a family removed is refused", () => {
  const r = generateRecipient(SUITE_X_WING_FRODO, ON);
  const sealed = sealToRecipient(input(), r, ON);

  it("an envelope that carries X-Wing's ciphertext alone, or a cut FrodoKEM ciphertext, is a downgrade", () => {
    const xwingOnly = rewriteHeader(sealed, (hd) => { hd.enc = (hd.enc as unknown[]).slice(0, 1); });
    expect(code(() => openWithRecipient(xwingOnly, r, expectOf, ON))).toBe("downgrade");
    const frodoOnly = rewriteHeader(sealed, (hd) => { hd.enc = (hd.enc as unknown[]).slice(1); });
    expect(code(() => openWithRecipient(frodoOnly, r, expectOf, ON))).toBe("downgrade");
    const keyOfOne = rewriteHeader(sealed, (hd) => { (hd.recipient as { kems: string[] }).kems = ["x-wing"]; });
    expect(code(() => openWithRecipient(keyOfOne, r, expectOf, ON))).toBe("downgrade");
    const cut = rewriteHeader(sealed, (hd) => { const e = (hd.enc as { value: string }[])[1]!; e.value = e.value.slice(0, 1000); });
    expect(code(() => openWithRecipient(cut, r, expectOf, ON))).toBe("downgrade");
  });

  it("relabelled as X-Wing alone, it is not what the caller expects, nor what the key is for", () => {
    const relabelled = rewriteHeader(sealed, (hd) => { hd.suite = SUITE_X_WING; hd.enc = (hd.enc as unknown[]).slice(0, 1); (hd.recipient as { kems: string[] }).kems = ["x-wing"]; });
    expect(code(() => openWithRecipient(relabelled, r, { ...expectOf, suite: SUITE_X_WING_FRODO }, ON))).toBe("suite_mismatch");
    expect(code(() => openWithRecipient(relabelled, r, expectOf, ON))).toBe("bad_key");
  });

  it("a key with one family removed is neither sealed to nor read", () => {
    const xOnly = generateRecipient();
    expect(code(() => sealToRecipient(input(), { ...xOnly, suite: SUITE_X_WING_FRODO }, ON))).toBe("bad_key");
    const file = JSON.parse(publicKeyFile(r)) as { kems: string[]; public_key: string };
    file.kems = ["x-wing"];
    expect(code(() => parsePublicKeyFile(JSON.stringify(file), ON))).toBe("bad_key");
    const cutKey = JSON.parse(publicKeyFile(r)) as { public_key: string };
    cutKey.public_key = Buffer.from(r.publicKey.subarray(0, 1216)).toString("base64url");
    expect(code(() => parsePublicKeyFile(JSON.stringify(cutKey), ON))).toBe("bad_key");
  });

  it("the right X-Wing key with a wrong FrodoKEM key (or the reverse) does not open it: both families are needed", () => {
    const other = generateRecipient(SUITE_X_WING_FRODO, ON);
    const wrongFrodo: RecipientSecret = { ...r, secretKey: new Uint8Array([...r.secretKey.subarray(0, 32), ...other.secretKey.subarray(32)]) };
    const wrongXWing: RecipientSecret = { ...r, secretKey: new Uint8Array([...other.secretKey.subarray(0, 32), ...r.secretKey.subarray(32)]) };
    expect(code(() => openWithRecipient(sealed, wrongFrodo, expectOf, ON))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(sealed, wrongXWing, expectOf, ON))).toBe("decrypt_failed");
  }, 30_000);
});
