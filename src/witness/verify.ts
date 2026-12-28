// The offline check of a company's witnessed heads (npm run witness -- verify; docs/security/long-term-evidence.md).
//
// Given the company's checkpoint chain, its salt, its receipts and the batch records they name, with the keys pinned
// here (Rekor's, Purser's transparency key, the head log's and each VPS witness's), the calendars allowed and the
// Bitcoin headers kept, it proves for each head that it existed by a time, from a party outside Purser's Cloudflare
// account, and that it was never rewritten: a head whose commitment differs from the one published for its number is
// a conflict. No network: everything was fetched when the receipts were made.
//
// Each problem has its code:
//   chain             the checkpoint file itself does not verify (src/audit/checkpoint.ts walkCheckpoints)
//   rewritten         checkpoint n is not the head whose commitment was published for n
//   truncated         a head was published for n, and the chain now ends before n
//   receipt_mismatch  the receipt does not lead to its batch root: it is for another head, or was changed
//   unknown_batch     the receipt names a batch record that is not here, or that was changed
//   unknown_log_key   a Rekor entry, or a head-log checkpoint, that the pinned key did not sign
//   bad_witness       a witness's proof that does not verify (an inclusion proof, an OpenTimestamps proof, a calendar
//                     that is not allowed, a cosignature by a pinned key that fails)
//   not_witnessed     a head no witness vouches for, directly or through a later witnessed head: never fine
// A head whose only witness is a pending OpenTimestamps calendar is not witnessed either: a promise is not a proof.

import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { verifyInclusion } from "../anchor/merkle.js";
import { TSA_TRUST_NOTE, verifyTimestampToken } from "../eidas/tsa.js";
import { keyId, leafHash, parseCheckpoint as parseRekorCheckpoint, readBody, rootFromInclusion, spkiDer, verifyCheckpoint, verifySet, type LogTrust, type RekorEntry } from "../transparency/rekor.js";
import { batchDigest, headCommitment, readChain, statementBytes, type BatchStatement } from "./heads.js";
import { verifyOts } from "./ots.js";
import type { BatchRecord, HeadReceipt } from "./publish.js";
import { leafHashOf, verifyCosignedCheckpoint, verifyInclusionPath, type Vkey } from "./tlog.js";

export type WitnessKind = "rekor" | "tsa" | "bitcoin" | "cosignature";
export interface Witnessed { kind: WitnessKind; at: string; by: string }

export interface WitnessTrust {
  /** Rekor's key and origin, and Purser's transparency key that signs the entries. */
  rekor?: { purserKeyPem: string; log: LogTrust };
  /**
   * RFC 3161 time-stamps beside Rekor: the TSA certificates pinned (SHA-256 of the signer's certificate, hex). Without
   * a pin, a token that verifies with the certificate it carries counts, and the TSA's trust is said not to be checked.
   */
  tsa?: { trustedCerts?: string[] };
  /** The calendars a pending attestation may name, and the Bitcoin headers kept (height -> hex). */
  ots?: { calendars: readonly string[]; headers: Record<string, string>; network?: "bitcoin" | "test" };
  /** The head log's key (an Ed25519 vkey, type 0x01), its second key (ML-DSA-87) with the size it signs from, and the witnesses' cosigner vkeys. */
  headLog?: { log: Vkey; logPq?: { vkey: Vkey; from: number }; witnesses: Vkey[]; quorum?: number; revoked?: { vkey: Vkey; from: string; reason?: string }[] };
}

/** How far a witness's clock may be behind the batch's own independent time (Rekor, the TSA) and still be believed. */
export const REVOKED_CLOCK_SKEW_S = 300;

/**
 * Whether a revoked witness's cosignature is still counted (review of the merged round, finding 1). Its own time is
 * chosen by whoever holds the key, and a leaked key can write any time, so that time alone never counts: the batch must
 * have an independent time (Rekor's integratedTime, or an RFC 3161 genTime from a TSA whose certificate is pinned in
 * trustedCerts: an unpinned token is self-made as easily as a backdated cosignature) from
 * before the revocation, and the cosignature must be dated before the revocation and not before that independent time
 * (less a clock skew): the head log is cosigned after Rekor and the TSA answered (src/witness/publish.ts), so a
 * cosignature that claims to predate the batch's own proof was backdated. A batch with no independent time gets no
 * revoked cosignature at all, as before revocations existed, when a dropped witness was not trusted at all. This holds
 * for every reason (compromised, retired, unreachable): a retired key can leak later too.
 */
function revokedCosignatureCounts(w: { time: number }, from: string, independent: number[]): boolean {
  const fromMs = Date.parse(from);
  if (!Number.isFinite(fromMs) || !independent.length) return false;
  const existedBy = Math.min(...independent);
  const at = w.time * 1000;
  return existedBy < fromMs && at < fromMs && at >= existedBy - REVOKED_CLOCK_SKEW_S * 1000;
}

/** Rekor's part of a batch record checked: the entry holds the batch digest, signed by Purser's key, and the log's SET, proof and checkpoint verify with the pinned key. */
export function verifyRekorWitness(r: { log_id: string; uuid: string; entry: RekorEntry }, statement: BatchStatement, digest: string, t: NonNullable<WitnessTrust["rekor"]>): { ok: true; at: string } | { ok: false; why: string; code: "unknown_log_key" | "bad_witness" } {
  const e = r.entry;
  const logId = keyId(t.log.publicKeyPem);
  if (e?.logID !== logId || r.log_id !== logId) return { ok: false, code: "unknown_log_key", why: `the entry is from log ${String(e?.logID).slice(0, 16)}…, not the pinned Rekor key ${logId.slice(0, 16)}…` };
  if (!verifySet(e, t.log)) return { ok: false, code: "unknown_log_key", why: "the signed entry timestamp does not verify with the pinned Rekor key" };
  const body = readBody(e.body);
  if (!body) return { ok: false, code: "bad_witness", why: "the entry is not a hashedrekord v0.0.1" };
  if (body.spec.data.hash.value !== digest) return { ok: false, code: "bad_witness", why: "the entry holds another digest than this batch's" };
  let key: Buffer | null = null;
  try { key = spkiDer(Buffer.from(body.spec.signature.publicKey.content, "base64").toString("utf8")); } catch { /* not a key */ }
  let sigOk = false;
  try { sigOk = cryptoVerify("sha256", statementBytes(statement), createPublicKey(t.purserKeyPem), Buffer.from(body.spec.signature.content, "base64")); } catch { /* bad */ }
  if (!key || !key.equals(spkiDer(t.purserKeyPem)) || !sigOk) return { ok: false, code: "bad_witness", why: "the entry is not signed by Purser's pinned transparency key" };
  const leaf = leafHash(e.body);
  if (!r.uuid.endsWith(leaf)) return { ok: false, code: "bad_witness", why: "the entry's uuid is not its leaf hash" };
  const p = e.verification?.inclusionProof;
  if (!p) return { ok: false, code: "bad_witness", why: "no inclusion proof" };
  const root = rootFromInclusion(leaf, p.logIndex, p.treeSize, p.hashes ?? []);
  const cp = parseRekorCheckpoint(p.checkpoint ?? "");
  if (!root || root !== p.rootHash || !cp || cp.rootHash !== p.rootHash || cp.treeSize !== p.treeSize) return { ok: false, code: "bad_witness", why: "the inclusion proof does not lead to the checkpoint's root" };
  if (!verifyCheckpoint(cp, t.log)) return { ok: false, code: "unknown_log_key", why: "the log checkpoint is not signed by the pinned Rekor key" };
  return { ok: true, at: new Date(e.integratedTime * 1000).toISOString() };
}

export interface BatchCheck { witnessed: Witnessed[]; pending: string[]; problems: { code: string; detail: string }[] }

/** Every witness of one batch record checked against what is pinned. Witnesses the trust does not cover are not counted. */
export function verifyBatch(b: BatchRecord, trust: WitnessTrust, now?: Date): BatchCheck {
  const out: BatchCheck = { witnessed: [], pending: [], problems: [] };
  const bad = (code: string, detail: string) => out.problems.push({ code, detail: `batch ${b.digest.slice(0, 12)}…: ${detail}` });
  if (b.statement?.schema !== "purser.witness-batch/v1" || !/^[0-9a-f]{64}$/.test(b.statement.root ?? "") || batchDigest(b.statement) !== b.digest) { bad("unknown_batch", "its digest is not its statement's"); return out; }
  // The times that bound a revoked witness's cosignature (revokedCosignatureCounts): only from keys pinned here. Rekor's
  // log key is always pinned; a TSA only when its certificate is (trustedCerts): an unpinned token verifies with the
  // certificate it carries, which anyone can make, dated whenever they like.
  const independent: number[] = [];
  if (b.rekor && trust.rekor) {
    const c = verifyRekorWitness(b.rekor, b.statement, b.digest, trust.rekor);
    if (c.ok) { out.witnessed.push({ kind: "rekor", at: c.at, by: trust.rekor.log.origin }); independent.push(Date.parse(c.at)); }
    else bad(c.code, `Rekor: ${c.why}`);
  }
  if (b.tsa && trust.tsa) {
    const t = verifyTimestampToken(Buffer.from(b.tsa.token, "base64"), Buffer.from(b.digest, "hex"));
    if (!t.ok || !t.genTime || !t.signer) bad("bad_witness", `RFC 3161 time-stamp: ${t.detail}`);
    else if (trust.tsa.trustedCerts && !trust.tsa.trustedCerts.includes(t.signer.certSha256)) bad("unknown_log_key", `RFC 3161 time-stamp: signed by ${t.tsa}, whose certificate is not pinned`);
    else {
      out.witnessed.push({ kind: "tsa", at: t.genTime, by: `${t.tsa}${trust.tsa.trustedCerts ? "" : ` (${TSA_TRUST_NOTE})`}` });
      if (trust.tsa.trustedCerts?.includes(t.signer.certSha256)) independent.push(Date.parse(t.genTime));
    }
  }
  if (b.ots && trust.ots) {
    const v = verifyOts(Buffer.from(b.ots.proof, "base64"), Buffer.from(b.digest, "hex"), trust.ots);
    for (const p of v.problems) bad("bad_witness", `OpenTimestamps: ${p}`);
    if (!v.problems.length) {
      for (const x of v.bitcoin) out.witnessed.push({ kind: "bitcoin", at: x.time, by: `Bitcoin block ${x.height} (${x.block.slice(0, 16)}…)` });
      out.pending.push(...v.pending);
    }
  }
  if (b.headlog && trust.headLog) {
    const h = b.headlog;
    // A revoked witness (src/witness/membership.ts) is checked with the others; its cosignature counts only on the
    // conditions of revokedCosignatureCounts (a later or backdated one is not counted, and is no conflict either: a
    // leaked key can sign anything). A revocation is matched by the key ID, not the name: a witness that kept its name
    // under a new key keeps its new cosignatures. The quorum is counted after that, each witness name once.
    const revoked = trust.headLog.revoked ?? [];
    const quorum = trust.headLog.quorum ?? 1;
    const pinnedTimes = independent.filter(Number.isFinite);
    const c = verifyCosignedCheckpoint(h.checkpoint, trust.headLog.log, [...trust.headLog.witnesses, ...revoked.map((r) => r.vkey)], 0, now, trust.headLog.logPq);
    c.cosigners = c.cosigners.filter((w) => {
      const r = revoked.find((x) => x.vkey.name === w.name && x.vkey.keyId.toString("hex") === w.keyId);
      return !r || revokedCosignatureCounts(w, r.from, pinnedTimes);
    });
    const counted = new Set(c.cosigners.map((w) => w.name)).size;
    if (counted < quorum) c.problems.push(`${counted} of the ${trust.headLog.witnesses.length} pinned witness(es) cosigned it; ${quorum} needed`);
    c.ok = c.problems.length === 0;
    if (!c.ok || !c.checkpoint) bad(c.logSigned ? "bad_witness" : "unknown_log_key", `head log: ${c.problems.join("; ")}`);
    else if (c.checkpoint.size !== h.size || !verifyInclusionPath(leafHashOf(Buffer.from(b.digest, "hex")), h.index, h.size, h.path.map((x) => Buffer.from(x, "hex")), c.checkpoint.root)) bad("bad_witness", "head log: the batch is not at its place in the cosigned tree");
    else for (const w of c.cosigners) out.witnessed.push({ kind: "cosignature", at: new Date(w.time * 1000).toISOString(), by: w.name });
  }
  return out;
}

export type HeadStatus = "witnessed" | "covered_by_later" | "not_witnessed";

export interface HeadVerdict { n: number; checkpoint_id: string; status: HeadStatus; existed_by?: string; witnesses: Witnessed[]; pending: string[] }

export interface WitnessVerifyResult {
  ok: boolean;
  verdict: "witnessed" | "not_witnessed" | "conflict";
  heads: HeadVerdict[];
  problems: { code: string; n?: number; detail: string }[];
}

interface ReceiptInput { salt: string; receipts: HeadReceipt[]; batches: (digest: string) => BatchRecord | null; trust: WitnessTrust; now?: Date }

/** Each receipt against the head the tree has now at its number (`idAt`), and its batch's witnesses checked. */
function checkReceipts(input: ReceiptInput, idAt: (n: number) => string | undefined, size: number, problems: WitnessVerifyResult["problems"], what = "checkpoint") {
  const direct = new Map<number, { witnesses: Witnessed[]; pending: string[] }>();
  const batchCache = new Map<string, BatchCheck>();
  for (const r of input.receipts) {
    const n = r.n;
    if (!Number.isSafeInteger(n) || n < 1 || !/^[0-9a-f]{64}$/.test(r.commitment ?? "") || !/^[0-9a-f]{64}$/.test(r.checkpoint_id ?? "")) { problems.push({ code: "receipt_mismatch", detail: "a receipt that is not one" }); continue; }
    const b = input.batches(r.batch);
    if (!b || b.digest !== r.batch) { problems.push({ code: "unknown_batch", n, detail: `the receipt for ${what} ${n} names batch ${String(r.batch).slice(0, 12)}…, which is not here` }); continue; }
    if (!Array.isArray(r.path) || !verifyInclusion(r.commitment, r.path, b.statement.root)) { problems.push({ code: "receipt_mismatch", n, detail: `the receipt for ${what} ${n} does not lead to its batch's root: it is for another head, or was changed` }); continue; }
    if (!batchCache.has(b.digest)) batchCache.set(b.digest, verifyBatch(b, input.trust, input.now));
    const bc = batchCache.get(b.digest)!;
    for (const p of bc.problems) problems.push({ code: p.code, n, detail: p.detail });
    // The tree against what was published for n.
    const id = idAt(n);
    if (id === undefined) { problems.push({ code: "truncated", n, detail: `a head was published for ${what} ${n}, but the chain ends at ${what} ${size}: it was cut back` }); continue; }
    if (headCommitment(input.salt, n, id) !== r.commitment) {
      const published = headCommitment(input.salt, n, r.checkpoint_id) === r.commitment;
      problems.push(published && r.checkpoint_id !== id
        ? { code: "rewritten", n, detail: `${what} ${n} is ${id.slice(0, 12)}… now, but ${r.checkpoint_id.slice(0, 12)}… was published for it on ${r.published_at}: it was rewritten` }
        : { code: "receipt_mismatch", n, detail: `the receipt's commitment is not ${what} ${n}'s under this source's salt: it is for another head` });
      continue;
    }
    if (bc.problems.length) continue;
    const d = direct.get(n) ?? { witnesses: [], pending: [] };
    d.witnesses.push(...bc.witnessed); d.pending.push(...bc.pending);
    direct.set(n, d);
  }
  return direct;
}

/**
 * One tree head of any log (the generic check, for a log that hands its heads to publishTreeHeads, such as the
 * approver-key transparency log): the receipts for its number checked against it. A receipt for the same number and
 * another root is a conflict (the log was rewritten); none at all is "not witnessed". Receipts for other sizes are left
 * to the log's own consistency proofs.
 */
export function verifyTreeHead(input: ReceiptInput & { n: number; id: string }): WitnessVerifyResult {
  const problems: WitnessVerifyResult["problems"] = [];
  const same = input.receipts.filter((r) => r.n === input.n);
  const direct = checkReceipts({ ...input, receipts: same }, (m) => (m === input.n ? input.id : undefined), input.n, problems, "tree head");
  const d = direct.get(input.n);
  const earliest = d?.witnesses.map((w) => w.at).sort()[0];
  const head: HeadVerdict = earliest
    ? { n: input.n, checkpoint_id: input.id, status: "witnessed", existed_by: earliest, witnesses: d!.witnesses, pending: d!.pending }
    : { n: input.n, checkpoint_id: input.id, status: "not_witnessed", witnesses: [], pending: d?.pending ?? [] };
  if (!earliest) problems.push({ code: "not_witnessed", n: input.n, detail: `tree head ${input.n}: no witness vouches for it yet` });
  const conflict = problems.some((p) => p.code !== "not_witnessed");
  return { ok: problems.length === 0, verdict: conflict ? "conflict" : earliest ? "witnessed" : "not_witnessed", heads: [head], problems };
}

/**
 * The company's chain against its receipts. ok only when the chain verifies, no receipt conflicts with it, every
 * witness proof present verifies, and every head is witnessed (directly, or by a later witnessed head that links to it).
 */
export function verifyWitnessedChain(input: ReceiptInput & { checkpoints: string; trusted: string[] }): WitnessVerifyResult {
  const problems: WitnessVerifyResult["problems"] = [];
  const chain = readChain(input.checkpoints, input.trusted);
  if (chain.problem) problems.push({ code: "chain", detail: chain.problem });
  const direct = checkReceipts(input, (n) => chain.ids[n - 1], chain.ids.length, problems);
  const heads: HeadVerdict[] = [];
  let later: { at: string; witnesses: Witnessed[] } | null = null;
  for (let n = chain.ids.length; n >= 1; n--) {
    const d = direct.get(n);
    const earliest = d?.witnesses.map((w) => w.at).sort()[0];
    if (d && earliest) {
      heads.push({ n, checkpoint_id: chain.ids[n - 1]!, status: "witnessed", existed_by: earliest, witnesses: d.witnesses, pending: d.pending });
      if (!later || earliest < later.at) later = { at: earliest, witnesses: d.witnesses };
    } else if (later) {
      heads.push({ n, checkpoint_id: chain.ids[n - 1]!, status: "covered_by_later", existed_by: later.at, witnesses: [], pending: d?.pending ?? [] });
    } else {
      heads.push({ n, checkpoint_id: chain.ids[n - 1]!, status: "not_witnessed", witnesses: [], pending: d?.pending ?? [] });
    }
  }
  heads.reverse();
  const unwitnessed = heads.filter((h) => h.status === "not_witnessed");
  if (unwitnessed.length) {
    const ns = unwitnessed.map((h) => h.n);
    const pend = unwitnessed.some((h) => h.pending.length) ? " (an OpenTimestamps calendar has promised some of them: a promise is not a proof)" : "";
    problems.push({ code: "not_witnessed", detail: `checkpoint${ns.length > 1 ? "s" : ""} ${ns.length > 3 ? `${ns[0]}–${ns[ns.length - 1]}` : ns.join(", ")}: no witness vouches for ${ns.length > 1 ? "them" : "it"} yet${pend}` });
  }
  const conflict = problems.some((p) => p.code !== "not_witnessed");
  return { ok: problems.length === 0, verdict: conflict ? "conflict" : unwitnessed.length ? "not_witnessed" : "witnessed", heads, problems };
}
