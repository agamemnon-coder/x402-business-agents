// Evidence Records (RFC 4998, Evidence Record Syntax) for Purser's archived evidence (audit packs, proof bundles), so it
// stays verifiable for the 7 to 10 years a company keeps its books, and through the day a hash or a signature algorithm
// is broken (docs/security/long-term-evidence.md says why, and what it cannot do).
//
// What RFC 4998 (opened 4 Dec 2026) asks, and how it is done here:
//   4.2  The documents' hashes are the leaves of a hash tree; each inner node is the hash of its children "binary sorted
//        in ascending order, concatenated"; the root is time-stamped by an RFC 3161 TSA (src/eidas/tsa.ts), the
//        time-stamp request using the tree's hash. Here children come in pairs, an odd one is carried up unchanged.
//        A document's reducedHashtree is its path: the first PartialHashtree holds its own hash and its sibling, each
//        later one the sibling of the node computed so far (which "becomes a member of the next higher list", 4.3:
//        it is added to the list, as in Figure 2, not stored in it). Equal leaves are one leaf.
//        The first list holds the sibling's hash too, so a record proves its sibling document existed as well (4.3's
//        "data object group" check is not made here: a record vouches for its document, not for that alone).
//        One document alone has no reducedHashtree: its hash is stamped directly (3.2).
//   4.1  ArchiveTimeStamp ::= SEQUENCE { digestAlgorithm [0] OPTIONAL (always written here), attributes [1] OPTIONAL
//        (not written), reducedHashtree [2] SEQUENCE OF PartialHashtree OPTIONAL, timeStamp ContentInfo }, IMPLICIT tags.
//   3.1  EvidenceRecord ::= SEQUENCE { version 1, digestAlgorithms, cryptoInfos [0], encryptionInfo [1] (neither written),
//        archiveTimeStampSequence SEQUENCE OF ArchiveTimeStampChain (SEQUENCE OF ArchiveTimeStamp) }.
//   5.2  Timestamp renewal: before the TSA's certificate expires or its signature algorithm weakens, the last
//        timeStamp (its ContentInfo's DER) is hashed with the chain's hash and stamped again; the new ArchiveTimeStamp
//        joins the same chain. Hash-tree renewal: before the chain's hash weakens, choose a new hash H, and for each
//        document h = H(document), ha = H(the DER of the whole ArchiveTimeStampSequence so far), and the new leaf is
//        H(h and ha binary sorted and concatenated) (Figure 4; RFC 6283 4.2.2 step 6 sorts likewise); a new chain starts.
//   5.3  Verification: the first stamp covers the document; each stamp in a chain covers the timeStamp before it; each
//        later chain's first stamp covers H(document) with H(every chain before); every stamp was made while the one
//        before was still valid (its certificate not expired, its algorithms not past their deadline); and the last one
//        is still valid now.
// The algorithm deadlines are the verifier's policy (ErsPolicy), not the record's: RFC 4998 3.1 leaves "the current
// definition of the suitability of cryptographic algorithms" to whoever verifies, and nothing in the record can vouch
// for it. Without a policy, only the certificates' validity periods bound the renewals, and the result says so.

import { createHash } from "node:crypto";
import { children, der, oid, oidOf, octets, readOne, seq, TAG, int, type Der } from "../eidas/der.js";
import { IMPRINT_HASHES, TSA_TRUST_NOTE, verifyTimestampToken, type ImprintHash } from "../eidas/tsa.js";

export type ErsHash = ImprintHash;
/** The hashes a tree may use: SHA-256 now; SHA-384, SHA-512, SHA3-256 and SHA3-512 to renew onto. */
export const ERS_HASHES = Object.keys(IMPRINT_HASHES) as ErsHash[];

export interface ArchiveTimeStamp { digestAlgorithm: ErsHash; reducedHashtree: Buffer[][] | null; timeStamp: Buffer }
export interface EvidenceRecord { digestAlgorithms: ErsHash[]; sequence: ArchiveTimeStamp[][] }

/** An RFC 3161 TSA, as a port: the TimeStampToken (a CMS ContentInfo, DER) on a digest made with `hash`. */
export type Tsa = (digest: Buffer, hash: ErsHash) => Promise<Buffer>;

export class ErsError extends Error {}

const H = (alg: ErsHash, ...parts: Buffer[]) => createHash(alg).update(Buffer.concat(parts)).digest();
const sortedCat = (xs: Buffer[]) => Buffer.concat([...xs].sort(Buffer.compare));
const hashOfOid = (o: string): ErsHash | undefined => ERS_HASHES.find((h) => IMPRINT_HASHES[h].oid === o);

// ---- DER ----

const algId = (h: ErsHash) => seq(oid(IMPRINT_HASHES[h].oid));

function encodeAts(a: ArchiveTimeStamp): Buffer {
  const parts: Buffer[] = [der(0xa0, oid(IMPRINT_HASHES[a.digestAlgorithm].oid))];
  if (a.reducedHashtree?.length) parts.push(der(0xa2, ...a.reducedHashtree.map((p) => seq(...p.map(octets)))));
  parts.push(a.timeStamp);
  return seq(...parts);
}

/** The DER of an ArchiveTimeStampSequence: what hash-tree renewal hashes (RFC 4998 5.2 step 3). */
export const encodeSequence = (s: ArchiveTimeStamp[][]) => seq(...s.map((chain) => seq(...chain.map(encodeAts))));

export function encodeEvidenceRecord(er: EvidenceRecord): Buffer {
  return seq(int(1), seq(...er.digestAlgorithms.map(algId)), encodeSequence(er.sequence));
}

const need = (d: Der | undefined, tag: number, what: string): Der => {
  if (!d || d.tag !== tag) throw new ErsError(`${what} is not where RFC 4998 puts it`);
  return d;
};
function readAlg(content: Der[], what: string): ErsHash {
  if (content.length < 1 || content.length > 2 || (content[1] && (content[1].tag !== TAG.NULL || content[1].content.length))) throw new ErsError(`${what} has parameters this reader does not know`);
  const h = hashOfOid(oidOf(need(content[0], TAG.OID, what)));
  if (!h) throw new ErsError(`${what} is a hash this verifier does not know`);
  return h;
}

/**
 * An EvidenceRecord read strictly (no cryptoInfos or encryptionInfo: this reader does not use them, so it refuses them).
 * Every refusal is an ErsError, the DER reader's own included (found by fuzz/targets/proof-parsers.ts, 12 Dec: a bad
 * length came out as a plain Error).
 */
export function decodeEvidenceRecord(bytes: Buffer): EvidenceRecord {
  try { return decodeStrict(bytes); } catch (e) {
    if (e instanceof ErsError) throw e;
    throw new ErsError(`the evidence record is not well-formed DER: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function decodeStrict(bytes: Buffer): EvidenceRecord {
  const top = children(need(readOne(bytes), TAG.SEQUENCE, "the evidence record"));
  if (top.length !== 3) throw new ErsError("the evidence record holds cryptoInfos or encryptionInfo, which this reader does not use");
  if (!need(top[0], TAG.INTEGER, "the version").content.equals(Buffer.from([1]))) throw new ErsError("the evidence record is not version 1");
  const digestAlgorithms = children(need(top[1], TAG.SEQUENCE, "the digest algorithms")).map((a) => readAlg(children(need(a, TAG.SEQUENCE, "a digest algorithm")), "a digest algorithm"));
  const sequence = children(need(top[2], TAG.SEQUENCE, "the archive time-stamp sequence")).map((c) => children(need(c, TAG.SEQUENCE, "a chain")).map((a): ArchiveTimeStamp => {
    const f = children(need(a, TAG.SEQUENCE, "an archive time-stamp"));
    let i = 0;
    const digestAlgorithm = f[i]?.tag === 0xa0 ? readAlg(children(f[i++]!), "the archive time-stamp's digest algorithm") : null;
    if (f[i]?.tag === 0xa1) throw new ErsError("an archive time-stamp carries attributes, which this reader does not use");
    const reducedHashtree = f[i]?.tag === 0xa2 ? children(f[i++]!).map((p) => children(need(p, TAG.SEQUENCE, "a partial hash tree")).map((o) => Buffer.from(need(o, TAG.OCTET_STRING, "a hash value").content))) : null;
    const ts = need(f[i++], TAG.SEQUENCE, "the time-stamp");
    if (i !== f.length) throw new ErsError("an archive time-stamp has fields after its time-stamp");
    if (!digestAlgorithm) throw new ErsError("an archive time-stamp without its digest algorithm (this reader asks for it)");
    return { digestAlgorithm, reducedHashtree, timeStamp: Buffer.from(ts.raw) };
  }));
  return { digestAlgorithms, sequence };
}

// ---- the hash tree ----

/** The tree over the leaves: its root and each leaf's reduced hash tree (null for a single leaf). */
export function hashTree(alg: ErsHash, leaves: Buffer[]): { root: Buffer; reduced: (Buffer[][] | null)[] } {
  if (!leaves.length) throw new ErsError("no document to archive");
  // Equal leaves (the same document twice, or records renewed together that share one time-stamp) are one leaf: they
  // share its path. A tree never holds two equal nodes side by side.
  const unique = [...new Map(leaves.map((l) => [l.toString("hex"), l])).values()];
  if (unique.length === 1) return { root: unique[0]!, reduced: leaves.map(() => null) };
  const reduced: Buffer[][][] = unique.map(() => []);
  let level = unique.map((h, i) => ({ h, members: [i] }));
  while (level.length > 1) {
    const next: typeof level = [];
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i]!, b = level[i + 1];
      if (!b) { next.push(a); continue; }
      for (const [self, sib] of [[a, b], [b, a]] as const) for (const m of self.members) reduced[m]!.push(reduced[m]!.length ? [sib.h] : [self.h, sib.h]);
      next.push({ h: H(alg, sortedCat([a.h, b.h])), members: [...a.members, ...b.members] });
    }
    level = next;
  }
  const at = new Map(unique.map((l, i) => [l.toString("hex"), i]));
  return { root: level[0]!.h, reduced: leaves.map((l) => reduced[at.get(l.toString("hex"))!]!) };
}

/** The root a hash and its reduced hash tree lead to (RFC 4998 4.3), or null when the hash is not in the first list. */
export function rootOf(alg: ErsHash, h: Buffer, reduced: Buffer[][] | null): Buffer | null {
  if (!reduced?.length) return h;
  const size = IMPRINT_HASHES[alg].bytes;
  if (reduced.some((l) => !l.length || l.some((x) => x.length !== size))) return null;
  if (!reduced[0]!.some((x) => x.equals(h))) return null;
  let cur = H(alg, sortedCat(reduced[0]!));
  for (const list of reduced.slice(1)) cur = H(alg, sortedCat([...list, cur]));
  return cur;
}

/** One time-stamp over the tree of `leaves`, checked as soon as it comes back; one ArchiveTimeStamp per leaf. */
async function stampTree(alg: ErsHash, leaves: Buffer[], tsa: Tsa): Promise<ArchiveTimeStamp[]> {
  const { root, reduced } = hashTree(alg, leaves);
  const token = await tsa(root, alg);
  const c = verifyTimestampToken(token, root, alg);
  if (!c.ok) throw new ErsError(`the TSA's token does not verify: ${c.detail}`);
  return reduced.map((r) => ({ digestAlgorithm: alg, reducedHashtree: r, timeStamp: Buffer.from(token) }));
}

const union = (xs: ErsHash[]) => ERS_HASHES.filter((h) => xs.includes(h));

/** Evidence records for a set of documents: one hash tree, one time-stamp, one record per document (RFC 4998 3.2, 4.2). */
export async function createEvidenceRecords(documents: Buffer[], tsa: Tsa, hash: ErsHash = "sha256"): Promise<EvidenceRecord[]> {
  const ats = await stampTree(hash, documents.map((d) => H(hash, d)), tsa);
  return ats.map((a) => ({ digestAlgorithms: [hash], sequence: [[a]] }));
}

const lastAts = (er: EvidenceRecord) => {
  const chain = er.sequence[er.sequence.length - 1];
  const a = chain?.[chain.length - 1];
  if (!a) throw new ErsError("an evidence record without a time-stamp");
  return a;
};

/**
 * Timestamp renewal (RFC 4998 5.2): each record's last time-stamp hashed with its chain's hash and stamped again, one
 * tree per hash; the new ArchiveTimeStamp joins the record's last chain.
 */
export async function renewTimestamps(records: EvidenceRecord[], tsa: Tsa): Promise<EvidenceRecord[]> {
  const out = records.map((er) => ({ digestAlgorithms: [...er.digestAlgorithms], sequence: er.sequence.map((c) => [...c]) }));
  for (const alg of ERS_HASHES) {
    const idx = out.map((er, i) => (lastAts(er).digestAlgorithm === alg ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const ats = await stampTree(alg, idx.map((i) => H(alg, lastAts(out[i]!).timeStamp)), tsa);
    idx.forEach((i, k) => out[i]!.sequence[out[i]!.sequence.length - 1]!.push(ats[k]!));
  }
  return out;
}

/**
 * Hash-tree renewal (RFC 4998 5.2): for each (document, record), under the new hash H, the leaf
 * H(sorted(H(document), H(DER of the record's ArchiveTimeStampSequence))); one tree, one time-stamp; a new chain each.
 */
export async function renewHashTree(items: { document: Buffer; record: EvidenceRecord }[], tsa: Tsa, hash: ErsHash): Promise<EvidenceRecord[]> {
  const leaves = items.map(({ document, record }) => H(hash, sortedCat([H(hash, document), H(hash, encodeSequence(record.sequence))])));
  const ats = await stampTree(hash, leaves, tsa);
  return items.map(({ record }, i) => ({ digestAlgorithms: union([...record.digestAlgorithms, hash]), sequence: [...record.sequence.map((c) => [...c]), [ats[i]!]] }));
}

// ---- verification ----

export interface ErsPolicy {
  /** Per hash (node:crypto name, e.g. "sha256"), the date from which it no longer proves anything new (ISO). */
  hashDeadlines?: Partial<Record<string, string>>;
  /** Per TSA key ("ecdsa-p256", "rsa-2048", ...), the date from which its signatures no longer prove anything new. */
  signatureDeadlines?: Partial<Record<string, string>>;
  /** The TSA certificates trusted (SHA-256 of the signer's certificate, hex); absent: the TSA's trust is not checked, and said so. */
  trustedTsaCerts?: string[];
}

export type ErsProblemCode = "malformed" | "document_mismatch" | "chain_broken" | "bad_timestamp" | "out_of_order" | "renewed_too_late" | "renewal_overdue" | "untrusted_tsa";
export interface ErsVerifyResult {
  ok: boolean;
  /** When the first time-stamp says the document existed. */
  existedAt?: string;
  stamps: { chain: number; index: number; hash: ErsHash; genTime?: string; tsaKey?: string; validUntil?: string }[];
  problems: { code: ErsProblemCode; detail: string }[];
  notes: string[];
}

/** The earliest moment a stamp stops vouching for what came after it: its certificate's end, or a deadline of its algorithms. */
function validUntil(chainHash: ErsHash, signer: { notAfter: string; key: string; digest: string }, p: ErsPolicy): { at: string; why: string } {
  const cands: { at: string; why: string }[] = [{ at: signer.notAfter, why: "its TSA certificate expired" }];
  const add = (at: string | undefined, why: string) => { if (at) cands.push({ at: new Date(at).toISOString(), why }); };
  add(p.hashDeadlines?.[chainHash], `its tree's hash ${chainHash.toUpperCase()} reached its deadline`);
  if (signer.digest !== chainHash) add(p.hashDeadlines?.[signer.digest], `its TSA's signature digest ${signer.digest.toUpperCase()} reached its deadline`);
  add(p.signatureDeadlines?.[signer.key], `its TSA's key type ${signer.key} reached its deadline`);
  return cands.sort((a, b) => a.at.localeCompare(b.at))[0]!;
}

/** Verifies a document against its evidence record, offline (RFC 4998 4.3, 5.3), under the policy, as of `now`. */
export function verifyEvidenceRecord(document: Buffer, record: Buffer | EvidenceRecord, o: { policy?: ErsPolicy; now?: Date } = {}): ErsVerifyResult {
  const policy = o.policy ?? {};
  const now = (o.now ?? new Date()).toISOString();
  const res: ErsVerifyResult = { ok: false, stamps: [], problems: [], notes: [] };
  const bad = (code: ErsProblemCode, detail: string) => { res.problems.push({ code, detail }); return res; };
  let er: EvidenceRecord;
  try { er = Buffer.isBuffer(record) ? decodeEvidenceRecord(record) : record; } catch (e) { return bad("malformed", (e as Error).message); }
  if (!er.sequence.length || er.sequence.some((c) => !c.length)) return bad("malformed", "an empty archive time-stamp sequence or chain");
  const used = union(er.sequence.flat().map((a) => a.digestAlgorithm));
  if (union(er.digestAlgorithms).join() !== used.join() || er.digestAlgorithms.length !== used.length) return bad("malformed", "digestAlgorithms is not the set of hashes its time-stamps use (RFC 4998 3.1)");
  let prev: { genTime: string; until: { at: string; why: string } } | null = null;
  for (let c = 0; c < er.sequence.length; c++) {
    const chain = er.sequence[c]!;
    const alg = chain[0]!.digestAlgorithm;
    if (chain.some((a) => a.digestAlgorithm !== alg)) return bad("malformed", `chain ${c + 1} mixes hashes (RFC 4998 5.1: one hash per chain)`);
    for (let k = 0; k < chain.length; k++) {
      const a = chain[k]!;
      const where = `chain ${c + 1}, time-stamp ${k + 1}`;
      let leaf: Buffer;
      if (k > 0) leaf = H(alg, chain[k - 1]!.timeStamp);
      else if (c === 0) leaf = H(alg, document);
      else leaf = H(alg, sortedCat([H(alg, document), H(alg, encodeSequence(er.sequence.slice(0, c)))]));
      const root = rootOf(alg, leaf, a.reducedHashtree);
      let stamped: Buffer | null = null;
      try { stamped = rootOfStamp(a); } catch { /* the token check below says why */ }
      if (!root || (stamped && !stamped.equals(root))) {
        return bad(k === 0 ? "document_mismatch" : "chain_broken",
          k > 0 ? `${where} does not cover the time-stamp before it: the chain of renewals is broken`
            : c === 0 ? "the document is not the one the first time-stamp covers: it was modified"
              : `${where} (a hash-tree renewal) does not cover this document with the chains before it: the document was modified, or the renewal is for another record`);
      }
      const t = verifyTimestampToken(a.timeStamp, root, alg);
      if (!t.ok || !t.genTime || !t.signer) return bad("bad_timestamp", `${where}: ${t.detail}`);
      if (policy.trustedTsaCerts && !policy.trustedTsaCerts.includes(t.signer.certSha256)) return bad("untrusted_tsa", `${where}: signed by ${t.tsa}, whose certificate is not among the trusted TSA certificates`);
      const until = validUntil(alg, t.signer, policy);
      res.stamps.push({ chain: c + 1, index: k + 1, hash: alg, genTime: t.genTime, tsaKey: t.signer.key, validUntil: until.at });
      if (prev) {
        if (t.genTime < prev.genTime) return bad("out_of_order", `${where} (${t.genTime}) is older than the time-stamp it renews (${prev.genTime}): RFC 4998 5.1 orders them by time`);
        if (t.genTime >= prev.until.at) return bad("renewed_too_late", `${where} was made on ${t.genTime}, after the time-stamp it renews stopped vouching (${prev.until.at}: ${prev.until.why}): the renewal came too late to carry the proof over`);
      }
      prev = { genTime: t.genTime, until };
    }
  }
  if (prev && now >= prev.until.at) bad("renewal_overdue", `the last time-stamp stopped vouching on ${prev.until.at} (${prev.until.why}) and was not renewed before: the record no longer proves anything`);
  res.existedAt = res.stamps[0]?.genTime;
  if (!policy.trustedTsaCerts) res.notes.push(TSA_TRUST_NOTE);
  if (!policy.hashDeadlines && !policy.signatureDeadlines) res.notes.push("no algorithm deadlines given: only the TSA certificates' validity bounds the renewals");
  res.ok = res.problems.length === 0;
  return res;
}

/** The next date by which this record must be renewed (the last stamp's earliest end), under the policy. */
export function renewBy(record: EvidenceRecord, policy: ErsPolicy = {}): { at: string; why: string } | null {
  const a = lastAts(record);
  const chainHash = a.digestAlgorithm;
  const t = verifyTimestampToken(a.timeStamp, rootOfStamp(a), chainHash);
  return t.signer ? validUntil(chainHash, t.signer, policy) : null;
}

/** The digest a stamp's token stamps (read from the token: for renewBy only, which does not need the document). */
function rootOfStamp(a: ArchiveTimeStamp): Buffer {
  const ci = children(readOne(a.timeStamp));
  const sd = children(children(ci[1]!)[0]!);
  const tst = readOne(Buffer.from(children(children(sd[2]!)[1]!)[0]!.content));
  return Buffer.from(children(children(tst)[2]!)[1]!.content);
}
