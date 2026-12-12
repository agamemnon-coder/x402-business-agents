// Who may cosign Purser's head log, as a chain of signed versions (src/witness/membership.ts, P14-009): version 1 pinned
// by PURSER_WITNESS_GENESIS, each later version signed by the keys the one before pinned, a witness leaving only by a
// revocation, revocations only added, a revoked key never back, and a revoked witness's cosignature counted only before
// its revocation (src/witness/verify.ts). Breaks if an edited file, an unsigned or wrongly signed version, a dropped or
// rewritten revocation, a revoked key re-added, or a cosignature after a revocation is accepted; or if a clean change
// is refused. No network: the witnesses are in-process (test/fakes/witnessParties.ts).
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CHECKPOINT_SCHEMA, checkpointId, keyIdOf, rawPublicKey, signCheckpoint, type Checkpoint } from "../src/audit/checkpoint.js";
import { GENESIS } from "../src/audit/log.js";
import { logVkey } from "../src/witness/keys.js";
import { ed25519Raw, loadWitnesses, signWitnessList, verifyWitnessChain, witnessListHash, type SignedWitnessList, type WitnessListDoc } from "../src/witness/membership.js";
import { newCompanySalt } from "../src/witness/heads.js";
import { publishHeads, readWitnessList, type BatchRecord, type CompanyInput } from "../src/witness/publish.js";
import { formatVkey, parseVkey, verifyCosignedCheckpoint } from "../src/witness/tlog.js";
import { verifyBatch, verifyWitnessedChain, type WitnessTrust } from "../src/witness/verify.js";
import { fakeRekor, inProcessWitness } from "./fakes/witnessParties.js";
import { FakeTsa } from "./fakes/tsa.js";

const ORIGIN = "purser.test/checkpoint-heads";
const logKey = generateKeyPairSync("ed25519").privateKey;
const lv = logVkey(ORIGIN, logKey);
const wA = inProcessWitness("vps.example.fr/purser", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 7) }, [formatVkey(lv)]);
const wB = inProcessWitness("linux.example.net/purser", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 8) }, [formatVkey(lv)]);
const wC = inProcessWitness("third.example.org/purser", { alg: "ml-dsa-44", seed: Buffer.alloc(32, 9) }, [formatVkey(lv)]);
const owner = generateKeyPairSync("ed25519").privateKey;
const second = generateKeyPairSync("ed25519").privateKey;
const stranger = generateKeyPairSync("ed25519").privateKey;

const entry = (label: string, w: { vkey: string }) => ({ label, url: `https://${label}.example/witness`, vkey: w.vkey });
function v1(): WitnessListDoc {
  return { kind: "purser/witness-list/v1", version: 1, prev: null, at: "2026-12-01T09:00:00Z", witnesses: [entry("vps", wA), entry("linux", wB)], revoked: [], quorum: 1,
    signers: [{ name: "owner", ed25519: ed25519Raw(owner) }, { name: "second", ed25519: ed25519Raw(second) }], threshold: 2 };
}
const both = [{ name: "owner", key: owner }, { name: "second", key: second }];
const next = (prev: WitnessListDoc, change: Partial<WitnessListDoc>): WitnessListDoc => ({ ...prev, ...change, version: prev.version + 1, prev: witnessListHash(prev) });
/** Version 2: vps revoked as compromised from 3 Dec noon, third added. */
function v2(prev = v1()): WitnessListDoc {
  return next(prev, { at: "2026-12-04T09:00:00Z", witnesses: [entry("linux", wB), entry("third", wC)], revoked: [{ label: "vps", vkey: wA.vkey, from: "2026-12-03T12:00:00Z", reason: "compromised" }] });
}
const chainOf = (...links: SignedWitnessList[]) => ({ chain: links });

describe("the signed witness list", () => {
  it("verifies from the genesis pin and gives the membership of the last version", () => {
    const a = v1();
    const m1 = verifyWitnessChain(chainOf(signWitnessList(a, both)), witnessListHash(a));
    expect(m1).toMatchObject({ ok: true, version: 1, quorum: 1, problems: [] });
    expect(m1.witnesses.map((w) => w.label)).toEqual(["vps", "linux"]);
    const b = v2(a);
    const m2 = verifyWitnessChain(chainOf(signWitnessList(a, both), signWitnessList(b, both)), witnessListHash(a));
    expect(m2.ok).toBe(true);
    expect(m2.witnesses.map((w) => w.label)).toEqual(["linux", "third"]);
    expect(m2.revoked).toMatchObject([{ label: "vps", from: "2026-12-03T12:00:00Z", reason: "compromised" }]);
  });

  it("REFUSES a version 1 that is not the pinned one, or signed by fewer than its threshold", () => {
    const a = v1();
    const edited = { ...a, witnesses: [entry("vps", wA), entry("mine", wC)] };
    expect(verifyWitnessChain(chainOf(signWitnessList(edited, both)), witnessListHash(a)).problems.join()).toMatch(/does not hash to the genesis pin/);
    expect(verifyWitnessChain(chainOf(signWitnessList(a, [both[0]!])), witnessListHash(a)).problems.join()).toMatch(/not signed by 2 of its own signers/);
    // One key signing twice under both names is still one signature.
    expect(verifyWitnessChain(chainOf(signWitnessList(a, [{ name: "owner", key: owner }, { name: "second", key: owner }])), witnessListHash(a)).ok).toBe(false);
    expect(verifyWitnessChain(chainOf(signWitnessList(a, both)), "0".repeat(64)).ok).toBe(false);
  });

  it("REFUSES a change not signed by the keys the version before pinned, even when it pins new signers of its own", () => {
    const a = v1();
    const b = { ...v2(a), signers: [{ name: "owner", ed25519: ed25519Raw(stranger) }], threshold: 1 };
    const r = verifyWitnessChain(chainOf(signWitnessList(a, both), signWitnessList(b, [{ name: "owner", key: stranger }])), witnessListHash(a));
    expect(r.problems.join()).toMatch(/not signed by 2 of the signers version 1 pinned/);
  });

  it("REFUSES a witness dropped without a revocation, a revocation dropped or rewritten, and a revoked key put back", () => {
    const a = v1();
    const s = (d: WitnessListDoc) => signWitnessList(d, both);
    const dropped = next(a, { at: "2026-12-04T09:00:00Z", witnesses: [entry("linux", wB)] });
    expect(verifyWitnessChain(chainOf(s(a), s(dropped)), witnessListHash(a)).problems.join()).toMatch(/drops witness vps without revoking it/);
    const b = v2(a);
    const forgets = next(b, { at: "2026-12-05T09:00:00Z", revoked: [] });
    expect(verifyWitnessChain(chainOf(s(a), s(b), s(forgets)), witnessListHash(a)).problems.join()).toMatch(/changes or drops a revocation/);
    const softened = next(b, { at: "2026-12-05T09:00:00Z", revoked: [{ ...b.revoked[0]!, from: "2026-12-04T00:00:00Z" }] });
    expect(verifyWitnessChain(chainOf(s(a), s(b), s(softened)), witnessListHash(a)).problems.join()).toMatch(/changes or drops a revocation/);
    const back = next(b, { at: "2026-12-05T09:00:00Z", witnesses: [...b.witnesses, entry("vps-again", wA)] });
    expect(verifyWitnessChain(chainOf(s(a), s(b), s(back)), witnessListHash(a)).problems.join()).toMatch(/its key was revoked and never comes back/);
    // A retirement does not reach back before the version it follows; a compromise may.
    const retiredBack = next(a, { at: "2026-12-04T09:00:00Z", witnesses: [entry("linux", wB)], revoked: [{ label: "vps", vkey: wA.vkey, from: "2026-11-01T00:00:00Z", reason: "retired" }] });
    expect(verifyWitnessChain(chainOf(s(a), s(retiredBack)), witnessListHash(a)).problems.join()).toMatch(/only a compromise reaches back/);
  });

  it("REFUSES a document with a field it does not know, and a quorum above the witnesses listed", () => {
    const a = v1();
    const extra = { chain: [{ ...signWitnessList(a, both), doc: { ...a, note: "trust me" } }] };
    expect(verifyWitnessChain(extra, witnessListHash(a)).problems.join()).toMatch(/not a witness list chain/);
    const big = { ...a, quorum: 3 };
    expect(verifyWitnessChain(chainOf(signWitnessList(big, both)), witnessListHash(big)).problems.join()).toMatch(/a quorum of 3 with 2 witness/);
  });

  it("reads a plain list only while no genesis is pinned, and a chain only with one", () => {
    const plain = JSON.stringify([entry("vps", wA)]);
    expect(loadWitnesses(plain, undefined, readWitnessList)).toMatchObject({ unsigned: true, quorum: 1, version: null });
    expect(() => loadWitnesses(plain, "a".repeat(64), readWitnessList)).toThrow(/must be a signed chain/);
    const a = v1();
    const chain = JSON.stringify(chainOf(signWitnessList(a, both)));
    expect(() => loadWitnesses(chain, undefined, readWitnessList)).toThrow(/needs its genesis pin/);
    expect(loadWitnesses(chain, witnessListHash(a), readWitnessList)).toMatchObject({ unsigned: false, version: 1 });
    expect(() => loadWitnesses(chain, "b".repeat(64), readWitnessList)).toThrow(/does not verify/);
  });
});

/** A company's chain of checkpoints, Ed25519-signed (as test/witness.test.ts makes them). */
function checkpoints(key: KeyObject, count: number): string {
  const out: Checkpoint[] = [];
  const pub = rawPublicKey(key);
  for (let n = 1; n <= count; n++) out.push(signCheckpoint({ v: CHECKPOINT_SCHEMA, n, entries: n * 10, head: `${n.toString(16).padStart(2, "0")}`.repeat(32), ts: `2026-12-0${n}T09:00:00.000Z`, key_id: keyIdOf(pub), public_key: pub, prev: n === 1 ? GENESIS : checkpointId(out[n - 2]!) }, key));
  return out.map((c) => `${JSON.stringify(c)}\n`).join("");
}

describe("a revoked witness's cosignatures", () => {
  const purser = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const purserPem = purser.publicKey.export({ type: "spki", format: "pem" }).toString();
  const VPS = "vps.example.fr/purser";
  /** vps's key (seed 7) as whoever holds it signs: its own clock says `at`. After a leak, that is the attacker. */
  const vpsKeyAt = (at: string, seed = 7) => inProcessWitness(VPS, { alg: "ml-dsa-44", seed: Buffer.alloc(32, seed) }, [formatVkey(lv)], () => new Date(at));

  /**
   * One batch, its head log cosigned by the given signers; with `rekor`, the batch is in a (fake) Rekor whose
   * integratedTime is 2026-12-04T12:00:00Z: an independent time. Returns the verifier over that batch.
   */
  async function publishedWith(signers: ReturnType<typeof inProcessWitness>[], rekor: boolean, stamp?: { tsa: FakeTsa; pinned: boolean }) {
    const k = generateKeyPairSync("ed25519").privateKey;
    const company: CompanyInput = { ref: "acme", salt: newCompanySalt(), checkpoints: checkpoints(k, 2), trusted: [rawPublicKey(k)] };
    const log = fakeRekor();
    const r = await publishHeads([company], {
      now: new Date("2026-12-04T12:00:00Z"),
      ...(rekor ? { rekor: { client: log.client, trust: log.trust, key: purser.privateKey, publicKeyPem: purserPem } } : {}),
      ...(stamp ? { tsa: { url: "https://tsa.fake.test", stamp: (d: Buffer) => stamp.tsa.stamp(d, "sha256") } } : {}),
      headLog: { state: { origin: ORIGIN, leaves: [], cosigned: {} }, key: logKey, witnesses: signers.map((s, i) => ({ client: { ...s.client, name: `signer-${i}` }, vkey: parseVkey(s.vkey) })) },
    });
    const batch = r.batch!;
    const batches = new Map<string, BatchRecord>([[batch.digest, batch]]);
    const trustOf = (revoked: { vkey: string; from: string; reason?: string }[], witnesses = [wB.vkey]): WitnessTrust => ({
      ...(rekor ? { rekor: { purserKeyPem: purserPem, log: log.trust } } : {}),
      // The CLI's default with no PURSER_TSA_CERTS is tsa: {} (src/cli/witness.ts): a token counts as a witness, unpinned.
      ...(stamp ? { tsa: stamp.pinned ? { trustedCerts: [stamp.tsa.certSha256] } : {} } : {}),
      headLog: { log: lv, witnesses: witnesses.map(parseVkey), quorum: 1, revoked: revoked.map((x) => ({ vkey: parseVkey(x.vkey), from: x.from, reason: x.reason ?? "compromised" })) },
    });
    const verify = (revoked: { vkey: string; from: string; reason?: string }[], witnesses?: string[]) => verifyWitnessedChain({ checkpoints: company.checkpoints, trusted: company.trusted, salt: company.salt, receipts: r.receipts, batches: (d) => batches.get(d) ?? null, now: new Date("2026-12-10T00:00:00Z"), trust: trustOf(revoked, witnesses) });
    const cosignedBy = (revoked: { vkey: string; from: string; reason?: string }[], witnesses?: string[]) => verifyBatch(batch, trustOf(revoked, witnesses), new Date("2026-12-10T00:00:00Z")).witnessed.filter((w) => w.kind === "cosignature").map((w) => w.by);
    return { verify, cosignedBy, note: batch.headlog!.checkpoint };
  }
  const noQuorum = (r: { problems: { detail: string }[] }) => r.problems.some((p) => /0 of the 1 pinned witness\(es\) cosigned it; 1 needed/.test(p.detail));

  it("count when Rekor dates the batch before the revocation and the cosignature lies between them", async () => {
    // Rekor has the batch at 4 Dec 12:00; vps cosigned at 12:00:30 (its clock); it is revoked from 5 Dec.
    const p = await publishedWith([vpsKeyAt("2026-12-04T12:00:30Z")], true);
    expect(p.cosignedBy([{ vkey: wA.vkey, from: "2026-12-05T00:00:00Z" }])).toEqual([VPS]);
    const r = p.verify([{ vkey: wA.vkey, from: "2026-12-05T00:00:00Z" }]);
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("witnessed");
    // Revoked from 4 Dec 09:00 (a compromise reaching back before Rekor's time): the same cosignature is not counted.
    expect(p.cosignedBy([{ vkey: wA.vkey, from: "2026-12-04T09:00:00Z" }])).toEqual([]);
    // And with no revocation and the key not pinned at all, it does not count either (as before).
    expect(p.cosignedBy([])).toEqual([]);
  });

  it("REFUSES a backdated cosignature by a compromised key when nothing independent dates the batch", async () => {
    // vps's key leaked; it is revoked as compromised from 3 Dec noon. The attacker cosigns the batch and writes
    // 2 Dec into the cosignature: before the revocation by its own clock, which is all there is to read.
    const forged = await publishedWith([vpsKeyAt("2026-12-02T00:00:00Z")], false);
    const revoked = [{ vkey: wA.vkey, from: "2026-12-03T12:00:00Z" }];
    expect(forged.cosignedBy(revoked)).toEqual([]);
    const r = forged.verify(revoked);
    expect(r.verdict).not.toBe("witnessed");
    expect(noQuorum(r)).toBe(true);
    // The same holds for a key retired or unreachable: its own clock is never believed alone.
    expect(forged.cosignedBy([{ vkey: wA.vkey, from: "2026-12-03T12:00:00Z", reason: "retired" }])).toEqual([]);
  });

  it("REFUSES a backdated cosignature when Rekor dates the batch after the revocation", async () => {
    // Rekor has the batch at 4 Dec 12:00, after the revocation (3 Dec noon); the cosignature says 3 Dec 00:00.
    const forged = await publishedWith([vpsKeyAt("2026-12-03T00:00:00Z")], true);
    const revoked = [{ vkey: wA.vkey, from: "2026-12-03T12:00:00Z" }];
    expect(forged.cosignedBy(revoked)).toEqual([]);
    const r = forged.verify(revoked);
    expect(r.verdict).not.toBe("witnessed");
    expect(noQuorum(r)).toBe(true);
  });

  it("REFUSES to take an unpinned TSA token's time as independent: anyone can make one dated before the revocation", async () => {
    // vps's key leaked, revoked from 3 Dec noon. The attacker cosigns with 2 Dec in it, and stamps the batch with a TSA
    // of their own making that says 1 Dec. With no PURSER_TSA_CERTS pinned, the token verifies with its own certificate.
    const selfMade = new FakeTsa({ now: () => new Date("2026-12-01T00:00:00Z") });
    const revoked = [{ vkey: wA.vkey, from: "2026-12-03T12:00:00Z" }];
    const alone = await publishedWith([vpsKeyAt("2026-12-02T00:00:00Z")], false, { tsa: selfMade, pinned: false });
    expect(alone.cosignedBy(revoked)).toEqual([]);
    const r = alone.verify(revoked);
    expect(r.verdict).not.toBe("witnessed");
    expect(noQuorum(r)).toBe(true);
    // Beside a pinned Rekor time after the revocation (4 Dec), the earlier unpinned token is not the one taken either.
    const beside = await publishedWith([vpsKeyAt("2026-12-02T00:00:00Z")], true, { tsa: new FakeTsa({ now: () => new Date("2026-12-01T00:00:00Z") }), pinned: false });
    expect(beside.cosignedBy(revoked)).toEqual([]);
    expect(beside.verify(revoked).verdict).not.toBe("witnessed");
    // The same token from a TSA whose certificate is pinned is independent: the cosignature between it and the revocation counts.
    const pinned = await publishedWith([vpsKeyAt("2026-12-01T00:01:00Z")], false, { tsa: new FakeTsa({ now: () => new Date("2026-12-01T00:00:00Z") }), pinned: true });
    expect(pinned.cosignedBy(revoked)).toEqual([VPS]);
  });

  it("REFUSES a revoked key's cosignature dated before the batch's own independent time", async () => {
    // Revoked from 6 Dec, Rekor has the batch at 4 Dec 12:00: a cosignature dated 1 Dec claims to predate the batch.
    const forged = await publishedWith([vpsKeyAt("2026-12-01T00:00:00Z")], true);
    const revoked = [{ vkey: wA.vkey, from: "2026-12-06T00:00:00Z" }];
    expect(forged.cosignedBy(revoked)).toEqual([]);
    expect(noQuorum(forged.verify(revoked))).toBe(true);
    // Within the clock skew allowed, the same key's cosignature counts.
    const ok = await publishedWith([vpsKeyAt("2026-12-04T11:58:00Z")], true);
    expect(ok.cosignedBy(revoked)).toEqual([VPS]);
  });

  it("matches a revocation by key ID: a witness re-keyed under the same name keeps its new cosignatures", async () => {
    // vps's old key (seed 7) is revoked as compromised from 3 Dec; vps carries on under the same name with a new key.
    const rekeyed = vpsKeyAt("2026-12-04T12:00:30Z", 17);
    const p = await publishedWith([rekeyed], false);
    const revoked = [{ vkey: wA.vkey, from: "2026-12-03T00:00:00Z" }];
    expect(p.cosignedBy(revoked, [rekeyed.vkey])).toEqual([VPS]);
    const r = p.verify(revoked, [rekeyed.vkey]);
    expect(r.problems).toEqual([]);
    expect(r.verdict).toBe("witnessed");
    // Both keys on one batch (a fresh witness each, as a witness keeps its own state): the old key's cosignature is
    // still refused, the new key's counts, once.
    const both = await publishedWith([vpsKeyAt("2026-12-04T12:00:30Z"), vpsKeyAt("2026-12-04T12:00:30Z", 17)], false);
    expect(both.cosignedBy(revoked, [rekeyed.vkey])).toEqual([VPS]);
    const c = verifyCosignedCheckpoint((await publishedWith([vpsKeyAt("2026-12-04T12:00:30Z"), vpsKeyAt("2026-12-04T12:00:30Z", 17)], false)).note, lv, [parseVkey(rekeyed.vkey), parseVkey(wA.vkey)], 1);
    expect(c.cosigners.map((x) => x.keyId)).toEqual([parseVkey(wA.vkey).keyId.toString("hex"), parseVkey(rekeyed.vkey).keyId.toString("hex")]);
  });
});

describe("a revocation's start", () => {
  it("REFUSES a revocation dated after the version that carries it (a leaked key would count until then)", () => {
    const a = v1();
    const future = next(a, { at: "2026-12-04T09:00:00Z", witnesses: [entry("linux", wB)], revoked: [{ label: "vps", vkey: wA.vkey, from: "2027-06-01T00:00:00Z", reason: "compromised" }] });
    const r = verifyWitnessChain(chainOf(signWitnessList(a, both), signWitnessList(future, both)), witnessListHash(a));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toMatch(/revoked vps: from 2027-06-01T00:00:00Z, after this version's date .*cannot start in the future/);
    // Dated at the version itself, it is accepted.
    const now = next(a, { at: "2026-12-04T09:00:00Z", witnesses: [entry("linux", wB)], revoked: [{ label: "vps", vkey: wA.vkey, from: "2026-12-04T09:00:00Z", reason: "compromised" }] });
    expect(verifyWitnessChain(chainOf(signWitnessList(a, both), signWitnessList(now, both)), witnessListHash(a)).ok).toBe(true);
  });
});
