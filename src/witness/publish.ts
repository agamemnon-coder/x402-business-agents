// The tree-head publisher (npm run witness -- publish; docs/security/long-term-evidence.md): on a schedule, the latest
// head of each tree Purser keeps (each company's audit checkpoint chain, src/witness/heads.ts; and any other log that
// hands its head to publishTreeHeads, such as the approver-key transparency log) goes, as a blinded commitment, into one
// batch, and the batch digest goes to witnesses that are not Purser's Cloudflare account:
//   - Sigstore Rekor: a hashedrekord v0.0.1 entry over the batch statement, signed by Purser's transparency key
//     (src/transparency/rekor.ts; Rekor API POST /api/v1/log/entries); kept: the entry, its SET and inclusion proof.
//   - an RFC 3161 time-stamp of the batch digest from a TSA (src/eidas/tsa.ts), beside Rekor: Rekor v2 returns no
//     signed entry timestamp (its log is not a time authority; Sigstore's Rekor v2 announcement and witnesses.now
//     both say time comes from a separate TSA), so the time Purser relies on comes from the TSA's token. A v1 entry's
//     SET still counts where there is one.
//   - OpenTimestamps: the digest stamped by public calendars (src/witness/ots.ts); kept: the .ots proof, upgraded
//     later (npm run witness -- upgrade) to a Bitcoin attestation, with the block headers it names.
//   - cosigning witnesses, a configured and named list with pinned keys (the owner's Windows VPS, a Linux node, a named
//     public witness when one exists; the public witness network's production list is not available yet, so nothing
//     is discovered): the digest is appended to Purser's head log (an RFC 6962 tree), whose checkpoint each witness
//     cosigns (src/witness/tlog.ts, C2SP tlog-witness; witness-server/).
// Every answer is checked offline before it is kept; a run where no witness answered keeps nothing. Each tree then has
// a receipt for its head: the commitment, its path to the batch root, and which batch.
//
// The store (a directory the owner names, never in the repository: the receipts and salts are the companies'):
//   batches/<digest>.json       the batch record (public: nothing in it names a company)
//   headers.json                Bitcoin block headers the OpenTimestamps proofs name (height -> 80-byte header hex)
//   headlog.json                the head log: its leaves and how far each witness has cosigned it
//   sources/<ref>/salt          the source's salt (hex, mode 0600): a company, or a log such as key-transparency
//   sources/<ref>/receipts.jsonl   one receipt per published head

import { sign as cryptoSign, type KeyObject } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProofStep } from "../anchor/merkle.js";
import type { PqSigner } from "../audit/pq.js";
import { verifyTimestampToken } from "../eidas/tsa.js";
import { hashedRekord, keyId, type LogTrust, type RekorClient, type RekorEntry } from "../transparency/rekor.js";
import { batchOf, headCommitment, latestHead, newCompanySalt, statementBytes, WitnessError, type BatchStatement } from "./heads.js";
import { serializeDetached, stamp, type OtsCalendar } from "./ots.js";
import { addCheckpointBody, checkpointText, consistencyProof, inclusionPath, leafHashOf, logPqSignatureLine, logSignatureLine, parseNote, parseVkey, readCheckpointText, treeHash, verifyNoteSig, type Vkey, type WitnessClient } from "./tlog.js";
import { verifyRekorWitness } from "./verify.js";

export const BATCH_RECORD_SCHEMA = "purser.witness-batch-record/v1";
export const RECEIPT_SCHEMA = "purser.witness-receipt/v1";

export interface BatchRecord {
  schema: typeof BATCH_RECORD_SCHEMA;
  published_at: string;
  statement: BatchStatement;
  /** SHA-256 of the statement's canonical JSON: what every witness holds. */
  digest: string;
  rekor?: { url: string; log_id: string; uuid: string; signer_key_id: string; entry: RekorEntry };
  /** An RFC 3161 TimeStampToken over the digest (SHA-256), base64 DER, and the TSA asked. */
  tsa?: { url: string; token: string };
  ots?: { proof: string; calendars: string[] };
  headlog?: { origin: string; index: number; size: number; path: string[]; checkpoint: string };
  /** Witnesses that did not answer this run, by name (never their error bodies). */
  missed: string[];
}

export interface HeadReceipt {
  schema: typeof RECEIPT_SCHEMA;
  /** Whose tree: a company's reference, or a log's (e.g. key-transparency). Private: never in a batch record. */
  source: string;
  /** The head's number: a checkpoint's n, or a tree's size. */
  n: number;
  /** The head's identity: a checkpoint's id, or a tree's root hash (hex). */
  checkpoint_id: string;
  commitment: string;
  batch: string;
  path: ProofStep[];
  published_at: string;
}

/** `pq_from`: the tree size of the first head the log's ML-DSA-87 key signed too; every later one is signed with both. */
export interface HeadLogState { origin: string; leaves: string[]; cosigned: Record<string, number>; pq_from?: number }

/** One configured witness: a name of the owner's choosing, its add-checkpoint prefix, and its pinned vkey. */
export interface WitnessEntry { label: string; url: string; vkey: string }

/** The named witness list (a JSON file, the owner's): every key pinned, nothing discovered. Throws on a bad entry. */
export function readWitnessList(text: string): { label: string; url: string; vkey: Vkey }[] {
  const list = JSON.parse(text) as unknown;
  if (!Array.isArray(list)) throw new WitnessError("the witness list is a JSON array of {label, url, vkey}");
  const out = list.map((w: Partial<WitnessEntry>) => {
    if (typeof w?.label !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(w.label) || typeof w.url !== "string" || !/^https:\/\/[^\s]+$/.test(w.url) || typeof w.vkey !== "string") {
      throw new WitnessError("each witness is {\"label\": \"vps-windows\", \"url\": \"https://.../witness\", \"vkey\": \"<its vkey>\"}");
    }
    return { label: w.label, url: w.url, vkey: parseVkey(w.vkey) };
  });
  if (new Set(out.map((w) => w.vkey.name)).size !== out.length) throw new WitnessError("two witnesses in the list share a cosigner name");
  return out;
}

export interface PublishDeps {
  now: Date;
  rekor?: { client: RekorClient; trust: LogTrust; key: KeyObject; publicKeyPem: string };
  /** An RFC 3161 TSA: returns a TimeStampToken on a SHA-256 digest (src/eidas/tsa.ts requestTimestamp). */
  tsa?: { url: string; stamp: (digest: Buffer) => Promise<Buffer> };
  ots?: { calendars: OtsCalendar[] };
  headLog?: { state: HeadLogState; key: KeyObject; pq?: PqSigner; witnesses: { client: WitnessClient; vkey: Vkey }[] };
}

/** A tree head handed in for publication: whose, its number and identity, and the source's salt. */
export interface TreeHeadInput { source: string; n: number; id: string; salt: string }

export interface CompanyInput { ref: string; salt: string; checkpoints: string; trusted: string[] }

export interface PublishResult { batch: BatchRecord | null; receipts: HeadReceipt[]; skipped: { source: string; why: string }[]; headLog?: HeadLogState }

/** The head log's next checkpoint with the digest appended, signed by the log key, sent to each witness, cosignatures kept. */
async function witnessHeadLog(h: NonNullable<PublishDeps["headLog"]>, digest: string, missed: string[]) {
  const leaves = [...h.state.leaves, digest];
  const hashes = leaves.map((l) => leafHashOf(Buffer.from(l, "hex")));
  const text = checkpointText(h.state.origin, leaves.length, treeHash(hashes));
  // Two keys once, two keys always: a head signed with Ed25519 alone after that would be what a forger of it writes.
  if (h.state.pq_from !== undefined && !h.pq) throw new WitnessError(`the head log is signed with two keys from size ${h.state.pq_from}, and its ML-DSA key is not here (PURSER_HEAD_LOG_PQ_KEY_FILE)`);
  let note = `${text}\n${logSignatureLine(h.state.origin, h.key, text)}${h.pq ? logPqSignatureLine(h.state.origin, h.pq, text) : ""}`;
  const pqFrom = h.state.pq_from ?? (h.pq ? leaves.length : undefined);
  const cosigned = { ...h.state.cosigned };
  const cp = readCheckpointText(text)!;
  for (const w of h.witnesses) {
    try {
      let old = cosigned[w.client.name] ?? 0;
      let res = await w.client.addCheckpoint(addCheckpointBody(old, consistencyProof(old, hashes), note));
      if (res.status === 409 && /^\d+\n$/.test(res.body) && Number(res.body) <= leaves.length) {
        // The witness holds another size than we remembered (tlog-witness: answer with the size it holds): try once more from it.
        old = Number(res.body);
        res = await w.client.addCheckpoint(addCheckpointBody(old, consistencyProof(old, hashes), note));
      }
      const lines = res.status === 200 ? parseNote(`x\n\n${res.body}`)?.sigs ?? [] : [];
      const good = lines.filter((s) => verifyNoteSig(cp, s, w.vkey).ok);
      if (!good.length) { missed.push(`${w.client.name} (HTTP ${res.status})`); continue; }
      note += good.map((s) => s.line).join("");
      cosigned[w.client.name] = leaves.length;
    } catch {
      missed.push(`${w.client.name} (no answer)`);
    }
  }
  const index = leaves.length - 1;
  const took = h.witnesses.filter((w) => cosigned[w.client.name] === leaves.length).length;
  return { took, state: { origin: h.state.origin, leaves, cosigned, ...(pqFrom !== undefined ? { pq_from: pqFrom } : {}) }, record: { origin: h.state.origin, index, size: leaves.length, path: inclusionPath(index, hashes).map((p) => p.toString("hex")), checkpoint: note } };
}

/**
 * Publishes tree heads, whatever tree they come from (the generic entry: companies' checkpoint chains through
 * publishHeads, the approver-key transparency log directly): heads already published left out, one batch, every
 * witness configured. Throws when no witness took the batch.
 */
export async function publishTreeHeads(input: TreeHeadInput[], deps: PublishDeps, already: Set<string> = new Set(), skipped: PublishResult["skipped"] = []): Promise<PublishResult> {
  const heads: (TreeHeadInput & { commitment: string })[] = [];
  for (const h of input) {
    let commitment: string;
    try { commitment = headCommitment(h.salt, h.n, h.id); } catch (e) { skipped.push({ source: h.source, why: (e as Error).message }); continue; }
    if (already.has(commitment)) skipped.push({ source: h.source, why: `head ${h.n} is published already` });
    else if (heads.some((x) => x.commitment === commitment)) skipped.push({ source: h.source, why: `head ${h.n} is in this batch already` });
    else heads.push({ ...h, commitment });
  }
  if (!heads.length) return { batch: null, receipts: [], skipped, headLog: deps.headLog?.state };
  const { statement, digest, paths } = batchOf(heads.map((h) => h.commitment));
  const at = deps.now.toISOString();
  const batch: BatchRecord = { schema: BATCH_RECORD_SCHEMA, published_at: at, statement, digest, missed: [] };
  if (deps.rekor) {
    const r = deps.rekor;
    try {
      const sig = cryptoSign("sha256", statementBytes(statement), r.key).toString("base64");
      const { uuid, entry } = await r.client.createEntry(hashedRekord(digest, sig, r.publicKeyPem));
      const rec = { url: r.client.url, log_id: keyId(r.trust.publicKeyPem), uuid, signer_key_id: keyId(r.publicKeyPem), entry };
      const check = verifyRekorWitness(rec, statement, digest, { purserKeyPem: r.publicKeyPem, log: r.trust });
      if (!check.ok) batch.missed.push(`rekor (its answer does not verify: ${check.why})`);
      else batch.rekor = rec;
    } catch { batch.missed.push("rekor (no answer)"); }
  }
  if (deps.tsa) {
    try {
      const token = await deps.tsa.stamp(Buffer.from(digest, "hex"));
      const c = verifyTimestampToken(token, Buffer.from(digest, "hex"));
      if (c.ok) batch.tsa = { url: deps.tsa.url, token: token.toString("base64") };
      else batch.missed.push(`tsa (its token does not verify: ${c.detail})`);
    } catch { batch.missed.push("tsa (no answer)"); }
  }
  if (deps.ots) {
    try {
      const s = await stamp(Buffer.from(digest, "hex"), deps.ots.calendars);
      batch.ots = { proof: serializeDetached(s.proof).toString("base64"), calendars: s.answered };
      for (const f of s.failed) batch.missed.push(`opentimestamps ${f}`);
    } catch { batch.missed.push("opentimestamps (no calendar answered)"); }
  }
  let headLog = deps.headLog?.state;
  if (deps.headLog) {
    const w = await witnessHeadLog(deps.headLog, digest, batch.missed);
    if (w.took > 0) { batch.headlog = w.record; headLog = w.state; }
    else batch.missed.push("head log (no witness cosigned it)");
  }
  if (!batch.rekor && !batch.tsa && !batch.ots && !batch.headlog) throw new WitnessError(`no witness took the batch (${batch.missed.join("; ")}): nothing is stored`);
  const receipts = heads.map((h): HeadReceipt => ({ schema: RECEIPT_SCHEMA, source: h.source, n: h.n, checkpoint_id: h.id, commitment: h.commitment, batch: digest, path: paths.get(h.commitment)!, published_at: at }));
  return { batch, receipts, skipped, headLog };
}

/**
 * Each company's latest checkpoint head (a company whose chain does not verify is skipped and named, never published),
 * with any other trees' heads (`others`), published together.
 */
export async function publishHeads(companies: CompanyInput[], deps: PublishDeps, already: Set<string> = new Set(), others: TreeHeadInput[] = []): Promise<PublishResult> {
  const heads: TreeHeadInput[] = [];
  const skipped: PublishResult["skipped"] = [];
  for (const c of companies) {
    try {
      const h = latestHead(c.ref, c.checkpoints, c.trusted, c.salt);
      heads.push({ source: c.ref, n: h.n, id: h.checkpoint_id, salt: c.salt });
    } catch (e) { skipped.push({ source: c.ref, why: (e as Error).message }); }
  }
  return publishTreeHeads([...heads, ...others], deps, already, skipped);
}

// ---- the store on disk ----

const REF = /^[A-Za-z0-9_.-]{1,64}$/;
const json = (p: string) => JSON.parse(readFileSync(p, "utf8")) as unknown;

export class WitnessStore {
  constructor(readonly dir: string) {}
  private sourceDir(ref: string) {
    if (!REF.test(ref) || ref.startsWith(".")) throw new WitnessError(`a source reference is 1 to 64 letters, digits, _ . -: ${ref.slice(0, 80)}`);
    return join(this.dir, "sources", ref);
  }
  /** The source's salt, made on first use (mode 0600). */
  salt(ref: string): string {
    const dir = this.sourceDir(ref), p = join(dir, "salt");
    if (existsSync(p)) {
      const s = readFileSync(p, "utf8").trim();
      if (!/^[0-9a-f]{64}$/.test(s)) throw new WitnessError(`${p} is not a salt`);
      return s;
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const s = newCompanySalt();
    writeFileSync(p, `${s}\n`, { mode: 0o600, flag: "wx" });
    chmodSync(p, 0o600);
    return s;
  }
  receipts(ref: string): HeadReceipt[] {
    const p = join(this.sourceDir(ref), "receipts.jsonl");
    return existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as HeadReceipt) : [];
  }
  addReceipt(r: HeadReceipt): void {
    const dir = this.sourceDir(r.source);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "receipts.jsonl"), `${JSON.stringify(r)}\n`, { flag: "a", mode: 0o600 });
  }
  sources(): string[] {
    const d = join(this.dir, "sources");
    return existsSync(d) ? readdirSync(d).filter((x) => REF.test(x)).sort() : [];
  }
  batch(digest: string): BatchRecord | null {
    if (!/^[0-9a-f]{64}$/.test(digest)) return null;
    const p = join(this.dir, "batches", `${digest}.json`);
    return existsSync(p) ? (json(p) as BatchRecord) : null;
  }
  batches(): BatchRecord[] {
    const d = join(this.dir, "batches");
    return existsSync(d) ? readdirSync(d).filter((f) => /^[0-9a-f]{64}\.json$/.test(f)).map((f) => json(join(d, f)) as BatchRecord) : [];
  }
  writeBatch(b: BatchRecord): void {
    mkdirSync(join(this.dir, "batches"), { recursive: true });
    writeFileSync(join(this.dir, "batches", `${b.digest}.json`), `${JSON.stringify(b, null, 2)}\n`);
  }
  headers(): Record<string, string> {
    const p = join(this.dir, "headers.json");
    return existsSync(p) ? (json(p) as Record<string, string>) : {};
  }
  writeHeaders(h: Record<string, string>): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "headers.json"), `${JSON.stringify(h, null, 2)}\n`);
  }
  headLog(origin: string): HeadLogState {
    const p = join(this.dir, "headlog.json");
    if (!existsSync(p)) return { origin, leaves: [], cosigned: {} };
    const s = json(p) as HeadLogState;
    if (s.origin !== origin) throw new WitnessError(`${p} is the log ${s.origin}, not ${origin}`);
    return s;
  }
  writeHeadLog(s: HeadLogState): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "headlog.json"), `${JSON.stringify(s, null, 2)}\n`);
  }
  /** Keeps a run's result: the batch, then each receipt. */
  keep(r: PublishResult): void {
    if (!r.batch) return;
    this.writeBatch(r.batch);
    for (const x of r.receipts) this.addReceipt(x);
    if (r.headLog) this.writeHeadLog(r.headLog);
  }
}
