// Purser's records in a public transparency log (npm run transparency): the anchor head (src/anchor/head.ts), the one
// SHA-256 over the heads of Purser's committed tamper-evident records that an Alta testnet transaction already carries,
// goes into Sigstore's public Rekor log too, so a second, independent party holds a timestamped copy that Purser cannot
// take back or rewrite.
//
// What is logged is a statement: the anchor head and height recomputed from this repo over the parts of the latest
// anchor record (docs/runs/<date>-anchor.json), that record's Alta transaction, and optionally the SHA-256 of committed
// manifests (a compliance-evidence or audit-pack manifest.json). Its canonical JSON (RFC 8785) is the artifact: Rekor
// gets its SHA-256 and an ECDSA P-256 signature over it by the dedicated "Purser transparency" key, as a hashedrekord
// v0.0.1 entry. The entry Rekor returns (uuid, logIndex, integratedTime, SET, inclusion proof and checkpoint) is kept in
// docs/transparency/entries/, and `npm run transparency -- verify` checks it with no network: the statement against the
// repo, the body against the statement and Purser's public key, the SET and the checkpoint against Rekor's public key,
// and the inclusion proof up to the checkpoint's root.
//
// The private key never enters the repo, a record or a log line: it is read from PURSER_TRANSPARENCY_KEY (the PEM) or
// from the file PURSER_TRANSPARENCY_KEY_FILE names (outside the repo, mode 0600), and it must match the committed public
// key before anything is sent. Errors name the variable or the path, never the key.
//
// Post-quantum (4 Dec, ./pqCosign.ts): an entry record also carries an SLH-DSA-SHA2-192s co-signature over the
// statement's digest, by the anchor seal's hash-based key (PURSER_SEAL_SLH_DSA_SEED), so the statement stays Purser's
// after ECDSA breaks. The verifier checks it against the pinned key (docs/transparency/purser-transparency-slh-dsa.pub)
// and reports each entry as post-quantum verified or NOT: an entry without a co-signature, or one it cannot check, is
// never reported as post-quantum verified, and a forged co-signature fails the entry.
//
// Hybrid (4 Dec, ./hybridCosign.ts): an entry record also carries an Ed25519 + ML-DSA-87 co-signature over the same
// digest by the owner's hybrid transparency key (PURSER_TRANSPARENCY_HYBRID_KEY), pinned in
// docs/transparency/purser-transparency-hybrid.pub.json. Rekor's own entry stays ECDSA P-256 (its format takes no
// post-quantum signature). An entry is post-quantum verified when either co-signature verifies; a forged one of either
// fails it; entries made before carry neither and still verify classically, reported as NOT post-quantum verified.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { latestRecordFile, readRecord, type AnchorRecord } from "../anchor/anchor.js";
import { ANCHOR_SCHEMA, computeAnchorHead, type AnchorSource } from "../anchor/head.js";
import { checkHybridCosignature, hybridCosign, hybridPublicOf, type HybridCosignature, type HybridKey, type HybridPublicKey } from "./hybridCosign.js";
import { checkCosignature, cosignStatement, type PqCheck, type PqCosignature } from "./pqCosign.js";
import { hashedRekord, keyId, leafHash, parseCheckpoint, readBody, rootFromInclusion, spkiDer, verifyCheckpoint, verifySet, type LogTrust, type RekorClient, type RekorEntry } from "./rekor.js";

export const STATEMENT_SCHEMA = "purser.transparency/v1";
export const ENTRY_SCHEMA = "purser.transparency-entry/v1";
export const TRANSPARENCY_DIR = "docs/transparency";
export const ENTRIES_DIR = `${TRANSPARENCY_DIR}/entries`;
/** Purser's transparency public key (ECDSA P-256), committed; its private half is never in the repo. */
export const PURSER_KEY_FILE = `${TRANSPARENCY_DIR}/purser-transparency.pub`;
/** Rekor's production public key, committed with its source (docs/transparency/README.md). */
export const REKOR_KEY_FILE = `${TRANSPARENCY_DIR}/rekor.sigstore.dev.pub`;
export const VERIFY_COMMAND = "npm run transparency -- verify";
/** The environment: the private key's PEM, or the path of a 0600 file outside the repo that holds it. */
export const KEY_ENV = "PURSER_TRANSPARENCY_KEY";
export const KEY_FILE_ENV = "PURSER_TRANSPARENCY_KEY_FILE";

export interface Statement {
  schema: typeof STATEMENT_SCHEMA;
  anchor: { schema: typeof ANCHOR_SCHEMA; record: string; head: string; height: number; network: string; chain_id: number; tx: string };
  manifests: { file: string; sha256: string }[];
}

export interface EntryRecord {
  schema: typeof ENTRY_SCHEMA;
  published_at: string;
  log: { url: string; origin: string; log_id: string; public_key: string };
  signer: { key_id: string; public_key: string; algorithm: "ECDSA P-256 SHA-256" };
  statement: Statement;
  artifact_sha256: string;
  uuid: string;
  entry: RekorEntry;
  check: string;
  /** The post-quantum co-signature (./pqCosign.ts), beside the Rekor entry; absent on entries made before 4 Dec. */
  pq_cosignature?: PqCosignature;
  /** The hybrid co-signature, Ed25519 + ML-DSA (./hybridCosign.ts); absent on entries made before 4 Dec. */
  hybrid_cosignature?: HybridCosignature;
}

export class TransparencyError extends Error {}

const sha256Hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const posix = (p: string) => p.split(sep).join("/");

/** The statement's bytes, the artifact Rekor gets the digest of: its canonical JSON (RFC 8785). */
export function artifactOf(s: Statement): Buffer {
  return Buffer.from(jcs(s as unknown as Json), "utf8");
}

/** A committed file under docs/, by its path from the repo root: nothing outside, no "..". */
function repoFile(root: string, file: string): string {
  if (!/^docs\/[\w./-]+$/.test(file) || file.split("/").includes("..")) throw new TransparencyError(`${file}: a manifest is a file under docs/, named from the repo root`);
  const p = join(root, file);
  if (!existsSync(p)) throw new TransparencyError(`${file}: no such file`);
  return p;
}

/**
 * The statement from the repo: the anchor head recomputed over the anchor record's own parts, which must equal the head
 * the record (and its Alta transaction) carries, and the SHA-256 of each manifest named.
 */
export function statementFromRepo(root: string, o: { record?: string; manifests?: string[] } = {}): Statement {
  const recordPath = o.record ? join(root, o.record) : latestRecordFile(root);
  if (!recordPath || !existsSync(recordPath)) throw new TransparencyError("no anchor record (docs/runs/<date>-anchor.json): run `npm run anchor -- --live` first");
  const rec: AnchorRecord = readRecord(recordPath);
  const sources: AnchorSource[] = rec.parts.map(({ name, file, kind }) => ({ name, file, kind }));
  const head = computeAnchorHead(root, sources);
  if (head.head !== rec.head || head.height !== rec.height) throw new TransparencyError(`the repo's anchor head ${head.head} is not the one anchored (${rec.head}): anchor it first`);
  return {
    schema: STATEMENT_SCHEMA,
    anchor: { schema: ANCHOR_SCHEMA, record: posix(relative(root, recordPath)), head: head.head, height: head.height, network: rec.network, chain_id: rec.chain_id, tx: rec.tx },
    manifests: (o.manifests ?? []).map((file) => ({ file, sha256: sha256Hex(readFileSync(repoFile(root, file))) })),
  };
}

/** The committed public key (PEM) of Purser's transparency key. */
export const readPurserKey = (root: string) => readFileSync(join(root, PURSER_KEY_FILE), "utf8");
/**
 * Retired transparency keys (14 Dec 2026, the first rotation): the public half of each key Purser used before, kept so the
 * entries it logged still verify. One file per key, `<RETIRED_KEY_DIR>/purser-transparency-<YYYY-MM-DD>.pub`, the day it
 * was retired. A retired key verifies only an entry the log integrated before that day (the integrated time is in the
 * log's signed entry timestamp, which verifyEntry checks with the log's key); anything later is checked against the
 * current key, so a leaked retired key can sign nothing that verifies.
 */
export const RETIRED_KEY_DIR = `${TRANSPARENCY_DIR}/retired`;
export function retiredPurserKeys(root: string): { pem: string; retired: string }[] {
  const dir = join(root, RETIRED_KEY_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((f) => { const m = /^purser-transparency-(\d{4}-\d{2}-\d{2})\.pub$/.exec(f); return m ? [{ pem: readFileSync(join(dir, f), "utf8"), retired: m[1]! }] : []; });
}
/** The Purser key an entry is checked against: the retired key that logged it before its retirement, else the current one. */
export function purserKeyFor(root: string, r: EntryRecord): string {
  const current = readPurserKey(root);
  const body = readBody(r.entry?.body ?? "");
  if (!body) return current;
  let k: Buffer;
  try { k = spkiDer(Buffer.from(body.spec.signature.publicKey.content, "base64").toString("utf8")); } catch { return current; }
  for (const x of retiredPurserKeys(root)) {
    let rk: Buffer;
    try { rk = spkiDer(x.pem); } catch { continue; }
    if (k.equals(rk) && Number(r.entry?.integratedTime) * 1000 < Date.parse(`${x.retired}T00:00:00Z`)) return x.pem;
  }
  return current;
}
/** The committed Rekor key and its origin. */
export const rekorTrust = (root: string, origin = "rekor.sigstore.dev"): LogTrust => ({ publicKeyPem: readFileSync(join(root, REKOR_KEY_FILE), "utf8"), origin });

/** Whether a path lies inside a directory (both resolved through links). */
function inside(dir: string, p: string): boolean {
  const rel = relative(realpathSync(dir), realpathSync(p));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The signing key, from PURSER_TRANSPARENCY_KEY or the file PURSER_TRANSPARENCY_KEY_FILE names: an ECDSA P-256 private
 * key whose public half is the committed one. A file must sit outside the repo and be readable by its owner only (0600; on POSIX, since Windows has no file modes).
 * Every error names the variable or the path; none quotes the key.
 */
export function loadSigner(root: string, env: Record<string, string | undefined> = process.env): KeyObject {
  let pem: string, from: string;
  if (env[KEY_ENV]) { pem = env[KEY_ENV]!; from = KEY_ENV; }
  else if (env[KEY_FILE_ENV]) {
    const file = resolve(env[KEY_FILE_ENV]!);
    from = file;
    if (!existsSync(file)) throw new TransparencyError(`no key file at ${file}`);
    if (inside(root, file)) throw new TransparencyError(`${file} is inside the repository: keep the key file outside it`);
    if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) /* Windows has no POSIX modes (ACLs are not read here), as for the other key files */ throw new TransparencyError(`${file} is readable by others: chmod 600 it`);
    pem = readFileSync(file, "utf8");
  } else throw new TransparencyError(`no key: set ${KEY_ENV} or ${KEY_FILE_ENV} (docs/security/key-management.md)`);
  let key: KeyObject;
  try { key = createPrivateKey(pem); } catch { throw new TransparencyError(`${from} holds no private key`); }
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new TransparencyError(`${from} is not an ECDSA P-256 key`);
  const pub = createPublicKey(key).export({ type: "spki", format: "der" });
  if (!pub.equals(spkiDer(readPurserKey(root)))) throw new TransparencyError(`${from} is not the key whose public half is ${PURSER_KEY_FILE}`);
  return key;
}

/** The hashedrekord entry for a statement, signed by the key: what is sent to the log. */
export function proposeEntry(s: Statement, key: KeyObject, publicKeyPem: string) {
  const artifact = artifactOf(s);
  const sig = cryptoSign("sha256", artifact, key).toString("base64");
  return { artifactSha256: sha256Hex(artifact), body: hashedRekord(sha256Hex(artifact), sig, publicKeyPem) };
}

export interface Line { ok: boolean; what: string; detail: string }
/**
 * match: the classical checks (and each co-signature, when there is one, verifies). pq: whether it is post-quantum
 * verified (either co-signature); slh and hybrid: each co-signature's own check.
 */
export interface EntryCheck { match: boolean; lines: Line[]; pq: PqCheck; slh: PqCheck; hybrid: PqCheck }
/**
 * What a verifier pins: Purser's ECDSA key, the log's key, the SLH-DSA co-signing key and the hybrid key (null or absent:
 * none committed).
 */
export interface EntryTrust { purserKeyPem: string; log: LogTrust; pqPublicKey?: string | null; hybridKey?: HybridPublicKey | null }

/**
 * The offline check of one entry record. `root` set: the statement is recomputed from the repo first. Then the body
 * against the statement and Purser's key, the SET and the checkpoint against the log's key, the inclusion proof up to
 * the checkpoint's root. No network.
 */
export function verifyEntry(r: EntryRecord, trust: EntryTrust, root?: string, o: { requirePq?: boolean } = {}): EntryCheck {
  const lines: Line[] = [];
  const add = (ok: boolean, what: string, detail: string) => lines.push({ ok, what, detail });
  const s = r.statement;
  if (root) {
    try {
      const now = statementFromRepo(root, { record: s.anchor.record, manifests: s.manifests.map((m) => m.file) });
      add(now.anchor.head === s.anchor.head && now.anchor.height === s.anchor.height, "anchor head", `recomputed from the repo: ${now.anchor.head}, height ${now.anchor.height}`);
      add(now.anchor.tx === s.anchor.tx && now.anchor.chain_id === s.anchor.chain_id, "Alta transaction", `${s.anchor.tx} on chain id ${s.anchor.chain_id} (${s.anchor.record})`);
      for (const m of s.manifests) {
        const n = now.manifests.find((x) => x.file === m.file);
        add(n?.sha256 === m.sha256, `manifest ${m.file}`, `sha256 ${n?.sha256 ?? "missing"}`);
      }
    } catch (e) { add(false, "repo", (e as Error).message); }
  }
  const artifact = artifactOf(s), digest = sha256Hex(artifact);
  add(digest === r.artifact_sha256, "statement digest", digest);
  // The post-quantum co-signature: over this statement's digest, paired with the pinned ECDSA key, by the pinned SLH-DSA key.
  const slh = checkCosignature(r.pq_cosignature, { statementSha256: digest, classicalKeyId: keyId(trust.purserKeyPem) }, trust.pqPublicKey ?? null);
  if (slh.status === "verified" || slh.status === "invalid") add(slh.verified, "post-quantum co-signature", slh.detail);
  // The hybrid co-signature: over the same digest, paired with the same ECDSA key, by the pinned hybrid key, both halves.
  const hybrid = checkHybridCosignature(r.hybrid_cosignature, { statementSha256: digest, classicalKeyId: keyId(trust.purserKeyPem) }, trust.hybridKey ?? null);
  if (hybrid.status === "verified" || hybrid.status === "invalid") add(hybrid.verified, "hybrid co-signature", hybrid.detail);
  const pq: PqCheck = slh.verified ? slh : hybrid.verified ? hybrid : slh.status === "missing" ? hybrid : slh;
  const done = (): EntryCheck => ({ match: lines.every((l) => l.ok) && (!o.requirePq || pq.verified), lines, pq, slh, hybrid });
  const body = readBody(r.entry?.body ?? "");
  if (!body) { add(false, "entry body", "not a hashedrekord v0.0.1 entry"); return done(); }
  add(body.spec.data.hash.value === digest, "entry hash", `the log holds sha256 ${body.spec.data.hash.value}`);
  let bodyKey: Buffer | null = null;
  try { bodyKey = spkiDer(Buffer.from(body.spec.signature.publicKey.content, "base64").toString("utf8")); } catch { /* not a key */ }
  const purser = spkiDer(trust.purserKeyPem);
  add(!!bodyKey && bodyKey.equals(purser), "entry key", `Purser's transparency key ${keyId(trust.purserKeyPem).slice(0, 16)}…`);
  let sigOk = false;
  try { sigOk = cryptoVerify("sha256", artifact, createPublicKey(trust.purserKeyPem), Buffer.from(body.spec.signature.content, "base64")); } catch { /* bad signature */ }
  add(sigOk, "entry signature", "ECDSA P-256 over the statement by Purser's key");
  const logId = keyId(trust.log.publicKeyPem);
  add(r.entry.logID === logId, "log id", `${r.entry.logID}${r.entry.logID === logId ? "" : `, the trusted key is ${logId}`}`);
  add(verifySet(r.entry, trust.log), "signed entry timestamp", `log index ${r.entry.logIndex}, integrated ${new Date(r.entry.integratedTime * 1000).toISOString()}`);
  const leaf = leafHash(r.entry.body);
  add(r.uuid.endsWith(leaf) && r.uuid.length >= 64, "entry uuid", `ends with the leaf hash ${leaf.slice(0, 16)}…`);
  const p = r.entry.verification?.inclusionProof;
  if (!p) { add(false, "inclusion proof", "none recorded"); return done(); }
  const root2 = rootFromInclusion(leaf, p.logIndex, p.treeSize, p.hashes ?? []);
  add(!!root2 && root2 === p.rootHash, "inclusion proof", `leaf ${p.logIndex} of ${p.treeSize} hashes up to root ${p.rootHash.slice(0, 16)}…`);
  const cp = parseCheckpoint(p.checkpoint ?? "");
  add(!!cp && cp.rootHash === p.rootHash && cp.treeSize === p.treeSize, "checkpoint", cp ? `${cp.origin}, size ${cp.treeSize}` : "malformed");
  add(!!cp && verifyCheckpoint(cp, trust.log), "checkpoint signature", `signed by ${trust.log.origin}`);
  return done();
}

/**
 * Publishes the statement: signs it, sends the entry to the log, checks what comes back offline with the log's key, and
 * returns the record (not yet written). Refuses an answer that does not verify.
 */
export async function publish(root: string, key: KeyObject, client: RekorClient, trust: LogTrust, o: { manifests?: string[]; now?: Date; purserKeyPem?: string; pqKey?: { secretKey: Uint8Array; publicKey: Uint8Array }; hybridKey?: HybridKey } = {}): Promise<EntryRecord> {
  const statement = statementFromRepo(root, { manifests: o.manifests });
  const purserKeyPem = o.purserKeyPem ?? readPurserKey(root);
  const { artifactSha256, body } = proposeEntry(statement, key, purserKeyPem);
  // Co-signed before anything is sent, so a co-signing failure sends nothing.
  const pq_cosignature = o.pqKey ? cosignStatement(artifactSha256, keyId(purserKeyPem), o.pqKey, o.now) : undefined;
  const hybrid_cosignature = o.hybridKey ? hybridCosign(artifactSha256, keyId(purserKeyPem), o.hybridKey, o.now) : undefined;
  const { uuid, entry } = await client.createEntry(body);
  const record: EntryRecord = {
    schema: ENTRY_SCHEMA, published_at: (o.now ?? new Date()).toISOString(),
    log: { url: client.url, origin: trust.origin, log_id: keyId(trust.publicKeyPem), public_key: REKOR_KEY_FILE },
    signer: { key_id: keyId(purserKeyPem), public_key: PURSER_KEY_FILE, algorithm: "ECDSA P-256 SHA-256" },
    statement, artifact_sha256: artifactSha256, uuid, entry, check: VERIFY_COMMAND, ...(pq_cosignature ? { pq_cosignature } : {}), ...(hybrid_cosignature ? { hybrid_cosignature } : {}),
  };
  const pqPublicKey = o.pqKey ? Buffer.from(o.pqKey.publicKey).toString("base64url") : null;
  const hybridKey = o.hybridKey ? hybridPublicOf(o.hybridKey) : null;
  const c = verifyEntry(record, { purserKeyPem, log: trust, pqPublicKey, hybridKey }, root, { requirePq: !!o.pqKey || !!o.hybridKey });
  if (o.pqKey && !c.slh.verified) throw new TransparencyError(`the SLH-DSA co-signature does not verify: ${c.slh.detail}`);
  if (o.hybridKey && !c.hybrid.verified) throw new TransparencyError(`the hybrid co-signature does not verify: ${c.hybrid.detail}`);
  if (!c.match) throw new TransparencyError(`the log's answer does not verify: ${c.lines.filter((l) => !l.ok).map((l) => l.what).join(", ")}`);
  return record;
}

/** Writes docs/transparency/entries/<date>-rekor-<logIndex>.json; returns its path. */
export function writeEntry(root: string, r: EntryRecord): string {
  const file = join(root, ENTRIES_DIR, `${r.published_at.slice(0, 10)}-rekor-${r.entry.logIndex}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
  return file;
}

/** Every committed entry record, oldest first. */
export function entryFiles(root: string): string[] {
  const dir = join(root, ENTRIES_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}-rekor-\d+\.json$/.test(f)).sort().map((f) => join(dir, f));
}

/**
 * A new transparency key (`npm run transparency -- keygen --out <file>`): the private key written to `out` (outside the
 * repo, mode 0600, never over an existing file), its public half to docs/transparency/purser-transparency.pub (only with
 * `replace` when one is there: rotating the key is a decision, docs/security/key-management.md). Returns the key id.
 */
export function generateKeyFile(root: string, out: string, o: { replace?: boolean; now?: Date } = {}): string {
  const file = resolve(out);
  if (existsSync(file)) throw new TransparencyError(`${file} exists: not overwritten`);
  mkdirSync(dirname(file), { recursive: true });
  if (inside(root, dirname(file))) throw new TransparencyError(`${file} is inside the repository: keep the key file outside it`);
  const pubFile = join(root, PURSER_KEY_FILE);
  if (existsSync(pubFile) && !o.replace) throw new TransparencyError(`${PURSER_KEY_FILE} exists: pass --replace to rotate the key`);
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  // A rotation keeps the old public half as a retired key (dated today, UTC), so the entries it logged still verify.
  if (existsSync(pubFile)) {
    const day = (o.now ?? new Date()).toISOString().slice(0, 10);
    const retired = join(root, RETIRED_KEY_DIR, `purser-transparency-${day}.pub`);
    mkdirSync(dirname(retired), { recursive: true });
    writeFileSync(retired, readFileSync(pubFile, "utf8"), { flag: "wx" });
  }
  mkdirSync(dirname(pubFile), { recursive: true });
  writeFileSync(pubFile, pem);
  return keyId(pem);
}

export function readEntry(file: string): EntryRecord {
  const r = JSON.parse(readFileSync(file, "utf8")) as EntryRecord;
  if (r.schema !== ENTRY_SCHEMA || r.statement?.schema !== STATEMENT_SCHEMA || typeof r.entry?.body !== "string") throw new TransparencyError(`${file} is not a transparency entry record`);
  return r;
}
