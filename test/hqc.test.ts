// HQC of the HQC specification v5.1, PRE-STANDARD (src/crypto/pqenc/hqc.ts, @webpqc/hqc 0.1.0) and the archive suite
// X-Wing AND HQC-5 v5.1 (src/crypto/pqenc/suites.ts). Known answers first: every one of the 100 counts of the HQC team's
// own KAT files for HQC-1, HQC-3 and HQC-5 (reference implementation v5.1.0, gitlab.com/pqc-hqc/hqc at 06567ccb,
// committed as test/fixtures/hqc/kat-v5.1.json by scripts/hqc-kat.ts), replayed through Purser's adapter and the NIST
// KAT DRBG, byte for byte. Then the refusals: the suite is off by default and no override turns it on (fail closed); a
// family removed is a downgrade; HQC never stands without X-Wing; and an archive sealed under hqc-256-v5.1 still opens
// once the standard's id (hqc-256, FIPS 207) is enabled beside it, and is never read as it. No network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_kem1024 } from "@noble/post-quantum/ml-kem.js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CRYPTO_ALLOW_LIST, CRYPTO_DISABLE_ENV, cryptoAllowList, cryptoRefusal, KNOWN_SCHEMES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { openWithRecipient, openWithRecipientAsync, parseEnvelope, sealToRecipient, sealToRecipientAsync, type RecipientSecret, type SealInput } from "../src/crypto/pqenc/envelope.js";
import { HQC_256_V5_1, HQC_LIBRARY, HQC_SPEC, HQC_V51, hqcKem, type HqcId } from "../src/crypto/pqenc/hqc.js";
import { generateRecipient, generateRecipientAsync, parsePublicKeyFile, parseSecretKeyFile, parseSecretKeyFileAsync, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { combineFamilies, isAsyncKem, KemError, X_WING, type Kem } from "../src/crypto/pqenc/kems.js";
import { PqEncError, resolveSuite, SUITE_TWO_FAMILY, SUITE_X_WING, SUITE_X_WING_HQC_V51, SUITES, type SuiteOptions } from "../src/crypto/pqenc/suites.js";
import { NistDrbg } from "./fixtures/frodokem/nistDrbg.js";

const SLOW = 240_000;
interface KatRecord { count: number; seed: string; pk_sha256: string; sk: string; ct_sha256: string; ss: string }
interface KatSet { parameter_set: string; id: HqcId; file: string; url: string; file_sha256: string; records: KatRecord[] }
const KAT = JSON.parse(readFileSync(new URL("fixtures/hqc/kat-v5.1.json", import.meta.url), "utf8")) as { commit: string; sets: KatSet[] };

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const x = (b: Uint8Array) => Buffer.from(b).toString("hex");
const cat = (...a: Uint8Array[]) => new Uint8Array(Buffer.concat(a));
const code = async (f: () => unknown): Promise<string> => {
  try { await f(); } catch (e) { if (e instanceof PqEncError || e instanceof KemError) return e.code; throw e; }
  return "no refusal";
};

describe("HQC v5.1: the HQC team's known-answer files, every count, byte for byte", () => {
  it("has HQC-1, HQC-3 and HQC-5, 100 counts each, from the reference implementation at tag v5.1.0", () => {
    expect(KAT.commit).toBe("06567ccbad10580d78dd7863b15d23f41076d57f");
    expect(KAT.sets.map((s) => [s.parameter_set, s.id, s.file, s.file_sha256, s.records.length])).toEqual([
      ["HQC-1", "hqc-128-v5.1", "kats/ref/hqc-1/PQCkemKAT_32.rsp", "c3f6ce304a00685e3aa356ef7cd81dbb35d985a1ff7123610bed9582e3638c1e", 100],
      ["HQC-3", "hqc-192-v5.1", "kats/ref/hqc-3/PQCkemKAT_32.rsp", "7dcb2b670d1e108c0d7dc0c88b466c63c121de5ac4f96fd2e868c7040065a4ff", 100],
      ["HQC-5", "hqc-256-v5.1", "kats/ref/hqc-5/PQCkemKAT_32.rsp", "e5066df4ec3dbe012d60a4a66ce5e0c2f1996d11af8a8eb66333f15b51095edb", 100],
    ]);
    for (const s of KAT.sets) expect(s.url).toBe(`https://gitlab.com/pqc-hqc/hqc/-/raw/${KAT.commit}/${s.file}`);
  });

  it("has the specification's sizes", () => {
    const pick = (id: HqcId) => { const k = hqcKem(id); return [k.publicKeyBytes, k.secretKeyBytes, k.encBytes, k.encapRandomBytes]; };
    expect(pick("hqc-128-v5.1")).toEqual([2241, 32, 4433, 16 + 16]);
    expect(pick("hqc-192-v5.1")).toEqual([4514, 32, 8978, 24 + 16]);
    expect(pick("hqc-256-v5.1")).toEqual([7237, 32, 14421, 32 + 16]);
  });

  for (const set of KAT.sets) {
    it(`${set.parameter_set} (${set.id}): key generation, encapsulation and decapsulation give the KAT's bytes for counts 0 to 99`, async () => {
      const kem = hqcKem(set.id);
      const k = HQC_V51[set.id].k;
      for (const r of set.records) {
        const drbg = new NistDrbg(new Uint8Array(Buffer.from(r.seed, "hex")));
        const { publicKey, secretKey } = await kem.keygen(drbg.bytes(32)); // seed_kem: one randombytes() call
        const m = drbg.bytes(k), salt = drbg.bytes(16); // m, then salt: one call each, as hqc_kem_encaps draws them
        const { enc, sharedSecret } = await kem.encap(publicKey, cat(m, salt));
        const got = { count: r.count, pk: sha(publicKey), sk: x(secretKey), ct: sha(enc), ss: x(sharedSecret), dec: x(await kem.decap(enc, secretKey, publicKey)) };
        expect(got).toEqual({ count: r.count, pk: r.pk_sha256, sk: r.sk, ct: r.ct_sha256, ss: r.ss, dec: r.ss });
      }
    }, SLOW);
  }
});

describe("HQC v5.1: implicit rejection and lengths", () => {
  it("a changed ciphertext gives another secret, never the sender's and never an error", async () => {
    const kem = HQC_256_V5_1;
    const kp = await kem.keygen(new Uint8Array(32).map((_, i) => i));
    const { enc, sharedSecret } = await kem.encap(kp.publicKey, new Uint8Array(48).map((_, i) => 255 - i));
    for (const at of [0, 7237, enc.length - 1]) {
      const bad = enc.slice();
      bad[at]! ^= 0x01;
      expect(x(await kem.decap(bad, kp.secretKey, kp.publicKey))).not.toBe(x(sharedSecret));
    }
  });

  it("refuses inputs of the wrong length, and a public key with an unused bit set", async () => {
    const kem = HQC_256_V5_1;
    const kp = await kem.keygen(new Uint8Array(32).fill(3));
    expect(await code(() => kem.keygen(new Uint8Array(31)))).toBe("bad_length");
    expect(await code(() => kem.encap(kp.publicKey.subarray(1), new Uint8Array(48)))).toBe("bad_length");
    expect(await code(() => kem.encap(kp.publicKey, new Uint8Array(47)))).toBe("bad_length");
    expect(await code(() => kem.decap(new Uint8Array(14420), kp.secretKey, kp.publicKey))).toBe("bad_length");
    const unused = kp.publicKey.slice();
    unused[unused.length - 1]! |= 0x80;
    expect(await code(() => kem.encap(unused, new Uint8Array(48)))).toBe("bad_key");
  });
});

const ON: SuiteOptions = { allowedSuites: [SUITE_X_WING, SUITE_X_WING_HQC_V51] };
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

describe("the pre-standard suite X-Wing AND HQC-5 v5.1: what it is", () => {
  it("is X-Wing first and HQC second, never HQC alone, and says it is pre-standard", () => {
    for (const [id, def] of Object.entries(SUITES)) if (def.kems.some((k) => k.startsWith("hqc"))) expect([id, def.kems[0]]).toEqual([id, X_WING.id]);
    expect(SUITES[SUITE_X_WING_HQC_V51]!.kems).toEqual(["x-wing", "hqc-256-v5.1"]);
    expect(SUITES[SUITE_X_WING_HQC_V51]!.preStandard).toMatch(/HQC specification v5.1 .*not FIPS 207/);
    const suite = resolveSuite(SUITE_X_WING_HQC_V51, ON);
    expect(suite.kind === "kem" && [suite.kem.id, isAsyncKem(suite.kem), suite.kem.publicKeyBytes, suite.kem.encBytes, suite.kem.families]).toEqual([
      "x-wing+hqc-256-v5.1", true, 1216 + 7237, 1120 + 14421,
      ["module-lattice (ML-KEM-768)", "elliptic-curve (X25519)", "quasi-cyclic codes (HQC-5, HQC specification v5.1, pre-standard)"],
    ]);
    expect(suite.kind === "kem" && suite.preStandard).toMatch(/needs this v5.1 code/);
  });

  it("round trips through the asynchronous API when a drill lists it, records hqc-256-v5.1 in the envelope, and its key files parse back", async () => {
    const r = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    expect([r.kems, r.publicKey.length, r.secretKey.length]).toEqual([["x-wing", "hqc-256-v5.1"], 8453, 64]);
    const sealed = await sealToRecipientAsync(input(), r, ON);
    const { header, plaintext } = await openWithRecipientAsync(sealed, r, { ...expectOf, suite: SUITE_X_WING_HQC_V51 }, ON);
    expect(plaintext).toEqual(input().plaintext);
    expect([header.suite, header.recipient.kems]).toEqual([SUITE_X_WING_HQC_V51, ["x-wing", "hqc-256-v5.1"]]);
    expect(header.enc.map((e) => [e.kem, Buffer.from(e.value, "base64url").length])).toEqual([["x-wing", 1120], ["hqc-256-v5.1", 14421]]);
    const pub = parsePublicKeyFile(publicKeyFile(r), ON);
    const sec = await parseSecretKeyFileAsync(secretKeyFile(r), ON);
    expect((await openWithRecipientAsync(await sealToRecipientAsync(input(), pub, ON), sec, expectOf, ON)).plaintext).toEqual(input().plaintext);
    // A key file whose HQC half does not give its public key is refused.
    const other = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    const mixed = JSON.parse(secretKeyFile(r)) as { secret_key: string };
    mixed.secret_key = Buffer.from(cat(r.secretKey.subarray(0, 32), other.secretKey.subarray(32))).toString("base64url");
    expect(await code(() => parseSecretKeyFileAsync(JSON.stringify(mixed), ON))).toBe("bad_key");
  }, SLOW);

  it("the synchronous API refuses it by name rather than run an asynchronous KEM", async () => {
    const r = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    const sealed = await sealToRecipientAsync(input(), r, ON);
    expect(() => generateRecipient(SUITE_X_WING_HQC_V51, ON)).toThrow(/asynchronous KEM .*generateRecipientAsync/);
    expect(() => sealToRecipient(input(), r, ON)).toThrow(/sealToRecipientAsync/);
    expect(() => openWithRecipient(sealed, r, expectOf, ON)).toThrow(/openWithRecipientAsync/);
    expect(() => parseSecretKeyFile(secretKeyFile(r), ON)).toThrow(/parseSecretKeyFileAsync/);
    // The asynchronous API runs the synchronous suites too, byte-compatibly.
    const xw = generateRecipient();
    expect(openWithRecipient(await sealToRecipientAsync(input(), xw), xw, expectOf).plaintext).toEqual(input().plaintext);
    expect((await openWithRecipientAsync(sealToRecipient(input(), xw), xw, expectOf)).plaintext).toEqual(input().plaintext);
  }, SLOW);
});

describe("the kill switch: off by default, fail closed", () => {
  afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_DISABLE_ENV]; });

  it("is known to the switch but not listed, so it is refused, saying it is disabled", async () => {
    expect(KNOWN_SCHEMES["pq-encryption-suite"]).toContain(SUITE_X_WING_HQC_V51);
    expect(CRYPTO_ALLOW_LIST["pq-encryption-suite"]).not.toContain(SUITE_X_WING_HQC_V51);
    expect(cryptoRefusal("pq-encryption-suite", SUITE_X_WING_HQC_V51)).toMatch(/is disabled by the crypto-agility switch .*fail closed/);
    expect(await code(() => generateRecipientAsync(SUITE_X_WING_HQC_V51))).toBe("suite_disabled");
  });

  it("no override turns it on, and a malformed override refuses every suite", async () => {
    setCryptoOverride({ allow: { "pq-encryption-suite": [SUITE_X_WING, SUITE_X_WING_HQC_V51] } });
    expect(cryptoAllowList("pq-encryption-suite")).toEqual([SUITE_X_WING]);
    expect(await code(() => generateRecipientAsync(SUITE_X_WING_HQC_V51))).toBe("suite_disabled");
    setCryptoOverride(null);
    process.env[CRYPTO_DISABLE_ENV] = "pq-encryption-suite";
    expect(await code(() => generateRecipientAsync(SUITE_X_WING_HQC_V51))).toBe("suite_disabled");
    expect(await code(() => generateRecipientAsync(SUITE_X_WING))).toBe("suite_disabled");
  });

  it("an archive sealed while a drill listed it does not open, and nothing is sealed, once the switch does not", async () => {
    const r = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    const sealed = await sealToRecipientAsync(input(), r, ON);
    expect(await code(() => openWithRecipientAsync(sealed, r, expectOf))).toBe("suite_disabled");
    expect(await code(() => openWithRecipientAsync(sealed, r, expectOf, { allowedSuites: [SUITE_X_WING] }))).toBe("suite_disabled");
    expect(await code(() => sealToRecipientAsync(input(), r))).toBe("suite_disabled");
    expect(await code(() => parsePublicKeyFile(publicKeyFile(r)))).toBe("suite_disabled");
  }, SLOW);
});

describe("a combination with a family removed is refused", () => {
  let r: RecipientSecret, sealed: Uint8Array;
  beforeAll(async () => { r = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON); sealed = await sealToRecipientAsync(input(), r, ON); }, SLOW);

  it("an envelope that carries one family's ciphertext alone, or a cut HQC ciphertext, is a downgrade", async () => {
    expect(await code(() => openWithRecipientAsync(rewriteHeader(sealed, (hd) => { hd.enc = (hd.enc as unknown[]).slice(0, 1); }), r, expectOf, ON))).toBe("downgrade");
    expect(await code(() => openWithRecipientAsync(rewriteHeader(sealed, (hd) => { hd.enc = (hd.enc as unknown[]).slice(1); }), r, expectOf, ON))).toBe("downgrade");
    expect(await code(() => openWithRecipientAsync(rewriteHeader(sealed, (hd) => { (hd.recipient as { kems: string[] }).kems = ["x-wing"]; }), r, expectOf, ON))).toBe("downgrade");
    expect(await code(() => openWithRecipientAsync(rewriteHeader(sealed, (hd) => { const e = (hd.enc as { value: string }[])[1]!; e.value = e.value.slice(0, 1000); }), r, expectOf, ON))).toBe("downgrade");
  });

  it("relabelled as X-Wing alone, it is not what the caller expects, nor what the key is for", async () => {
    const relabelled = rewriteHeader(sealed, (hd) => { hd.suite = SUITE_X_WING; hd.enc = (hd.enc as unknown[]).slice(0, 1); (hd.recipient as { kems: string[] }).kems = ["x-wing"]; });
    expect(await code(() => openWithRecipientAsync(relabelled, r, { ...expectOf, suite: SUITE_X_WING_HQC_V51 }, ON))).toBe("suite_mismatch");
    expect(await code(() => openWithRecipientAsync(relabelled, r, expectOf, ON))).toBe("bad_key");
  });

  it("a key with one family removed is neither sealed to nor read", async () => {
    const xOnly = generateRecipient();
    expect(await code(() => sealToRecipientAsync(input(), { ...xOnly, suite: SUITE_X_WING_HQC_V51 }, ON))).toBe("bad_key");
    const file = JSON.parse(publicKeyFile(r)) as { kems: string[] };
    file.kems = ["x-wing"];
    expect(await code(() => parsePublicKeyFile(JSON.stringify(file), ON))).toBe("bad_key");
  });

  it("the right X-Wing key with a wrong HQC key (or the reverse) does not open it: both families are needed", async () => {
    const other = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    const wrongHqc: RecipientSecret = { ...r, secretKey: cat(r.secretKey.subarray(0, 32), other.secretKey.subarray(32)) };
    const wrongXWing: RecipientSecret = { ...r, secretKey: cat(other.secretKey.subarray(0, 32), r.secretKey.subarray(32)) };
    expect(await code(() => openWithRecipientAsync(sealed, wrongHqc, expectOf, ON))).toBe("decrypt_failed");
    expect(await code(() => openWithRecipientAsync(sealed, wrongXWing, expectOf, ON))).toBe("decrypt_failed");
  }, SLOW);
});

describe("archive compatibility: the standard's id is added beside the pre-standard one", () => {
  /** FIPS 207's HQC, which does not exist yet: a stand-in under the standard's id (ML-KEM-1024; NOT HQC, not a second family). */
  const FIPS207_STAND_IN: Kem = {
    id: "hqc-256",
    families: ["test stand-in for FIPS 207 HQC-256: ML-KEM-1024, not HQC"],
    publicKeyBytes: 1568, secretKeyBytes: 3168, encBytes: 1568, seedBytes: 64, encapRandomBytes: 32,
    keygen: (seed) => ml_kem1024.keygen(seed),
    encap: (pk, rnd) => { const o = ml_kem1024.encapsulate(pk, rnd); return { enc: o.cipherText, sharedSecret: o.sharedSecret }; },
    decap: (enc, sk) => ml_kem1024.decapsulate(enc, sk),
  };
  const AFTER_FIPS207: SuiteOptions = { allowedSuites: [SUITE_X_WING, SUITE_TWO_FAMILY, SUITE_X_WING_HQC_V51], secondFamily: { "hqc-256": FIPS207_STAND_IN } };

  it("keeps the standard's id free: hqc-256 is not the v5.1 implementation, and its suite is unavailable today", () => {
    expect(SUITES[SUITE_TWO_FAMILY]!.kems).toEqual(["x-wing", "hqc-256"]);
    expect(HQC_256_V5_1.id).toBe("hqc-256-v5.1");
    expect(() => resolveSuite(SUITE_TWO_FAMILY, { allowedSuites: [SUITE_TWO_FAMILY] })).toThrow(/hqc-256, which is not available here: this id is kept for HQC as FIPS 207/);
  });

  it("an archive sealed under hqc-256-v5.1 opens after the standard's suite is enabled, and is never opened as the standard's", async () => {
    const old = await generateRecipientAsync(SUITE_X_WING_HQC_V51, ON);
    const archive = await sealToRecipientAsync(input(), old, ON);
    // Years later: the FIPS 207 suite is listed first for new archives; the v5.1 one stays for reading old ones.
    const fresh = generateRecipient(SUITE_TWO_FAMILY, AFTER_FIPS207);
    expect(openWithRecipient(sealToRecipient(input(), fresh, AFTER_FIPS207), fresh, expectOf, AFTER_FIPS207).plaintext).toEqual(input().plaintext);
    expect((await openWithRecipientAsync(archive, old, expectOf, AFTER_FIPS207)).plaintext).toEqual(input().plaintext);
    // Relabelled as the standard's suite, the old archive is refused: its key, its ciphertexts and its suite are v5.1's.
    const relabelled = rewriteHeader(archive, (hd) => { hd.suite = SUITE_TWO_FAMILY; (hd.recipient as { kems: string[] }).kems = ["x-wing", "hqc-256"]; (hd.enc as { kem: string }[])[1]!.kem = "hqc-256"; });
    expect(await code(() => openWithRecipientAsync(relabelled, old, expectOf, AFTER_FIPS207))).toBe("downgrade");
    expect(await code(() => openWithRecipientAsync(relabelled, { ...old, suite: SUITE_TWO_FAMILY, kems: ["x-wing", "hqc-256"] }, expectOf, AFTER_FIPS207))).toBe("downgrade");
  }, SLOW);

  it("combineFamilies takes an asynchronous second family and keeps the synchronous one synchronous", () => {
    expect(isAsyncKem(combineFamilies(X_WING, HQC_256_V5_1))).toBe(true);
    expect(isAsyncKem(combineFamilies(X_WING, FIPS207_STAND_IN))).toBe(false);
  });
});

describe("what the HQC code says it implements", () => {
  it("names the specification of its known answers and the library package.json pins, and never FIPS 207", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };
    expect(HQC_LIBRARY).toBe(`@webpqc/hqc ${pkg.dependencies["@webpqc/hqc"]}`);
    expect(HQC_SPEC).toMatch(/^HQC specification v5\.1 /);
    expect(HQC_SPEC).toContain("not FIPS 207");
    expect((JSON.parse(readFileSync(new URL("fixtures/hqc/kat-v5.1.json", import.meta.url), "utf8")) as { source: string }).source).toContain("HQC specification v5.1");
  });
});
