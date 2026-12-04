// Evidence Records (RFC 4998; src/ers/ers.ts; docs/security/long-term-evidence.md), offline with a fake TSA
// (test/fakes/tsa.ts): build and verify, renew the time-stamp, renew the hash tree (SHA-256 to SHA3-512 and SHA-384),
// and the refusals: a modified document, a broken chain of renewals, a renewal made after its predecessor's
// certificate or algorithm deadline, a record left unrenewed past it, a TSA not pinned.
import { describe, expect, it } from "vitest";
import { createEvidenceRecords, decodeEvidenceRecord, encodeEvidenceRecord, hashTree, renewBy, renewHashTree, renewTimestamps, rootOf, verifyEvidenceRecord, type EvidenceRecord } from "../src/ers/ers.js";
import { FakeTsa } from "./fakes/tsa.js";

const docs = ["audit-pack-2026-11.zip", "proof-bundle-P-0002.json", "compliance-evidence.json", "approval-receipt.json", "books-2026-11.csv"].map((n) => Buffer.from(`${n}: the archived bytes of ${n}\n`));
const at = (iso: string) => () => new Date(iso);
const tsa2026 = () => new FakeTsa({ now: at("2026-12-04T10:00:00Z"), notAfter: "2028-01-01T00:00:00Z" });

describe("an evidence record", () => {
  it("is built over a set of documents with one time-stamp, and verifies each one offline", async () => {
    const tsa = tsa2026();
    const ers = await createEvidenceRecords(docs, tsa.stamp);
    expect(tsa.asked).toHaveLength(1);
    expect(ers).toHaveLength(docs.length);
    for (const [i, er] of ers.entries()) {
      const r = verifyEvidenceRecord(docs[i]!, encodeEvidenceRecord(er), { now: new Date("2027-01-01T00:00:00Z") });
      expect(r.problems).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.existedAt).toBe("2026-12-04T10:00:00.000Z");
      expect(r.notes.join(" ")).toMatch(/not checked offline/);
    }
  });

  it("follows RFC 4998 4.2: children binary sorted and concatenated, the document's hash in the first list", () => {
    const leaves = [Buffer.alloc(32, 9), Buffer.alloc(32, 1), Buffer.alloc(32, 5)];
    const t = hashTree("sha256", leaves);
    for (const [i, l] of leaves.entries()) expect(rootOf("sha256", l, t.reduced[i]!)!.equals(t.root)).toBe(true);
    expect(t.reduced[0]![0]!.some((x) => x.equals(leaves[0]!))).toBe(true);
    expect(rootOf("sha256", Buffer.alloc(32, 2), t.reduced[0]!)).toBeNull();
    // One document: no reduced hash tree, its hash stamped as it is (RFC 4998 3.2).
    expect(hashTree("sha256", [leaves[0]!])).toEqual({ root: leaves[0], reduced: [null] });
  });

  it("round-trips as DER (version 1, digestAlgorithms, the archive time-stamp sequence, IMPLICIT tags)", async () => {
    const [er] = await createEvidenceRecords(docs.slice(0, 2), tsa2026().stamp);
    const der = encodeEvidenceRecord(er!);
    expect(der[0]).toBe(0x30);
    expect(encodeEvidenceRecord(decodeEvidenceRecord(der)).equals(der)).toBe(true);
    const cut = der.subarray(0, der.length - 3);
    expect(verifyEvidenceRecord(docs[0]!, cut).problems[0]?.code).toBe("malformed");
  });

  it("REFUSES a modified document", async () => {
    const ers = await createEvidenceRecords(docs, tsa2026().stamp);
    const changed = Buffer.from(docs[1]!.toString().replace("P-0002", "P-0003"));
    const r = verifyEvidenceRecord(changed, ers[1]!, { now: new Date("2027-01-01T00:00:00Z") });
    expect(r.ok).toBe(false);
    expect(r.problems[0]?.code).toBe("document_mismatch");
    // A record of another branch of the tree does not cover it. (Its sibling's record does: the first hash list holds
    // both leaves, so it proves that both existed then, which they did.)
    expect(verifyEvidenceRecord(docs[4]!, ers[1]!).problems[0]?.code).toBe("document_mismatch");
    expect(verifyEvidenceRecord(docs[0]!, ers[1]!, { now: new Date("2027-01-01T00:00:00Z") }).ok).toBe(true);
  });

  it("refuses a record whose time-stamp was swapped for another document's, and one whose signature was changed", async () => {
    const tsa = tsa2026();
    const [a] = await createEvidenceRecords([docs[0]!], tsa.stamp);
    const [b] = await createEvidenceRecords([docs[1]!], tsa.stamp);
    const swapped: EvidenceRecord = { ...a!, sequence: [[{ ...a!.sequence[0]![0]!, timeStamp: b!.sequence[0]![0]!.timeStamp }]] };
    expect(verifyEvidenceRecord(docs[0]!, swapped).problems[0]?.code).toBe("document_mismatch");
    const ts = Buffer.from(a!.sequence[0]![0]!.timeStamp);
    ts[ts.length - 5] = ts[ts.length - 5]! ^ 1;
    const forged: EvidenceRecord = { ...a!, sequence: [[{ ...a!.sequence[0]![0]!, timeStamp: ts }]] };
    expect(verifyEvidenceRecord(docs[0]!, forged).problems[0]?.code).toBe("bad_timestamp");
  });
});

describe("timestamp renewal", () => {
  it("stamps each record's last time-stamp again, before the TSA's certificate ends; the proof carries over past that end", async () => {
    const ers = await createEvidenceRecords(docs, tsa2026().stamp);
    const later = new FakeTsa({ cn: "MOCK ARCHIVE TSA 2", now: at("2027-10-01T10:00:00Z"), notBefore: "2027-06-01T00:00:00Z", notAfter: "2030-01-01T00:00:00Z" });
    const renewed = await renewTimestamps(ers, later.stamp);
    expect(later.asked).toHaveLength(1);
    expect(renewed[2]!.sequence).toHaveLength(1);
    expect(renewed[2]!.sequence[0]).toHaveLength(2);
    // In 2029 the first TSA's certificate has long expired; the renewal, made before, still vouches.
    const r = verifyEvidenceRecord(docs[2]!, encodeEvidenceRecord(renewed[2]!), { now: new Date("2029-06-01T00:00:00Z") });
    expect(r.problems).toEqual([]);
    expect(r.existedAt).toBe("2026-12-04T10:00:00.000Z");
    expect(r.stamps.map((s) => s.validUntil)).toEqual(["2028-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]);
    // The unrenewed record, the same day, proves nothing any more.
    const stale = verifyEvidenceRecord(docs[2]!, ers[2]!, { now: new Date("2029-06-01T00:00:00Z") });
    expect(stale.problems.map((p) => p.code)).toEqual(["renewal_overdue"]);
    expect(renewBy(renewed[2]!)).toEqual({ at: "2030-01-01T00:00:00.000Z", why: "its TSA certificate expired" });
  });

  it("REFUSES a broken chain: a renewal that does not cover the time-stamp before it", async () => {
    const ers = await createEvidenceRecords(docs, tsa2026().stamp);
    const later = new FakeTsa({ now: at("2027-10-01T10:00:00Z"), notAfter: "2030-01-01T00:00:00Z" });
    const renewed = await renewTimestamps(ers, later.stamp);
    // Record 0's renewal grafted onto record 1: it covers record 0's first time-stamp, not record 1's.
    const grafted: EvidenceRecord = { ...renewed[1]!, sequence: [[renewed[1]!.sequence[0]![0]!, renewed[0]!.sequence[0]![1]!]] };
    // Both records came from one tree and one token: give record 1 a first stamp of its own so the graft cannot match.
    const [own] = await createEvidenceRecords([docs[1]!], tsa2026().stamp);
    grafted.sequence[0]![0] = own!.sequence[0]![0]!;
    const r = verifyEvidenceRecord(docs[1]!, grafted, { now: new Date("2028-06-01T00:00:00Z") });
    expect(r.ok).toBe(false);
    expect(r.problems[0]?.code).toBe("chain_broken");
  });

  it("REFUSES a renewal made after its predecessor stopped vouching: the certificate's end, or an algorithm's deadline", async () => {
    const early = new FakeTsa({ now: at("2026-12-04T10:00:00Z"), notAfter: "2027-06-01T00:00:00Z" });
    const ers = await createEvidenceRecords(docs.slice(0, 2), early.stamp);
    const late = new FakeTsa({ now: at("2027-09-01T00:00:00Z"), notAfter: "2030-01-01T00:00:00Z" });
    const tooLate = await renewTimestamps(ers, late.stamp);
    const r = verifyEvidenceRecord(docs[0]!, tooLate[0]!, { now: new Date("2028-01-01T00:00:00Z") });
    expect(r.problems.map((p) => p.code)).toEqual(["renewed_too_late"]);
    expect(r.problems[0]!.detail).toMatch(/TSA certificate expired/);

    // In time for the certificate, but after the owner's deadline for ECDSA P-256 (an algorithm break foreseen).
    const ok = await renewTimestamps(await createEvidenceRecords(docs.slice(0, 2), tsa2026().stamp), new FakeTsa({ now: at("2027-07-01T00:00:00Z"), notAfter: "2030-01-01T00:00:00Z" }).stamp);
    const policy = { signatureDeadlines: { "ecdsa-p256": "2027-03-01T00:00:00Z" } };
    const v = verifyEvidenceRecord(docs[0]!, ok[0]!, { policy, now: new Date("2027-08-01T00:00:00Z") });
    expect(v.problems[0]?.code).toBe("renewed_too_late");
    expect(v.problems[0]!.detail).toMatch(/ecdsa-p256 reached its deadline/);
    // The same record under a deadline after the renewal: accepted.
    expect(verifyEvidenceRecord(docs[0]!, ok[0]!, { policy: { signatureDeadlines: { "ecdsa-p256": "2027-08-01T00:00:00Z", "rsa-2048": "2027-08-01T00:00:00Z" } }, now: new Date("2027-07-15T00:00:00Z") }).ok).toBe(true);
  });

  it("refuses renewals out of time order", async () => {
    const ers = await createEvidenceRecords(docs.slice(0, 1), new FakeTsa({ now: at("2027-05-01T00:00:00Z") }).stamp);
    const back = await renewTimestamps(ers, new FakeTsa({ now: at("2027-01-01T00:00:00Z") }).stamp);
    expect(verifyEvidenceRecord(docs[0]!, back[0]!, { now: new Date("2027-06-01T00:00:00Z") }).problems[0]?.code).toBe("out_of_order");
  });
});

describe("hash-tree renewal", () => {
  it("rehashes every document and its record under SHA3-512 (then SHA-384), starting a new chain each time", async () => {
    const ers = await createEvidenceRecords(docs, tsa2026().stamp);
    // The new TSA signs over SHA-512: under a policy that retires SHA-256, a TSA signing over SHA-256 would not do.
    const tsa3 = new FakeTsa({ now: at("2027-11-01T00:00:00Z"), notAfter: "2031-01-01T00:00:00Z", key: "rsa", signDigest: "sha512" });
    const sha3 = await renewHashTree(docs.map((d, i) => ({ document: d, record: ers[i]! })), tsa3.stamp, "sha3-512");
    expect(tsa3.asked).toEqual([expect.objectContaining({ hash: "sha3-512" })]);
    expect(sha3[3]!.digestAlgorithms).toEqual(["sha256", "sha3-512"]);
    expect(sha3[3]!.sequence).toHaveLength(2);
    const policy = { hashDeadlines: { sha256: "2028-06-01T00:00:00Z" } };
    const r = verifyEvidenceRecord(docs[3]!, encodeEvidenceRecord(sha3[3]!), { policy, now: new Date("2030-01-01T00:00:00Z") });
    expect(r.problems).toEqual([]);
    expect(r.stamps.map((s) => [s.hash, s.tsaKey])).toEqual([["sha256", "ecdsa-p256"], ["sha3-512", "rsa-2048"]]);
    // And on to SHA-384, chaining both earlier chains.
    const tsa4 = new FakeTsa({ now: at("2030-06-01T00:00:00Z"), notBefore: "2030-01-01T00:00:00Z", notAfter: "2034-01-01T00:00:00Z", signDigest: "sha512" });
    const s384 = await renewHashTree(docs.map((d, i) => ({ document: d, record: sha3[i]! })), tsa4.stamp, "sha384");
    expect(verifyEvidenceRecord(docs[4]!, s384[4]!, { policy, now: new Date("2033-01-01T00:00:00Z") }).ok).toBe(true);
    expect(s384[4]!.digestAlgorithms).toEqual(["sha256", "sha384", "sha3-512"]);
  });

  it("REFUSES a modified document after the renewal (the new chain covers the original's hash too)", async () => {
    const ers = await createEvidenceRecords(docs, tsa2026().stamp);
    const renewed = await renewHashTree(docs.map((d, i) => ({ document: d, record: ers[i]! })), new FakeTsa({ now: at("2027-11-01T00:00:00Z"), notAfter: "2031-01-01T00:00:00Z" }).stamp, "sha3-512");
    const forged = Buffer.from(`${docs[0]!.toString()} with a line added`);
    expect(verifyEvidenceRecord(forged, renewed[0]!).problems[0]?.code).toBe("document_mismatch");
  });

  it("REFUSES a hash-tree renewal made after the old hash's deadline", async () => {
    const ers = await createEvidenceRecords(docs.slice(0, 2), tsa2026().stamp);
    const renewed = await renewHashTree(docs.slice(0, 2).map((d, i) => ({ document: d, record: ers[i]! })), new FakeTsa({ now: at("2027-11-01T00:00:00Z"), notAfter: "2031-01-01T00:00:00Z" }).stamp, "sha3-512");
    const r = verifyEvidenceRecord(docs[0]!, renewed[0]!, { policy: { hashDeadlines: { sha256: "2027-10-01T00:00:00Z" } }, now: new Date("2028-01-01T00:00:00Z") });
    expect(r.problems[0]?.code).toBe("renewed_too_late");
    expect(r.problems[0]!.detail).toMatch(/SHA256 reached its deadline/);
  });

  it("REFUSES a hash-tree renewal grafted from another record's chain", async () => {
    const ers = await createEvidenceRecords(docs.slice(0, 2), tsa2026().stamp);
    const renewed = await renewHashTree(docs.slice(0, 2).map((d, i) => ({ document: d, record: ers[i]! })), new FakeTsa({ now: at("2027-11-01T00:00:00Z"), notAfter: "2031-01-01T00:00:00Z" }).stamp, "sha3-512");
    const [own] = await createEvidenceRecords([docs[0]!], tsa2026().stamp);
    const graft: EvidenceRecord = { digestAlgorithms: ["sha256", "sha3-512"], sequence: [own!.sequence[0]!, renewed[0]!.sequence[1]!] };
    expect(verifyEvidenceRecord(docs[0]!, graft).problems[0]?.code).toBe("document_mismatch");
  });
});

describe("TSA pinning", () => {
  it("accepts only the pinned TSA certificates when the policy names them", async () => {
    const tsa = tsa2026();
    const [er] = await createEvidenceRecords([docs[0]!], tsa.stamp);
    const now = new Date("2027-01-01T00:00:00Z");
    expect(verifyEvidenceRecord(docs[0]!, er!, { policy: { trustedTsaCerts: [tsa.certSha256] }, now }).ok).toBe(true);
    expect(verifyEvidenceRecord(docs[0]!, er!, { policy: { trustedTsaCerts: ["00".repeat(32)] }, now }).problems[0]?.code).toBe("untrusted_tsa");
  });
});
