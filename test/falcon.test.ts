// Falcon-512 round 3, PRE-STANDARD (src/crypto/falcon.ts; docs/security/post-quantum.md, "Pre-standard families").
// Known answers first, verify-first: all 100 counts of the official falcon512-KAT.rsp from NIST's round 3 submission
// package (SHA-256 pinned, committed as test/fixtures/falcon/kat-512-round3.json by scripts/falcon-kat.ts): every
// message is drawn again from the KAT generator's DRBG and checked against the file, every signed message is rebuilt and
// checked against the file, and every signature verifies, attached (the file's format) and detached (what Purser
// carries); then key generation and signing reproduce the file byte for byte. Then the uses, each an ADDITIONAL leg: the
// anchor seal's four-leg suite and a release's signature file, and their refusals: off by default (fail closed), a leg
// removed (downgrade), and a seal made under falcon-512-round3 that still verifies once a standard id sits beside it.
// Throwaway keys from randomBytes, never a real one. No network.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { falcon512 } from "@noble/post-quantum/falcon.js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CRYPTO_ALLOW_LIST, CRYPTO_DISABLE_ENV, cryptoRefusal, KNOWN_SCHEMES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { ARTIFACT_SIGNATURES, artifactSignatureRefusal } from "../src/crypto/artifactSignature.js";
import {
  FALCON_512, FALCON_512_ROUND3, FALCON_SPEC, falconFramed, falconVerify, formatFalconSignatureFile, loadFalcon, signFalconArtifact, signFalconOffline, verifyFalconSignatureFile,
} from "../src/crypto/falcon.js";
import {
  LEGS, SEAL_ENV, SUITE_FALCON_R3, SUITE_FN_DSA, SUITE_FULL, SUITES, sealKeysFromEnv, sealKeysFromSeeds, sealRoot, sealTrustOf, subjectOfRecord, verifySeal,
  type SealKeys, type SealRecord, type SealSubject, type SealTrust,
} from "../src/anchor/rootSeal.js";
import { NistDrbg } from "./fixtures/frodokem/nistDrbg.js";

const SLOW = 240_000;
interface KatRecord { count: number; seed: string; mlen: number; msg_sha256: string; pk: string; sk_sha256: string; nonce: string; esig: string; sm_sha256: string }
const KAT = JSON.parse(readFileSync(new URL("fixtures/falcon/kat-512-round3.json", import.meta.url), "utf8")) as { package: { url: string; sha256: string; member: string }; file_sha256: string; records: KatRecord[] };

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const un = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const cat = (...a: Uint8Array[]) => new Uint8Array(Buffer.concat(a));

/** Each count's message, drawn again as PQCgenKAT_sign.c draws it: entropy 00..2f, then per count seed (48) and msg (33*(i+1)). */
function katMessages(): { seed: string; msg: Uint8Array }[] {
  const outer = new NistDrbg(Uint8Array.from({ length: 48 }, (_, i) => i));
  return KAT.records.map((_, i) => {
    const seed = Buffer.from(outer.bytes(48)).toString("hex");
    return { seed, msg: outer.bytes(33 * (i + 1)) };
  });
}

describe("Falcon-512 round 3: the official known answers, every count", () => {
  const msgs = katMessages();

  it("is falcon512-KAT.rsp of the round 3 submission package, both SHA-256 pinned, 100 counts", () => {
    expect(KAT.package).toEqual({
      url: "https://csrc.nist.gov/CSRC/media/Projects/post-quantum-cryptography/documents/round-3/submissions/Falcon-Round3.zip",
      sha256: "fd58f0454f6bfb4713734e60b2d2d75d96fbae62d5180fceeef1039df5362f44",
      member: "Falcon/falcon-round3/KAT/falcon512-KAT.rsp",
    });
    expect(KAT.file_sha256).toBe("dd75c946fdedef4ec46a2bee7e10c65c9126f1a839b9ced6921fd45f7354b5cd");
    expect(KAT.records.map((r) => r.count)).toEqual([...Array(100).keys()]);
  });

  it("verify first: every count's message and signed message are the file's, and its signature verifies, attached and detached", async () => {
    const f = await loadFalcon();
    for (const [i, r] of KAT.records.entries()) {
      const { seed, msg } = msgs[i]!;
      const pk = un(r.pk), nonce = un(r.nonce), esig = un(r.esig);
      // The file's own bytes, rebuilt: sm = u16be(len(esig)) || nonce || msg || esig.
      const len = new Uint8Array(2);
      new DataView(len.buffer).setUint16(0, esig.length);
      const sm = cat(len, nonce, msg, esig);
      expect({ count: r.count, seed, msg: sha(msg), sm: sha(sm), header: esig[0] }).toEqual({ count: r.count, seed: r.seed, msg: r.msg_sha256, sm: r.sm_sha256, header: 0x29 });
      expect(Buffer.from(falcon512.attached.open(sm, pk)).equals(msg)).toBe(true);
      // The detached form Purser carries: header 0x39 (0x30 + log2 512), the same nonce and compressed s2.
      const detached = cat(Uint8Array.of(0x39), nonce, esig.subarray(1));
      expect(detached.length).toBeLessThanOrEqual(FALCON_512.maxSignature);
      expect({ count: r.count, ok: falconVerify(f, detached, msg, pk) }).toEqual({ count: r.count, ok: true });
      // And refuses one bit off, in the signature or the message.
      const bad = detached.slice();
      bad[bad.length - 1]! ^= 1;
      expect(falconVerify(f, bad, msg, pk)).toBe(false);
      const otherMsg = msg.slice();
      otherMsg[0]! ^= 1;
      expect(falconVerify(f, detached, otherMsg, pk)).toBe(false);
    }
  }, SLOW);

  it("key generation and signing reproduce the file byte for byte from each count's DRBG", () => {
    for (const [i, r] of KAT.records.entries()) {
      const drbg = new NistDrbg(un(r.seed));
      const k = falcon512.keygen(drbg.bytes(48)); // crypto_sign_keypair: randombytes(seed, 48)
      // crypto_sign: randombytes(nonce, 40), then randombytes(seed, 48): one DRBG call each.
      const sm = falcon512.attached.seal(msgs[i]!.msg, k.secretKey, { random: (n?: number) => drbg.bytes(n!) });
      expect({ count: r.count, pk: Buffer.from(k.publicKey).toString("hex"), sk: sha(k.secretKey), sm: sha(sm) }).toEqual({ count: r.count, pk: r.pk, sk: r.sk_sha256, sm: r.sm_sha256 });
    }
  }, SLOW);

  it("refuses what is malformed without throwing: wrong key length, a signature too short or too long", async () => {
    const f = await loadFalcon();
    const r = KAT.records[0]!;
    const sig = cat(Uint8Array.of(0x39), un(r.nonce), un(r.esig).subarray(1));
    const msg = msgs[0]!.msg;
    expect(falconVerify(f, sig, msg, un(r.pk).subarray(1))).toBe(false);
    expect(falconVerify(f, sig.subarray(0, 41), msg, un(r.pk))).toBe(false);
    expect(falconVerify(f, cat(sig, new Uint8Array(FALCON_512.maxSignature)), msg, un(r.pk))).toBe(false);
  });
});

describe("named for what it is, known to the switch, off by default", () => {
  afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_DISABLE_ENV]; });

  it("is falcon-512-round3 everywhere, never FN-DSA: its own artifact-signature id and its own seal suite, beside the reserved fn-dsa-512 ones", () => {
    // pq-families-extra (4 Dec) added the experimental families' artifact legs after it.
    expect(KNOWN_SCHEMES["artifact-signature"]).toEqual(["hss-lms-sha256", "fn-dsa-512", "falcon-512-round3", "mayo-1-r3", "uov-Is-pkc-skc-r3", "sqisign-p324-3-r3", "faest-128s-r3"]);
    expect(KNOWN_SCHEMES["anchor-seal-suite"]).toContain(SUITE_FALCON_R3);
    expect(SUITE_FALCON_R3).toBe("purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1");
    expect(ARTIFACT_SIGNATURES["falcon-512-round3"]).toMatchObject({ family: "NTRU lattice", implemented: true, preStandard: expect.stringMatching(/not FIPS 206/) });
    expect(ARTIFACT_SIGNATURES["fn-dsa-512"].implemented).toBe(false);
    // Added beside the full suite's three legs, never instead of one; and never the FN-DSA suite's leg.
    expect(SUITES[SUITE_FALCON_R3]).toEqual([...SUITES[SUITE_FULL], FALCON_512_ROUND3]);
    expect(SUITES[SUITE_FN_DSA]).not.toContain(FALCON_512_ROUND3);
    expect(LEGS[FALCON_512_ROUND3]).toEqual({ family: "ntru-lattice", publicKey: 897, signature: 752, minSignature: 42 });
  });

  it("the kill switch fails closed: not listed, refused naming the switch; no override turns it on; a malformed override refuses it too", async () => {
    expect(CRYPTO_ALLOW_LIST["artifact-signature"]).not.toContain(FALCON_512_ROUND3);
    expect(CRYPTO_ALLOW_LIST["anchor-seal-suite"]).not.toContain(SUITE_FALCON_R3);
    expect(artifactSignatureRefusal(FALCON_512_ROUND3)).toMatch(/artifact-signature:falcon-512-round3 is disabled by the crypto-agility switch .*fail closed/);
    expect(cryptoRefusal("anchor-seal-suite", SUITE_FALCON_R3)).toMatch(/is disabled by the crypto-agility switch/);
    setCryptoOverride({ allow: { "artifact-signature": ["hss-lms-sha256", FALCON_512_ROUND3] } });
    expect(artifactSignatureRefusal(FALCON_512_ROUND3)).toMatch(/disabled/);
    setCryptoOverride(null);
    process.env[CRYPTO_DISABLE_ENV] = "not a kind:id";
    expect(artifactSignatureRefusal(FALCON_512_ROUND3)).toMatch(/misconfigured/);
    const f = await loadFalcon();
    const k = falcon512.keygen();
    const file = formatFalconSignatureFile({ context: "purser.release/v1", publicKey: k.publicKey, message: new Uint8Array([1]), signature: signFalconOffline(f, falconFramed("purser.release/v1", new Uint8Array([1])), k.secretKey) });
    expect(await verifyFalconSignatureFile(new Uint8Array([1]), file, k.publicKey, "purser.release/v1")).toMatchObject({ ok: false, reason: expect.stringMatching(/misconfigured/) });
    delete process.env[CRYPTO_DISABLE_ENV];
    expect(await verifyFalconSignatureFile(new Uint8Array([1]), file, k.publicKey, "purser.release/v1")).toMatchObject({ ok: false, reason: expect.stringMatching(/crypto-agility switch/) });
    await expect(signFalconArtifact(new Uint8Array([1]), k.secretKey, "purser.release/v1")).rejects.toThrow(/crypto-agility switch/);
  });
});

describe("a release's Falcon leg (a signature file beside SLH-DSA's)", () => {
  const ON = { allowedArtifactSignatures: [FALCON_512_ROUND3] };
  const ctx = "purser.release/v1";
  const file = new TextEncoder().encode("purser-1.4.0.tgz  sha256 0123...\n");
  const k = falcon512.keygen();

  it("round trips when a drill lists it, and records the pre-standard id in the file", async () => {
    const sig = await signFalconArtifact(file, k.secretKey, ctx, ON);
    expect(sig.split("\n").slice(0, 2)).toEqual(["purser-falcon-signature-v1", "algorithm: falcon-512-round3"]);
    expect(await verifyFalconSignatureFile(file, sig, k.publicKey, ctx, ON)).toMatchObject({ ok: true, summary: expect.stringMatching(/pre-standard: Falcon round 3, not FIPS 206/) });
  });

  it("refuses another file, context, key, algorithm line, or a signature changed by one bit", async () => {
    const sig = await signFalconArtifact(file, k.secretKey, ctx, ON);
    const other = falcon512.keygen();
    expect(await verifyFalconSignatureFile(new TextEncoder().encode("another file"), sig, k.publicKey, ctx, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/not the one that was signed/) });
    expect(await verifyFalconSignatureFile(file, sig, k.publicKey, "purser.appliance-image/v1", ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/not purser.appliance-image/) });
    expect(await verifyFalconSignatureFile(file, sig, other.publicKey, ctx, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/another key/) });
    // Relabelled as the standard's: a falcon-512-round3 file is never read as fn-dsa-512, nor the reverse.
    expect(await verifyFalconSignatureFile(file, sig.replace("algorithm: falcon-512-round3", "algorithm: fn-dsa-512"), k.publicKey, ctx, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/fn-dsa-512, not falcon-512-round3/) });
    const line = sig.split("\n").find((l) => l.startsWith("signature: "))!;
    const raw = Buffer.from(line.slice(11), "base64");
    raw[raw.length - 1]! ^= 1;
    expect(await verifyFalconSignatureFile(file, sig.replace(line, `signature: ${raw.toString("base64")}`), k.publicKey, ctx, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/does not verify/) });
    // A list that does not name it refuses it, fail closed.
    expect(await verifyFalconSignatureFile(file, sig, k.publicKey, ctx, { allowedArtifactSignatures: ["hss-lms-sha256"] })).toMatchObject({ ok: false, reason: expect.stringMatching(/disabled .*fail closed/) });
  });
});

describe("the anchor seal's four-leg suite with Falcon-512 round 3", () => {
  const S: SealSubject = subjectOfRecord(JSON.parse(readFileSync(new URL("../docs/runs/2026-11-19-alta-merkle.json", import.meta.url), "utf8")));
  const T0 = new Date("2026-12-04T09:00:00.000Z");
  const ON = [SUITE_FALCON_R3, SUITE_FULL];
  let keys: SealKeys, trust: SealTrust, four: SealRecord, three: SealRecord;

  beforeAll(async () => {
    keys = await sealKeysFromSeeds({ ed25519: randomBytes(32), mlDsa65: randomBytes(32), slhDsa: randomBytes(72), falcon512Round3SecretKey: falcon512.keygen().secretKey });
    trust = sealTrustOf(keys);
    four = await sealRoot(S, keys, { now: T0, allowedSuites: ON });
    three = await sealRoot(S, keys, { now: T0 }); // the committed list: the default is unchanged
  }, SLOW);
  afterEach(() => { delete process.env[CRYPTO_DISABLE_ENV]; });

  it("by default a sealer with a Falcon key still makes the three-leg seal; listed first, the four-leg one, which verifies", async () => {
    expect(three.suite).toBe(SUITE_FULL);
    expect(three.legs.map((l) => l.alg)).toEqual(["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"]);
    expect(four.suite).toBe(SUITE_FALCON_R3);
    expect(four.legs.map((l) => l.alg)).toEqual(["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "falcon-512-round3"]);
    expect(await verifySeal(four, S, trust, { allowedSuites: ON })).toMatchObject({ ok: true, families: ["elliptic-curve", "module-lattice", "hash-based", "ntru-lattice"] });
  }, SLOW);

  it("fails closed by default: the committed switch refuses to make or verify it, and a malformed override allows no suite", async () => {
    await expect(sealRoot(S, keys, { suite: SUITE_FALCON_R3 })).rejects.toThrow(/is disabled/);
    expect(await verifySeal(four, S, trust)).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringContaining(`anchor-seal-suite:${SUITE_FALCON_R3}`) });
    process.env[CRYPTO_DISABLE_ENV] = "anchor-seal-suite";
    expect(await verifySeal(four, S, trust)).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringMatching(/lists none/) });
  });

  it("refuses a family removed: the Falcon leg stripped, a seal without it where a Falcon key is pinned, or the leg forged", async () => {
    const stripped = { ...four, legs: four.legs.slice(0, 3) };
    expect(await verifySeal(stripped, S, trust, { allowedSuites: ON })).toMatchObject({ ok: false, reason: "missing_leg" });
    // Relabelled as the three-leg suite: a verifier that pins a Falcon key accepts no suite without that leg.
    expect(await verifySeal({ ...stripped, suite: SUITE_FULL }, S, trust, { allowedSuites: ON })).toMatchObject({ ok: false, reason: "downgrade", detail: expect.stringContaining("falcon-512-round3") });
    expect(await verifySeal(three, S, trust, { allowedSuites: ON })).toMatchObject({ ok: false, reason: "downgrade" });
    // And the three-leg seal still verifies where no Falcon key is pinned (adding the leg weakened nothing).
    const { [FALCON_512_ROUND3]: _f, ...trustWithoutFalcon } = trust;
    expect(await verifySeal(three, S, trustWithoutFalcon as SealTrust, { allowedSuites: ON })).toMatchObject({ ok: true });
    const forged = JSON.parse(JSON.stringify(four)) as SealRecord;
    const raw = Buffer.from(forged.legs[3]!.sig, "base64url");
    raw[raw.length - 1]! ^= 1;
    forged.legs[3]!.sig = raw.toString("base64url");
    expect(await verifySeal(forged, S, trust, { allowedSuites: ON })).toMatchObject({ ok: false, reason: "bad_signature", detail: "the falcon-512-round3 leg does not verify" });
    const long = JSON.parse(JSON.stringify(four)) as SealRecord;
    long.legs[3]!.sig = Buffer.alloc(753, 1).toString("base64url");
    expect(await verifySeal(long, S, trust, { allowedSuites: ON })).toMatchObject({ ok: false, reason: "malformed", detail: expect.stringContaining("42 to 752") });
  }, SLOW);

  it("an archive sealed under falcon-512-round3 still verifies once the standard's id (fn-dsa-512) is added beside it, and is never read as it", async () => {
    // FIPS 206 lands: its suite is listed too (first, for new seals). The Falcon seal names its own suite and leg.
    const afterFips206 = [SUITE_FN_DSA, SUITE_FALCON_R3, SUITE_FULL];
    expect(await verifySeal(four, S, trust, { allowedSuites: afterFips206 })).toMatchObject({ ok: true, suite: SUITE_FALCON_R3 });
    // Relabelled as FN-DSA, it is refused: the suite is inside what every leg signs, and its fourth leg is not fn-dsa-512.
    const relabelled = { ...four, suite: SUITE_FN_DSA };
    expect((await verifySeal(relabelled, S, trust, { allowedSuites: afterFips206 })).ok).toBe(false);
    expect(SUITES[SUITE_FN_DSA].includes(four.legs[3]!.alg)).toBe(false);
  });

  it("takes the Falcon key from its own variable, as a whole secret key (never a seed), and derives its public key", async () => {
    const sk = falcon512.keygen().secretKey;
    const env = { [SEAL_ENV.ed25519]: randomBytes(32).toString("base64url"), [SEAL_ENV.slhDsa]: randomBytes(72).toString("base64url"), [SEAL_ENV.falcon512Round3]: Buffer.from(sk).toString("base64url") };
    const k = await sealKeysFromEnv(env);
    expect(Buffer.from(k.falcon512Round3!.publicKey).equals(Buffer.from(falcon512.getPublicKey(sk)))).toBe(true);
    expect(SEAL_ENV.falcon512Round3).toBe("PURSER_SEAL_FALCON_512_ROUND3_KEY");
    await expect(sealKeysFromEnv({ ...env, [SEAL_ENV.falcon512Round3]: Buffer.from(sk.subarray(1)).toString("base64url") })).rejects.toThrow(/1281 bytes/);
  }, SLOW);
});

describe("what the Falcon code says it implements", () => {
  it("names the round 3 specification its known answers come from, and never FIPS 206", () => {
    expect(FALCON_SPEC).toMatch(/^Falcon round 3 specification v1\.2 /);
    expect(FALCON_SPEC).toContain("not FIPS 206");
    expect(KAT.package.url).toMatch(/round-3\/submissions\/Falcon-Round3\.zip$/);
  });
});
