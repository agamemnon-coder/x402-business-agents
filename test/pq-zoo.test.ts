// The experimental post-quantum families (4 Dec 2026; src/crypto/pqzoo/, docs/security/pq-families-research.md, "The
// experimental families"): MAYO-1 and UOV-Is (multivariate), SQIsign (isogeny), FAEST-128s (VOLE-in-the-head over
// AES) as extra legs on the anchor seal and on releases, and Classic McEliece mceliece6688128f as an extra KEM leg of
// an archive suite beside X-Wing. Known answers first: the official .rsp files of each submission package, pinned by
// SHA-256 (test/fixtures/pqzoo/kat.json, scripts/pq-zoo-kat.ts), replayed through the committed WebAssembly modules.
// Then the rules: each family is OFF by default and no override turns it on (fail closed); a record with a family
// removed is refused (downgrade); the default suites are unchanged; a record made under today's version id still
// verifies when a later id is added; McEliece's 1 MB keys are handled; none of it is on the payment approval path.
// No network; every key is a throwaway from a fixed public seed.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { SEAL_SCHEMA, sealKeysFromSeeds, sealRoot, sealTrustOf, SUITE_FULL, SUITE_FULL_87, SUITE_MAYO, SUITE_NO_LATTICE, SUITES, verifySeal, ZOO_SEAL_SUITES, type SealRecord, type SealTrust } from "../src/anchor/rootSeal.js";
import { CRYPTO_ALLOW_LIST, CRYPTO_POLICY_FILE_ENV, cryptoRefusal, KNOWN_SCHEMES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { ARTIFACT_SIGNATURES } from "../src/crypto/artifactSignature.js";
import { extraLegKeyFromSeed, extraLegRefusal, signExtraLeg, verifyExtraLegs } from "../src/crypto/pqzoo/artifactLeg.js";
import { LIBOQS, ZOO, ZOO_SIG_IDS, type ZooId, type ZooSigId } from "../src/crypto/pqzoo/families.js";
import { registerZooModule, ZooError, zooFromModule, zooModule, zooModuleBytes } from "../src/crypto/pqzoo/wasm.js";
import { MAGIC, openWithRecipient, parseEnvelope, recipientKid, sealToRecipient, type RecipientSecret } from "../src/crypto/pqenc/envelope.js";
import { generateRecipient, parsePublicKeyFile, publicKeyFile } from "../src/crypto/pqenc/keys.js";
import { CLASSIC_MCELIECE_6688128F } from "../src/crypto/pqenc/mceliece.js";
import { PqEncError, resolveSuite, SUITE_X_WING, SUITE_X_WING_MCELIECE, SUITES as PQENC_SUITES } from "../src/crypto/pqenc/suites.js";
import { FILES, katRequests, replay, type KatSet } from "../scripts/pq-zoo-kat.js";
import { ARCHIVE, CONTEXT, RELEASE, seedOf, SUBJECT } from "./fixtures/pqzoo/makeRecords.js";
import { isAsyncKem } from "../src/crypto/pqenc/kems.js";

const SLOW = 300_000;
const KAT = JSON.parse(readFileSync(new URL("fixtures/pqzoo/kat.json", import.meta.url), "utf8")) as { sets: KatSet[] };
interface Records { seal_trust: SealTrust; seals: SealRecord[]; release_legs: { id: ZooSigId; public_key: string; file: string }[]; mceliece_envelope: string }
const REC = JSON.parse(readFileSync(new URL("fixtures/pqzoo/records.json", import.meta.url), "utf8")) as Records;
const MCE: readonly string[] = [SUITE_X_WING_MCELIECE];
const code = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof PqEncError) return e.code; throw e; } return "no refusal"; };
const trustFor = (id: ZooSigId): SealTrust => ({ "ed25519": REC.seal_trust["ed25519"], "ml-dsa-65": REC.seal_trust["ml-dsa-65"]!, "slh-dsa-sha2-192s": REC.seal_trust["slh-dsa-sha2-192s"], [id]: REC.seal_trust[id]! });
const sealOf = (id: ZooSigId): SealRecord => REC.seals.find((s) => s.suite === ZOO_SEAL_SUITES[id])!;
const legPk = (id: ZooSigId) => new Uint8Array(Buffer.from(REC.release_legs.find((l) => l.id === id)!.public_key, "base64"));
const legFile = (id: ZooSigId) => REC.release_legs.find((l) => l.id === id)!.file;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The fixture archive's recipient, derived again from its public seed (test keys only). */
function mceRecipient(): RecipientSecret {
  const suite = resolveSuite(SUITE_X_WING_MCELIECE, { allowedSuites: MCE });
  if (suite.kind !== "kem" || isAsyncKem(suite.kem)) throw new Error("not a synchronous KEM suite");
  const { publicKey, secretKey } = suite.kem.keygen(seedOf(suite.kem.seedBytes, 30));
  return { suite: suite.id, kems: [...suite.kems], kid: recipientKid(suite.kems, publicKey), publicKey, secretKey };
}
let recipient: RecipientSecret;
beforeAll(() => { recipient = mceRecipient(); }, SLOW);
afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_POLICY_FILE_ENV]; });

describe("the official known-answer files, pinned and replayed through the WebAssembly modules", () => {
  it("are the submission packages' files, each pinned by SHA-256, with every count", () => {
    expect(KAT.sets.map((s) => [s.id, s.file_sha256, s.records.length])).toEqual(FILES.map((f) => [f.id, f.sha256, ZOO[f.id].kind === "kem" ? 10 : 100]));
    for (const s of KAT.sets) {
      expect(s.package).toMatch(/^https:\/\/(csrc\.nist\.gov\/csrc\/media\/Projects\/pqc-dig-sig\/documents\/|classic\.mceliece\.org\/nist\/)/);
      expect(s.package_sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    // The request files' seeds and messages are the NIST generator's from bytes 0..47: regenerated here, not trusted.
    for (const s of KAT.sets) expect(katRequests(s.records.length, ZOO[s.id].kind === "kem").map((r) => Buffer.from(r.seed).toString("hex"))).toEqual(s.records.map((r) => r.seed));
  });

  it("each module is the pinned file, built from the pinned liboqs, with the table's sizes", () => {
    expect(LIBOQS).toMatchObject({ version: "0.17.0-rc1", commit: "7a3ace82dff5e2f70a70da49fa382eef4106c086" });
    for (const id of Object.keys(ZOO) as ZooId[]) {
      expect(ZOO[id].wasmSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(() => zooModuleBytes(id)).not.toThrow();
      expect(zooModule(id).sizes).toMatchObject({ publicKey: ZOO[id].publicKey, secretKey: ZOO[id].secretKey });
    }
    expect(readFileSync(new URL("../scripts/pq-zoo-wasm.sh", import.meta.url), "utf8")).toContain(`LIBOQS_COMMIT="${LIBOQS.commit}"`);
  });

  it("a module that is not the family's is refused before use (its sizes), and nothing is registered in its place", () => {
    const mayo = new WebAssembly.Module(zooModuleBytes("mayo-1-r3") as Uint8Array<ArrayBuffer>);
    expect(() => zooFromModule("uov-Is-pkc-skc-r3", mayo)).toThrow(ZooError);
    expect(() => zooFromModule("uov-Is-pkc-skc-r3", mayo)).toThrow(/sizes/);
    registerZooModule("mayo-1-r3", mayo); // what a Worker does with its imported module: the same instance works
    expect(zooModule("mayo-1-r3").keypairFromSeed(new Uint8Array(48)).publicKey).toHaveLength(1456);
  });

  // Every count of the fast families; the first counts of FAEST-128s and SQIsign, whose signing takes about a second in
  // WebAssembly: all 100 of theirs are replayed by npm run pq-zoo-kat -- check, recorded below.
  const COUNTS: Record<ZooId, number> = { "mayo-1-r3": 100, "uov-Is-pkc-skc-r3": 100, "classic-mceliece-6688128f-iso": 10, "sqisign-p324-3-r3": 8, "faest-128s-r3": 5 };
  for (const set of KAT.sets) {
    it(`${set.id}: key generation, ${ZOO[set.id].kind === "kem" ? "encapsulation and decapsulation" : "signing and verification"} give the official bytes for counts 0 to ${COUNTS[set.id] - 1}`, () => {
      const reqs = katRequests(set.records.length, ZOO[set.id].kind === "kem");
      for (const r of set.records.slice(0, COUNTS[set.id])) expect(replay(set, r, reqs[r.count]!.msg)).toEqual({ ...r, verified: true });
    }, SLOW);
  }

  it("every count of every family matched when last replayed in full (npm run pq-zoo-kat -- check --record), with these modules", () => {
    const dir = new URL("../docs/evidence/", import.meta.url);
    const latest = readdirSync(dir).filter((f) => /^pq-zoo-kat-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)!;
    const ev = JSON.parse(readFileSync(new URL(latest, dir), "utf8")) as { modules: Record<string, string>; results: { id: string; counts: number; matched: number; failed: number[] }[] };
    expect(ev.modules).toEqual(Object.fromEntries(KAT.sets.map((s) => [s.id, ZOO[s.id].wasmSha256])));
    expect(ev.results.map((r) => [r.id, r.matched, r.failed])).toEqual(KAT.sets.map((s) => [s.id, s.records.length, []]));
  });
});

describe("off by default: the one kill switch fails closed for every family", () => {
  const ids = {
    "anchor-seal-suite": Object.values(ZOO_SEAL_SUITES),
    "artifact-signature": [...ZOO_SIG_IDS],
    "pq-encryption-suite": [SUITE_X_WING_MCELIECE],
  } as const;

  it("each is known to the switch, implemented, and NOT listed; no override can list it", () => {
    for (const [kind, list] of Object.entries(ids) as [keyof typeof ids, readonly string[]][]) for (const id of list) {
      expect(KNOWN_SCHEMES[kind]).toContain(id);
      expect(CRYPTO_ALLOW_LIST[kind]).not.toContain(id);
      expect(cryptoRefusal(kind, id)).toMatch(new RegExp(`${kind}:.*disabled by the crypto-agility switch`));
      setCryptoOverride({ allow: { [kind]: [...KNOWN_SCHEMES[kind]] } }); // an override only narrows
      expect(cryptoRefusal(kind, id)).toMatch(/disabled by the crypto-agility switch/);
      setCryptoOverride(null);
    }
    for (const id of ZOO_SIG_IDS) expect(ARTIFACT_SIGNATURES[id]).toMatchObject({ implemented: true, experimental: true });
    for (const id of Object.keys(PQENC_SUITES)) if (id === SUITE_X_WING_MCELIECE) expect(PQENC_SUITES[id]!.experimental).toMatch(/BSI/);
  });

  it("the anchor seal: none is made under a family's suite, and a genuine one is refused (suite_disabled)", async () => {
    const keys = await sealKeysFromSeeds({ ed25519: seedOf(32, 1), mlDsa65: seedOf(32, 2), slhDsa: seedOf(72, 3), zoo: { "mayo-1-r3": seedOf(48, 10) } });
    await expect(sealRoot(SUBJECT, keys, { suite: SUITE_MAYO })).rejects.toThrow(/disabled/);
    for (const id of ZOO_SIG_IDS) {
      const v = await verifySeal(sealOf(id), SUBJECT, trustFor(id));
      expect(v).toMatchObject({ ok: false, reason: "suite_disabled" });
      if (!v.ok) expect(v.detail).toContain("crypto-agility switch");
    }
  }, SLOW);

  it("a release's extra leg: none is signed, and a genuine one is refused (switch_off)", () => {
    for (const id of ZOO_SIG_IDS) {
      expect(() => signExtraLeg(id, seedOf(48, 99), CONTEXT, RELEASE)).toThrow(/crypto-agility switch/);
      expect(verifyExtraLegs(RELEASE, [legFile(id)], { [id]: legPk(id) }, CONTEXT)).toMatchObject({ ok: false, reason: "switch_off" });
      // An unpinned leg that the switch refuses is named as switched off, not as merely unexpected.
      expect(verifyExtraLegs(RELEASE, [legFile(id)], {}, CONTEXT)).toMatchObject({ ok: false, reason: "switch_off" });
    }
  });

  it("the archive suite: no key is made, nothing is sealed or opened under it (suite_disabled)", () => {
    expect(code(() => resolveSuite(SUITE_X_WING_MCELIECE))).toBe("suite_disabled");
    expect(code(() => generateRecipient(SUITE_X_WING_MCELIECE))).toBe("suite_disabled");
    expect(code(() => openWithRecipient(Buffer.from(REC.mceliece_envelope, "base64"), recipient, ARCHIVE))).toBe("suite_disabled");
    expect(code(() => sealToRecipient({ ...ARCHIVE, plaintext: new Uint8Array(1) }, recipient))).toBe("suite_disabled");
    expect(code(() => parsePublicKeyFile(publicKeyFile(recipient)))).toBe("suite_disabled");
  }, SLOW);
});

describe("a family removed is refused (downgrade), and so is anything else changed", () => {
  it("the seal: its extra leg stripped, or relabelled to the three-leg suite", async () => {
    const opt = { allowedSuites: [...Object.values(ZOO_SEAL_SUITES), SUITE_FULL, SUITE_NO_LATTICE] };
    for (const id of ZOO_SIG_IDS) {
      const seal = sealOf(id);
      expect(await verifySeal(seal, SUBJECT, trustFor(id), opt)).toEqual({ ok: true, suite: ZOO_SEAL_SUITES[id], legs: [...SUITES[ZOO_SEAL_SUITES[id]]], families: expect.arrayContaining(["elliptic-curve", "module-lattice", "hash-based"]) });
      const stripped = copy(seal); stripped.legs = stripped.legs.filter((l) => l.alg !== id);
      expect(await verifySeal(stripped, SUBJECT, trustFor(id), opt)).toMatchObject({ ok: false, reason: "missing_leg" });
      const relabelled = { ...stripped, suite: SUITE_FULL };
      expect(await verifySeal(relabelled, SUBJECT, trustFor(id), opt)).toMatchObject({ ok: false, reason: "downgrade" });
      // Without the family pinned, the relabelled seal still fails: the suite is inside what every leg signed.
      const { [id]: _drop, ...threeLegs } = trustFor(id);
      expect(await verifySeal(relabelled, SUBJECT, threeLegs as SealTrust, opt)).toMatchObject({ ok: false, reason: "bad_signature" });
      const flipped = copy(seal); const l = flipped.legs.find((x) => x.alg === id)!;
      l.sig = `${l.sig.slice(0, 20)}${l.sig[20] === "A" ? "B" : "A"}${l.sig.slice(21)}`;
      expect(await verifySeal(flipped, SUBJECT, trustFor(id), opt)).toMatchObject({ ok: false, reason: "bad_signature" });
    }
    expect(sealOf("mayo-1-r3").schema).toBe(SEAL_SCHEMA);
  }, SLOW);

  it("a release: every pinned family must carry its own verifying leg, and nothing else", () => {
    const all = { allowed: [...ZOO_SIG_IDS] };
    const pins = Object.fromEntries(ZOO_SIG_IDS.map((id) => [id, legPk(id)]));
    const files = ZOO_SIG_IDS.map(legFile);
    expect(verifyExtraLegs(RELEASE, files, pins, CONTEXT, all)).toMatchObject({ ok: true, legs: [...ZOO_SIG_IDS] });
    expect(verifyExtraLegs(RELEASE, files.slice(1), pins, CONTEXT, all)).toMatchObject({ ok: false, reason: "downgrade" });
    expect(verifyExtraLegs(RELEASE, [], { "mayo-1-r3": legPk("mayo-1-r3") }, CONTEXT, all)).toMatchObject({ ok: false, reason: "downgrade" });
    expect(verifyExtraLegs(RELEASE, files, { "mayo-1-r3": legPk("mayo-1-r3") }, CONTEXT, all)).toMatchObject({ ok: false, reason: "unexpected_leg" });
    expect(verifyExtraLegs(RELEASE, [files[0]!, files[0]!], pins, CONTEXT, all)).toMatchObject({ ok: false, reason: "duplicate_leg" });
    expect(verifyExtraLegs(RELEASE, files, pins, "purser.appliance-image/v1", all)).toMatchObject({ ok: false, reason: "wrong_context" });
    expect(verifyExtraLegs(new TextEncoder().encode("another file\n"), files, pins, CONTEXT, all)).toMatchObject({ ok: false, reason: "wrong_file" });
    expect(verifyExtraLegs(RELEASE, files, { ...pins, "sqisign-p324-3-r3": extraLegKeyFromSeed("sqisign-p324-3-r3", seedOf(48, 77)).publicKey }, CONTEXT, all)).toMatchObject({ ok: false, reason: "untrusted_key" });
    // One family off (here: the list given names three of four): a pinned family that is off refuses the whole release.
    expect(verifyExtraLegs(RELEASE, files, pins, CONTEXT, { allowed: ZOO_SIG_IDS.slice(1) })).toMatchObject({ ok: false, reason: "switch_off" });
    const tampered = files[3]!.replace(/signature: (.{10})(.)/, (_m, a: string, b: string) => `signature: ${a}${b === "A" ? "B" : "A"}`);
    expect(verifyExtraLegs(RELEASE, [...files.slice(0, 3), tampered], pins, CONTEXT, all)).toMatchObject({ ok: false, reason: "bad_signature" });
  }, SLOW);

  it("the archive: an envelope without its McEliece ciphertext, under another suite, or to a key without the family", () => {
    const o = { allowedSuites: [SUITE_X_WING, SUITE_X_WING_MCELIECE] };
    const bytes = new Uint8Array(Buffer.from(REC.mceliece_envelope, "base64"));
    expect(new TextDecoder().decode(openWithRecipient(bytes, recipient, ARCHIVE, o).plaintext)).toBe("invoice archive, 2026\n");
    // The McEliece ciphertext removed from the header (a re-framed envelope): refused before any key is touched.
    const p = parseEnvelope(bytes);
    const h = { ...p.header, enc: p.header.enc.filter((e) => e.kem === "x-wing"), recipient: { ...p.header.recipient, kems: ["x-wing"] } };
    const header = new TextEncoder().encode(JSON.stringify(h));
    const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, header.length);
    const reframed = new Uint8Array(Buffer.concat([MAGIC, len, header, p.body]));
    expect(code(() => openWithRecipient(reframed, recipient, ARCHIVE, o))).toBe("downgrade");
    expect(code(() => openWithRecipient(bytes, recipient, { ...ARCHIVE, suite: SUITE_X_WING }, o))).toBe("suite_mismatch");
    const xwingOnly = generateRecipient(SUITE_X_WING);
    expect(code(() => openWithRecipient(bytes, xwingOnly, ARCHIVE, o))).toBe("bad_key");
    // The right X-Wing half with another McEliece half does not open it (both shared secrets are in the key).
    const mceKey = CLASSIC_MCELIECE_6688128F.keygen(seedOf(48, 31));
    const mixed = { ...recipient, secretKey: new Uint8Array(Buffer.concat([recipient.secretKey.subarray(0, 32), mceKey.secretKey])) };
    expect(code(() => openWithRecipient(bytes, mixed, ARCHIVE, o))).toBe("decrypt_failed");
    expect(code(() => openWithRecipient(bytes, recipient, { ...ARCHIVE, tenant: "co_other" }, o))).toBe("tenant_mismatch");
  }, SLOW);
});

describe("the default suites are unchanged", () => {
  it("the committed lists are exactly what they were before the families", () => {
    // pq-closeout (4 Dec) put the ML-DSA-87 suite first; none of the families' suites is listed.
    expect(CRYPTO_ALLOW_LIST["anchor-seal-suite"]).toEqual([SUITE_FULL_87, SUITE_FULL, SUITE_NO_LATTICE]);
    expect(CRYPTO_ALLOW_LIST["artifact-signature"]).toEqual(["hss-lms-sha256"]);
    expect(CRYPTO_ALLOW_LIST["pq-encryption-suite"]).toEqual([SUITE_X_WING, "purser.pqenc/local-aes256gcm/v1"]);
    expect(generateRecipient().suite).toBe(SUITE_X_WING);
  });

  it("a sealer holding a family's key still seals under the full three-leg suite by default", async () => {
    const keys = await sealKeysFromSeeds({ ed25519: seedOf(32, 1), mlDsa65: seedOf(32, 2), slhDsa: seedOf(72, 3), zoo: { "faest-128s-r3": seedOf(48, 13) } });
    const seal = await sealRoot(SUBJECT, keys);
    expect(seal.suite).toBe(SUITE_FULL);
    expect(seal.legs.map((l) => l.alg)).toEqual(["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"]);
    const { "faest-128s-r3": _f, ...trust } = sealTrustOf(keys);
    expect(await verifySeal(seal, SUBJECT, trust as SealTrust)).toMatchObject({ ok: true, suite: SUITE_FULL });
    // A verifier that pins the family refuses that same default seal: pinning early fails closed.
    expect(await verifySeal(seal, SUBJECT, sealTrustOf(keys))).toMatchObject({ ok: false, reason: "downgrade" });
  }, SLOW);
});

describe("versions: a record under today's id still verifies when a later id is added", () => {
  it("the committed records of 4 December 2026 verify under their own ids (anchor seals, release legs, an archive)", async () => {
    for (const id of ZOO_SIG_IDS) expect(await verifySeal(sealOf(id), SUBJECT, trustFor(id), { allowedSuites: [ZOO_SEAL_SUITES[id]] })).toMatchObject({ ok: true });
    for (const id of ZOO_SIG_IDS) expect(verifyExtraLegs(RELEASE, [legFile(id)], { [id]: legPk(id) }, CONTEXT, { allowed: [id] })).toMatchObject({ ok: true });
    expect(openWithRecipient(Buffer.from(REC.mceliece_envelope, "base64"), recipient, ARCHIVE, { allowedSuites: MCE }).header.suite).toBe(SUITE_X_WING_MCELIECE);
  }, SLOW);

  it("with a later version's id beside it, the old leg still verifies, and cannot be relabelled to the new id", () => {
    const later = "mayo-1-r9-test"; // a stand-in for a future MAYO version, run by the same module
    const o = { allowed: ["mayo-1-r3", later], extraIds: { [later]: "mayo-1-r3" as const } };
    expect(extraLegRefusal(later, o)).toBeNull();
    expect(verifyExtraLegs(RELEASE, [legFile("mayo-1-r3")], { "mayo-1-r3": legPk("mayo-1-r3") }, CONTEXT, o)).toMatchObject({ ok: true, legs: ["mayo-1-r3"] });
    const relabelled = legFile("mayo-1-r3").replace("algorithm: mayo-1-r3", `algorithm: ${later}`);
    expect(verifyExtraLegs(RELEASE, [relabelled], { [later]: legPk("mayo-1-r3") }, CONTEXT, o)).toMatchObject({ ok: false });
    const newer = signExtraLeg(later, seedOf(48, 20), CONTEXT, RELEASE, o);
    expect(verifyExtraLegs(RELEASE, [newer, legFile("mayo-1-r3")], { [later]: legPk("mayo-1-r3"), "mayo-1-r3": legPk("mayo-1-r3") }, CONTEXT, o)).toMatchObject({ ok: true });
    // A suite id is never reused: every seal suite names its legs' versioned ids.
    for (const id of ZOO_SIG_IDS) expect(ZOO_SEAL_SUITES[id]).toContain(`+${id}/v1`);
  }, SLOW);
});

describe("McEliece's large keys", () => {
  it("a 1 MB public key is carried only in the recipient's key files, parsed within bounds; the envelope stays small", () => {
    expect(recipient.publicKey).toHaveLength(1216 + 1_044_992);
    const pub = publicKeyFile(recipient);
    expect(pub.length).toBeGreaterThan(1_390_000);
    expect(pub.length).toBeLessThan(1_500_000);
    expect(parsePublicKeyFile(pub, { allowedSuites: MCE }).kid).toBe(recipient.kid);
    // A key file larger than any key Purser knows is refused before it is decoded.
    const big = JSON.parse(pub) as { public_key: string };
    expect(code(() => parsePublicKeyFile(JSON.stringify({ ...JSON.parse(pub), public_key: big.public_key + "A".repeat(200_000) }), { allowedSuites: MCE }))).toBe("bad_key");
    const env = Buffer.from(REC.mceliece_envelope, "base64");
    expect(env.length).toBeLessThan(4_096); // the ciphertexts (1,120 + 208 bytes) and a header, never the key
    expect(parseEnvelope(new Uint8Array(env)).header.enc.map((e) => [e.kem, Buffer.from(e.value, "base64url").length])).toEqual([["x-wing", 1120], ["classic-mceliece-6688128f-iso", 208]]);
    // The module's memory after key generation, encapsulation and decapsulation (it never shrinks).
    expect(zooModule("classic-mceliece-6688128f-iso").memoryBytes()).toBeLessThan(64 * 1024 * 1024);
  }, SLOW);
});

describe("never on the payment approval path", () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
  const root = new URL("..", import.meta.url).pathname;
  it("no file of the approval, execution or engine code names a family or imports its code", () => {
    const pathFiles = ["src/policy", "src/passkey", "src/payouts", "src/approve", "src/notary", "cloud/src"].flatMap((d) => walk(join(root, d)));
    expect(pathFiles.length).toBeGreaterThan(100);
    const names = /pqzoo\/|pqenc\/mceliece|mayo-1-r3|uov-Is-pkc-skc-r3|sqisign-p324-3-r3|faest-128s-r3|classic-mceliece|SUITE_X_WING_MCELIECE|ZOO_SEAL_SUITES/;
    expect(pathFiles.filter((f) => names.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length))).toEqual([]);
  });

  it("the families are named only where the seal, the release legs, the archive suite and their inventory live", () => {
    const names = /mayo-1-r3|uov-Is-pkc-skc-r3|sqisign-p324-3-r3|faest-128s-r3|classic-mceliece-6688128f/;
    const where = walk(join(root, "src")).filter((f) => names.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).sort();
    // src/config/experimentalGate.ts: the registry of what needs an independent review before it is enabled (P23-019).
    expect(where).toEqual(["src/anchor/rootSeal.ts", "src/config/cryptoAgility.ts", "src/config/experimentalGate.ts", "src/crypto/artifactSignature.ts", "src/crypto/familyStatus.ts", "src/crypto/pqenc/mceliece.ts", "src/crypto/pqenc/suites.ts", "src/crypto/pqzoo/artifactLeg.ts", "src/crypto/pqzoo/families.ts", "src/sentinel/alarms.ts"]);
  });
});
