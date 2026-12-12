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
import { formatVkey, parseVkey } from "../src/witness/tlog.js";
import { verifyWitnessedChain } from "../src/witness/verify.js";
import { inProcessWitness } from "./fakes/witnessParties.js";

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
    const softened = next(b, { at: "2026-12-05T09:00:00Z", revoked: [{ ...b.revoked[0]!, from: "2026-12-30T00:00:00Z" }] });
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
  async function cosignedBy(now: string) {
    const k = generateKeyPairSync("ed25519").privateKey;
    const company: CompanyInput = { ref: "acme", salt: newCompanySalt(), checkpoints: checkpoints(k, 2), trusted: [rawPublicKey(k)] };
    const r = await publishHeads([company], { now: new Date(now), headLog: { state: { origin: ORIGIN, leaves: [], cosigned: {} }, key: logKey, witnesses: [{ client: wA.client, vkey: parseVkey(wA.vkey) }] } });
    const batches = new Map<string, BatchRecord>([[r.batch!.digest, r.batch!]]);
    return (revokedFrom: string | null) => verifyWitnessedChain({ checkpoints: company.checkpoints, trusted: company.trusted, salt: company.salt, receipts: r.receipts, batches: (d) => batches.get(d) ?? null, now: new Date("2026-12-10T00:00:00Z"),
      trust: { headLog: { log: lv, witnesses: [parseVkey(wB.vkey)], quorum: 1, revoked: revokedFrom ? [{ vkey: parseVkey(wA.vkey), from: revokedFrom }] : [] } } });
  }

  it("count when dated before the revocation, and not after it", async () => {
    // vps cosigned on 4 Dec at noon (its clock); it is revoked from 5 Dec: the cosignature still counts.
    const early = await cosignedBy("2026-12-04T11:59:00Z");
    const before = early("2026-12-05T00:00:00Z");
    expect(before.problems).toEqual([]);
    expect(before.verdict).toBe("witnessed");
    expect(before.heads.at(-1)!.witnesses.map((w) => w.by)).toEqual(["vps.example.fr/purser"]);
    // Revoked from 4 Dec 09:00 (a compromise reaching back): the same cosignature is not counted.
    const after = early("2026-12-04T09:00:00Z");
    expect(after.verdict).not.toBe("witnessed");
    expect(after.problems.some((p) => /0 of the 1 pinned witness\(es\) cosigned it; 1 needed/.test(p.detail))).toBe(true);
    // And with no revocation and the key not pinned at all, it does not count either (as before).
    expect(early(null).verdict).not.toBe("witnessed");
  });
});
