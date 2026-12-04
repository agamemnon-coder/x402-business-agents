// The anchor seal (4 Dec; src/anchor/rootSeal.ts, src/config/cryptoAgility.ts, docs/security/post-quantum.md "Beyond
// post-quantum"): Ed25519, ML-DSA-65 (FIPS 204, module lattice) and SLH-DSA-SHA2-192s (FIPS 205, hash-based) over the
// committed Merkle root of the signed payments, each with its own key, under the context purser.anchor-root/v1 and a
// versioned suite. A seal verifies only when every leg of its suite does; these tests are mostly the refusals: one byte
// of the root, a missing leg, another context, a swapped key, an unknown suite, a downgrade, a disabled suite. Throwaway
// keys from randomBytes, never a real one. SLH-DSA signing takes a few seconds in pure JavaScript, so each seal is
// made once and the refusals tamper with copies.
import { randomBytes, sign as edSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_192s } from "@noble/post-quantum/slh-dsa.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ANCHOR_SEAL_ALLOWED_SUITES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { merkleTree } from "../src/anchor/merkle.js";
import {
  LEGS, SEAL_CONTEXT, SEAL_ENV, SEAL_SCHEMA, SUITE_FN_DSA, SUITE_FULL, SUITE_FULL_87, SUITE_NO_LATTICE, SUITES, suiteUnavailable, sealKeyId, sealKeysFromEnv, sealKeysFromSeeds, sealMessage,
  sealRoot, sealTrustOf, subjectOfRecord, verifySeal, type SealKeys, type SealLeg, type SealRecord, type SealSubject, type SealTrust,
} from "../src/anchor/rootSeal.js";

// Two seals in beforeAll, each with an SLH-DSA-SHA2-192s signature in pure JavaScript: about 4 s each here, but 131 s
// for the hook on a CI shard on 4 Dec, beside the HQC and Falcon known-answer tests on the same runner. 300 s for that.
const SLOW = 300_000;
const root = new URL("..", import.meta.url).pathname;
const read = (p: string): unknown => JSON.parse(readFileSync(`${root}${p}`, "utf8"));
const seeds = () => ({ ed25519: randomBytes(32), mlDsa65: randomBytes(32), slhDsa: randomBytes(72) });
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const leg = (r: SealRecord, alg: string): SealLeg => r.legs.find((l) => l.alg === alg)!;
const flipHex = (h: string, i = 10) => `${h.slice(0, i)}${h[i] === "0" ? "1" : "0"}${h.slice(i + 1)}`;
const T0 = new Date("2026-12-04T09:00:00.000Z");

// The subject: the committed Merkle root of 19 November's signed payments, recomputed from its leaves.
const merkleRec = read("docs/runs/2026-11-19-alta-merkle.json") as { root: string; leaves: number; payments: { approval_sha256: string }[] };
const S: SealSubject = subjectOfRecord(merkleRec);

let keys: SealKeys, trust: SealTrust, full: SealRecord;
let edOnlyKeys: SealKeys, trustNoMl: SealTrust, noLattice: SealRecord;

beforeAll(async () => {
  keys = await sealKeysFromSeeds(seeds());
  trust = sealTrustOf(keys);
  full = await sealRoot(S, keys, { now: T0 });
  const s = seeds();
  edOnlyKeys = await sealKeysFromSeeds({ ed25519: s.ed25519, slhDsa: s.slhDsa });
  trustNoMl = sealTrustOf(edOnlyKeys);
  noLattice = await sealRoot(S, edOnlyKeys, { now: T0 });
}, SLOW);

describe("the anchor seal: what it seals, and that all legs verify", () => {
  it("seals the committed Merkle root, which recomputes from its leaves", async () => {
    expect(S).toEqual({ schema: "purser.merkle/v1", root: merkleRec.root, count: merkleRec.leaves });
    expect(merkleTree(merkleRec.payments.map((p) => p.approval_sha256)).root).toBe(S.root);
    const anchor = subjectOfRecord(read("docs/runs/2026-11-19-anchor.json"));
    expect(anchor.schema).toBe("purser.anchor/v1");
    expect(() => subjectOfRecord({ schema: "purser.anchor/v2", head: S.root, height: 1 })).toThrow(/not an anchor/);
  });

  it("with an ML-DSA-65 key: the full suite, three families, every leg verifying", async () => {
    expect(full).toMatchObject({ schema: SEAL_SCHEMA, suite: SUITE_FULL, context: SEAL_CONTEXT, subject: S, sealed_at: T0.toISOString() });
    expect(full.legs.map((l) => l.alg)).toEqual(["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"]);
    expect(await verifySeal(full, S, trust)).toEqual({ ok: true, suite: SUITE_FULL, legs: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"], families: ["elliptic-curve", "module-lattice", "hash-based"] });
  });

  it("without one: the suite with no lattice leg, and still a hash-based leg", async () => {
    expect(noLattice.suite).toBe(SUITE_NO_LATTICE);
    expect(await verifySeal(noLattice, S, trustNoMl)).toMatchObject({ ok: true, families: ["elliptic-curve", "hash-based"] });
  });

  it("SLH-DSA-SHA2-192s: FIPS 205 sizes (48-byte public key, 16,224-byte signature)", async () => {
    expect(LEGS["slh-dsa-sha2-192s"]).toEqual({ family: "hash-based", publicKey: 48, signature: 16224 });
    expect(Buffer.from(leg(full, "slh-dsa-sha2-192s").sig, "base64url").length).toBe(16224);
    expect(Buffer.from(trust["slh-dsa-sha2-192s"], "base64url").length).toBe(48);
    expect(LEGS["ml-dsa-65"]).toMatchObject({ publicKey: 1952, signature: 3309 });
    // The sizes the verifier checks are the library's own.
    expect([slh_dsa_sha2_192s.lengths.publicKey, slh_dsa_sha2_192s.lengths.signature, slh_dsa_sha2_192s.lengths.seed]).toEqual([48, 16224, 72]);
    expect([ml_dsa65.lengths.publicKey, ml_dsa65.lengths.signature]).toEqual([LEGS["ml-dsa-65"].publicKey, LEGS["ml-dsa-65"].signature]);
  });

  it("every leg verifies on its own with the library, under the seal's context (no leg is decoration)", async () => {
    const msg = sealMessage(full);
    const ctx = new TextEncoder().encode(SEAL_CONTEXT);
    expect(slh_dsa_sha2_192s.verify(Buffer.from(leg(full, "slh-dsa-sha2-192s").sig, "base64url"), msg, Buffer.from(trust["slh-dsa-sha2-192s"], "base64url"), { context: ctx })).toBe(true);
    expect(ml_dsa65.verify(Buffer.from(leg(full, "ml-dsa-65").sig, "base64url"), msg, Buffer.from(trust["ml-dsa-65"]!, "base64url"), { context: ctx })).toBe(true);
    expect(Buffer.from(msg.subarray(0, SEAL_CONTEXT.length + 1)).toString("utf8")).toBe(`${SEAL_CONTEXT}\0`);
  });
});

describe("the anchor seal refuses", () => {
  it("one byte changed in the root: against the recomputed root, and when the record's root is changed to match", async () => {
    expect(await verifySeal(full, { ...S, root: flipHex(S.root) }, trust)).toMatchObject({ ok: false, reason: "root_mismatch" });
    const forged = copy(full);
    forged.subject.root = flipHex(S.root);
    expect(await verifySeal(forged, forged.subject, trust)).toMatchObject({ ok: false, reason: "bad_signature" });
    const recount = copy(full);
    recount.subject.count += 1;
    expect(await verifySeal(recount, recount.subject, trust)).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("a missing SLH-DSA leg (and a missing Ed25519 leg)", async () => {
    const noSlh = copy(full);
    noSlh.legs = noSlh.legs.filter((l) => l.alg !== "slh-dsa-sha2-192s");
    expect(await verifySeal(noSlh, S, trust)).toMatchObject({ ok: false, reason: "missing_leg", detail: expect.stringContaining("slh-dsa-sha2-192s") });
    const noEd = copy(noLattice);
    noEd.legs = noEd.legs.filter((l) => l.alg !== "ed25519");
    expect(await verifySeal(noEd, S, trustNoMl)).toMatchObject({ ok: false, reason: "missing_leg" });
  });

  it("a failing leg, whichever it is: the other legs verifying never carry it", async () => {
    for (const alg of ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"] as const) {
      const bad = copy(full);
      const sig = Buffer.from(leg(bad, alg).sig, "base64url");
      sig[sig.length >> 1]! ^= 0x01;
      leg(bad, alg).sig = sig.toString("base64url");
      expect({ alg, r: await verifySeal(bad, S, trust) }).toMatchObject({ alg, r: { ok: false, reason: "bad_signature", detail: `the ${alg} leg does not verify` } });
    }
  });

  it("a wrong context: in the record, or a leg signed under another context", async () => {
    expect(await verifySeal({ ...copy(full), context: "purser.checkpoint/v1" }, S, trust)).toMatchObject({ ok: false, reason: "wrong_context" });
    const other = "purser.checkpoint/v1";
    // Ed25519 over the same body under another context prefix.
    const edCtx = copy(full);
    leg(edCtx, "ed25519").sig = edSign(null, sealMessage(full, other), keys.ed25519).toString("base64url");
    expect(await verifySeal(edCtx, S, trust)).toMatchObject({ ok: false, reason: "bad_signature", detail: "the ed25519 leg does not verify" });
  });

  it("an SLH-DSA leg signed over the right message under another FIPS 205 context", async () => {
    const slhCtx = copy(full);
    leg(slhCtx, "slh-dsa-sha2-192s").sig = Buffer.from(slh_dsa_sha2_192s.sign(sealMessage(full), keys.slhDsa.secretKey, { context: new TextEncoder().encode("purser.signed-manifest/v1") })).toString("base64url");
    expect(await verifySeal(slhCtx, S, trust)).toMatchObject({ ok: false, reason: "bad_signature", detail: "the slh-dsa-sha2-192s leg does not verify" });
  }, SLOW);

  it("a swapped key: another pinned key, or a leg re-signed by someone else's key", async () => {
    const stranger = await sealKeysFromSeeds(seeds());
    const strangerTrust = sealTrustOf(stranger);
    // The verifier pins another SLH-DSA key: the record's key id is not it.
    expect(await verifySeal(full, S, { ...trust, "slh-dsa-sha2-192s": strangerTrust["slh-dsa-sha2-192s"] })).toMatchObject({ ok: false, reason: "untrusted_key" });
    // A forger re-signs the SLH-DSA leg with their own key and names it: not the pinned key.
    const theirs = copy(full);
    leg(theirs, "slh-dsa-sha2-192s").key_id = sealKeyId("slh-dsa-sha2-192s", Buffer.from(strangerTrust["slh-dsa-sha2-192s"], "base64url"));
    expect(await verifySeal(theirs, S, trust)).toMatchObject({ ok: false, reason: "untrusted_key" });
    // ...or keeps our key id over their signature.
    const kept = copy(full);
    leg(kept, "slh-dsa-sha2-192s").sig = Buffer.from(slh_dsa_sha2_192s.sign(sealMessage(full), stranger.slhDsa.secretKey, { context: new TextEncoder().encode(SEAL_CONTEXT) })).toString("base64url");
    expect(await verifySeal(kept, S, trust)).toMatchObject({ ok: false, reason: "bad_signature", detail: "the slh-dsa-sha2-192s leg does not verify" });
    // Legs swapped between algorithms: the key ids no longer match the pinned keys.
    const swapped = copy(full);
    [swapped.legs[1]!.key_id, swapped.legs[2]!.key_id] = [swapped.legs[2]!.key_id, swapped.legs[1]!.key_id];
    expect(await verifySeal(swapped, S, trust)).toMatchObject({ ok: false, reason: "untrusted_key" });
    // No pinned key for a leg the suite needs.
    expect(await verifySeal(full, S, { ...trust, "ed25519": "" })).toMatchObject({ ok: false, reason: "no_trusted_key" });
  }, SLOW);

  it("an unknown suite, a newer version, or a suite with another algorithm", async () => {
    for (const suite of ["purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v2", "purser.anchor-seal/ed25519+falcon-512/v1", "ed25519", ""]) {
      expect({ suite, r: await verifySeal({ ...copy(full), suite }, S, trust) }).toMatchObject({ suite, r: { ok: false, reason: "unknown_suite" } });
    }
  });

  it("a downgrade: a suite that claims more legs than it carries, or a record relabelled to a smaller suite", async () => {
    const stripped = copy(full);
    stripped.legs = stripped.legs.filter((l) => l.alg !== "ml-dsa-65");
    expect(await verifySeal(stripped, S, trust)).toMatchObject({ ok: false, reason: "missing_leg", detail: expect.stringContaining("downgrade") });
    // Relabelled to the suite without the lattice leg: a verifier that pins an ML-DSA-65 key refuses the suite...
    const relabelled = { ...stripped, suite: SUITE_NO_LATTICE };
    expect(await verifySeal(relabelled, S, trust)).toMatchObject({ ok: false, reason: "downgrade" });
    // ...and one that does not still refuses it: the suite and the key ids are inside what every leg signed.
    const { "ml-dsa-65": _ml, ...edSlhOnly } = trust;
    expect(await verifySeal(relabelled, S, edSlhOnly)).toMatchObject({ ok: false, reason: "bad_signature" });
  });

  it("a malformed record or leg: parsed first, nothing it does not expect", async () => {
    const cases: [string, unknown][] = [
      ["null", null], ["a string", "sealed"], ["no legs", { ...copy(full), legs: undefined }],
      ["an extra field", { ...copy(full), approved: true }], ["another schema", { ...copy(full), schema: "purser.anchor-seal/v0" }],
      ["a bad timestamp", { ...copy(full), sealed_at: "yesterday" }], ["an uppercase key id", { ...copy(full), legs: full.legs.map((l) => ({ ...l, key_id: l.key_id.toUpperCase() })) }],
      ["a signature not base64url", { ...copy(full), legs: full.legs.map((l) => (l.alg === "slh-dsa-sha2-192s" ? { ...l, sig: `${l.sig.slice(0, 100)}+/=` } : l)) }],
    ];
    for (const [what, rec] of cases) expect({ what, r: await verifySeal(rec, S, trust) }).toMatchObject({ what, r: { ok: false, reason: "malformed" } });
    const truncated = copy(full);
    leg(truncated, "slh-dsa-sha2-192s").sig = leg(truncated, "slh-dsa-sha2-192s").sig.slice(0, 1000);
    expect(await verifySeal(truncated, S, trust)).toMatchObject({ ok: false, reason: "malformed", detail: expect.stringContaining("16224") });
    const dup = copy(full);
    dup.legs.push(copy(dup.legs[0]!));
    expect(await verifySeal(dup, S, trust)).toMatchObject({ ok: false, reason: "duplicate_leg" });
    const extra = copy(full);
    extra.legs.push({ alg: "rsa-pss" as SealLeg["alg"], key_id: "0".repeat(32), sig: "AA" });
    expect(await verifySeal(extra, S, trust)).toMatchObject({ ok: false, reason: "unexpected_leg" });
  });
});

// ML-DSA-87 (4 Dec; docs/security/post-quantum.md, "ML-DSA-87: where it is the default"): the first suite of the switch,
// used whenever the sealer has an ML-DSA-87 key. Seals made before, at ML-DSA-65, still verify; the refusals hold.
// Every test here verifies or derives several SLH-DSA legs; a CI shard beside the known-answer tests ran one past 5 s (4 Dec).
describe("the anchor seal at ML-DSA-87: the default suite, older seals still verifying", () => {
  let k: SealKeys, t: SealTrust, s87: SealRecord, s65: SealRecord;
  beforeAll(async () => {
    k = await sealKeysFromSeeds({ ...seeds(), mlDsa87: randomBytes(32) });
    t = sealTrustOf(k);
    s87 = await sealRoot(S, k, { now: T0 });
    s65 = await sealRoot(S, k, { now: T0, suite: SUITE_FULL });
  }, SLOW);

  it("is first on the switch, and what a sealer with an ML-DSA-87 key seals by default (FIPS 204 sizes: 2,592 and 4,627 bytes)", { timeout: SLOW }, async () => {
    expect(ANCHOR_SEAL_ALLOWED_SUITES[0]).toBe(SUITE_FULL_87);
    expect(s87.suite).toBe(SUITE_FULL_87);
    expect(s87.legs.map((l) => l.alg)).toEqual(["ed25519", "ml-dsa-87", "slh-dsa-sha2-192s"]);
    expect(Buffer.from(leg(s87, "ml-dsa-87").sig, "base64url")).toHaveLength(4627);
    expect(Buffer.from(t["ml-dsa-87"]!, "base64url")).toHaveLength(2592);
    expect(await verifySeal(s87, S, t)).toEqual({ ok: true, suite: SUITE_FULL_87, legs: ["ed25519", "ml-dsa-87", "slh-dsa-sha2-192s"], families: ["elliptic-curve", "module-lattice", "hash-based"] });
    // A sealer with only an ML-DSA-65 key still seals the ML-DSA-65 suite (the migration path: set the 87 seed).
    expect(full.suite).toBe(SUITE_FULL);
  });

  it("old signatures still verify: an ML-DSA-65 seal, against a verifier that pins both levels", { timeout: SLOW }, async () => {
    expect(await verifySeal(s65, S, t)).toMatchObject({ ok: true, suite: SUITE_FULL });
    expect(await verifySeal(full, S, trust)).toMatchObject({ ok: true, suite: SUITE_FULL });
  });

  it("refuses: the ML-DSA-87 leg failing, stripped, relabelled to a smaller suite, swapped for a 65 signature, or under another key", { timeout: SLOW }, async () => {
    const bad = copy(s87);
    const l87 = leg(bad, "ml-dsa-87");
    const b = Buffer.from(l87.sig, "base64url"); b[50] = b[50]! ^ 1; l87.sig = b.toString("base64url");
    expect(await verifySeal(bad, S, t)).toMatchObject({ ok: false, reason: "bad_signature", detail: expect.stringContaining("ml-dsa-87") });
    const stripped = copy(s87);
    stripped.legs = stripped.legs.filter((l) => l.alg !== "ml-dsa-87");
    expect(await verifySeal(stripped, S, t)).toMatchObject({ ok: false, reason: "missing_leg" });
    expect(await verifySeal({ ...stripped, suite: SUITE_NO_LATTICE }, S, t)).toMatchObject({ ok: false, reason: "downgrade" });
    // The 87 leg replaced by the 65 seal's leg, renamed: a signature of the wrong size, and the suite inside what was signed.
    const swapped = copy(s87);
    swapped.legs = swapped.legs.map((l) => (l.alg === "ml-dsa-87" ? { ...leg(s65, "ml-dsa-65"), alg: "ml-dsa-87" as const } : l));
    expect(await verifySeal(swapped, S, t)).toMatchObject({ ok: false });
    // Relabelled from 87 to the 65 suite: the legs no longer match the suite.
    expect(await verifySeal({ ...copy(s87), suite: SUITE_FULL }, S, t)).toMatchObject({ ok: false, reason: "unexpected_leg" });
    // Another pinned ML-DSA-87 key.
    const other = sealTrustOf(await sealKeysFromSeeds({ ...seeds(), mlDsa87: randomBytes(32) }));
    expect(await verifySeal(s87, S, { ...t, "ml-dsa-87": other["ml-dsa-87"]! })).toMatchObject({ ok: false, reason: "untrusted_key" });
    // Taken off the switch: refused, fail closed.
    expect(await verifySeal(s87, S, t, { allowedSuites: [SUITE_FULL, SUITE_NO_LATTICE] })).toMatchObject({ ok: false, reason: "suite_disabled" });
  });

  it("refuses an ML-DSA-87 seed shared with another leg, and one of the wrong length", { timeout: SLOW }, async () => {
    const s = seeds();
    await expect(sealKeysFromSeeds({ ...s, mlDsa87: s.mlDsa65 })).rejects.toThrow(/its own secret/);
    await expect(sealKeysFromSeeds({ ...s, mlDsa87: randomBytes(31) })).rejects.toThrow(/ML-DSA-87 seal seed is 32 bytes/);
  });
});

describe("the crypto-agility switch (src/config/cryptoAgility.ts)", () => {
  afterEach(() => { vi.doUnmock("../src/config/cryptoAgility.js"); vi.resetModules(); });

  it("lists only suites the code knows, each with a hash-based leg", () => {
    expect(ANCHOR_SEAL_ALLOWED_SUITES.length).toBeGreaterThan(0);
    for (const s of ANCHOR_SEAL_ALLOWED_SUITES) {
      expect(Object.keys(SUITES)).toContain(s);
      expect(SUITES[s as keyof typeof SUITES]).toContain("slh-dsa-sha2-192s");
    }
  });

  it("a seal under a suite taken off the list fails closed, with the reason, and none is made under it", async () => {
    expect(await verifySeal(full, S, trust, { allowedSuites: [SUITE_NO_LATTICE] })).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringContaining("src/config/cryptoAgility.ts") });
    expect(await verifySeal(noLattice, S, trustNoMl, { allowedSuites: [] })).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringContaining("lists none") });
    await expect(sealRoot(S, keys, { suite: SUITE_FULL, allowedSuites: [SUITE_NO_LATTICE] })).rejects.toThrow(/disabled/);
    await expect(sealRoot(S, edOnlyKeys, { allowedSuites: [SUITE_FULL] })).rejects.toThrow(/no allowed seal suite/);
    await expect(sealRoot(S, edOnlyKeys, { suite: SUITE_FULL })).rejects.toThrow(/needs an ML-DSA-65 key/);
  });

  it("is the one value the verifier reads by default: one change to it disables a suite everywhere", async () => {
    // The one switch (4 Dec): the anchor-seal-suite kind of src/config/cryptoAgility.ts, narrowed as a deploy would.
    setCryptoOverride({ disable: `anchor-seal-suite:${SUITE_NO_LATTICE}` });
    try {
      expect(await verifySeal(noLattice, S, trustNoMl)).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringContaining(`anchor-seal-suite:${SUITE_NO_LATTICE}`) });
      expect(await verifySeal(full, S, trust)).toMatchObject({ ok: true });
      await expect(sealRoot(S, edOnlyKeys)).rejects.toThrow(/no allowed seal suite/);
    } finally { setCryptoOverride(null); }
  }, SLOW);

  it("FN-DSA (4 Dec): its four-leg suite is known, left off the list, and refused as unavailable even when listed; nothing is sealed under it", async () => {
    expect(Object.keys(SUITES)).toContain(SUITE_FN_DSA);
    expect(ANCHOR_SEAL_ALLOWED_SUITES).not.toContain(SUITE_FN_DSA);
    expect(SUITES[SUITE_FN_DSA]).toEqual([...SUITES[SUITE_FULL], "fn-dsa-512"]); // added beside the three legs, never instead
    expect(suiteUnavailable(SUITE_FN_DSA)).toMatch(/fn-dsa-512: .*FIPS 206 is not published/);
    expect(suiteUnavailable(SUITE_FULL)).toBeNull();
    // A record relabelled to the FN-DSA suite, with a made-up fourth leg: refused by the switch as committed...
    const relabelled = { ...copy(full), suite: SUITE_FN_DSA, legs: [...copy(full).legs, { alg: "fn-dsa-512", key_id: "0".repeat(32), sig: "AAAA" }] };
    const fnTrust = { ...trust, "fn-dsa-512": Buffer.alloc(LEGS["fn-dsa-512"].publicKey, 1).toString("base64url") };
    expect(await verifySeal(relabelled, S, fnTrust)).toMatchObject({ ok: false, reason: "suite_disabled", detail: expect.stringContaining(`anchor-seal-suite:${SUITE_FN_DSA}`) });
    // ...and, were it listed, as unavailable: no implementation checks the leg, so it never passes.
    expect(await verifySeal(relabelled, S, fnTrust, { allowedSuites: [SUITE_FN_DSA] })).toMatchObject({ ok: false, reason: "suite_unavailable", detail: expect.stringMatching(/fn-dsa-512/) });
    await expect(sealRoot(S, keys, { suite: SUITE_FN_DSA, allowedSuites: [SUITE_FN_DSA, SUITE_FULL] })).rejects.toThrow(/not available here: fn-dsa-512/);
    // Listed first, the default still seals under the first suite it can run: the full one, three legs.
    expect((await sealRoot(S, keys, { now: T0, allowedSuites: [SUITE_FN_DSA, SUITE_FULL] })).suite).toBe(SUITE_FULL);
    // A verifier that pins an FN-DSA key refuses every seal without that leg (a downgrade), so pinning one early fails closed.
    expect(await verifySeal(full, S, fnTrust)).toMatchObject({ ok: false, reason: "downgrade" });
  }, SLOW);

  it("without the post-quantum library, a seal is refused, never passed on its Ed25519 leg alone", async () => {
    vi.resetModules();
    vi.doMock("@noble/post-quantum/slh-dsa.js", () => { throw new Error("not installed"); });
    const fresh = await import("../src/anchor/rootSeal.js");
    expect(await fresh.verifySeal(full, S, trust)).toMatchObject({ ok: false, reason: "bad_signature", detail: expect.stringContaining("NOT checked") });
    vi.doUnmock("@noble/post-quantum/slh-dsa.js");
  }, SLOW);
});

describe("docs/security/post-quantum.md, Beyond post-quantum: what it says is the code's", () => {
  it("names the suites, the context, the environment variables, the refusals, the sizes and files that exist", () => {
    const page = readFileSync(`${root}docs/security/post-quantum.md`, "utf8");
    const section = page.slice(page.indexOf("## Beyond post-quantum"));
    expect(section.length).toBeGreaterThan(1000);
    for (const s of Object.keys(SUITES)) expect(section).toContain(`\`${s}\``);
    for (const v of [SEAL_CONTEXT, ...Object.values(SEAL_ENV), "ANCHOR_SEAL_ALLOWED_SUITES", "suite_disabled", "missing_leg", "downgrade", "untrusted_key", "unknown_suite", "wrong_context", "root_mismatch"]) expect(section).toContain(`\`${v}\``);
    expect(section).toContain(`${LEGS["slh-dsa-sha2-192s"].signature.toLocaleString("en-US")} bytes`);
    expect(section).toContain(`${LEGS["slh-dsa-sha2-192s"].publicKey}-byte public key`);
    const exists = (f: string) => { try { readFileSync(`${root}${f}`); return true; } catch { return false; } };
    const files = [...section.matchAll(/`((?:src|test)\/[\w/.-]+\.ts)`/g)].map((m) => m[1]!);
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) expect({ f, exists: exists(f) }).toEqual({ f, exists: true });
  });
});

describe("the seal's keys: from the environment, each its own secret", () => {
  // Two SLH-DSA-SHA2-192s key generations (from the environment, from the seeds), each about 2 s in pure JavaScript (the
  // "s" set trades key generation and signing time for size): over the 5 s default on a busy CI shard (4 Dec).
  it("come from the environment's seeds; a missing or malformed one is named, its value never", { timeout: 30_000 }, async () => {
    const s = seeds();
    const env = { [SEAL_ENV.ed25519]: s.ed25519.toString("base64url"), [SEAL_ENV.slhDsa]: s.slhDsa.toString("base64url") };
    expect(sealTrustOf(await sealKeysFromEnv(env))).toEqual(sealTrustOf(await sealKeysFromSeeds({ ed25519: s.ed25519, slhDsa: s.slhDsa })));
    await expect(sealKeysFromEnv({ [SEAL_ENV.ed25519]: env[SEAL_ENV.ed25519] })).rejects.toThrow(`${SEAL_ENV.slhDsa} is not set`);
    const secretish = "not+base64url/at=all";
    let msg = "";
    try { await sealKeysFromEnv({ ...env, [SEAL_ENV.mlDsa65]: secretish }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toBe(`${SEAL_ENV.mlDsa65} is not base64url`);
    expect(msg).not.toContain(secretish);
  });

  it("refuses one seed reused across legs, and a seed of the wrong length", async () => {
    const s = seeds();
    await expect(sealKeysFromSeeds({ ...s, mlDsa65: s.ed25519 })).rejects.toThrow(/own secret/);
    await expect(sealKeysFromSeeds({ ...s, slhDsa: Buffer.concat([s.ed25519, randomBytes(40)]) })).rejects.toThrow(/own secret/);
    await expect(sealKeysFromSeeds({ ...s, slhDsa: Buffer.concat([randomBytes(40), s.mlDsa65]) })).rejects.toThrow(/own secret/);
    await expect(sealKeysFromSeeds({ ...s, ed25519: randomBytes(31) })).rejects.toThrow(/32 bytes/);
    await expect(sealKeysFromSeeds({ ...s, slhDsa: randomBytes(48) })).rejects.toThrow(/72 bytes/);
  });

  it("puts no secret in the record: only key ids and signatures", async () => {
    const text = JSON.stringify(full);
    for (const secret of [Buffer.from(keys.slhDsa.secretKey), Buffer.from(keys.mlDsa65!.secretKey)]) {
      expect(text).not.toContain(secret.toString("base64url").slice(0, 40));
      expect(text).not.toContain(secret.toString("hex").slice(0, 40));
    }
    expect(Object.keys(full).sort()).toEqual(["context", "legs", "schema", "sealed_at", "subject", "suite"]);
  });
});
