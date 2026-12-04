// The client's check (docs/security/code-transparency.md, "The verifier's contract"): before a passkey or a TPM key
// signs anything a page asked for, the client checks that every script the page loaded is in the deploy's signed code
// manifest, that the manifest is in the public log, and that it is not an older one than the log's newest. On any
// mismatch it refuses to sign (assertSafeToSign).
//
// Used by the Purser PQ Authenticator extension and by the TPM key host; no Node import: WebCrypto for SHA-256, SHA-384,
// Ed25519 and ECDSA P-256 (a browser since Chrome 137, Firefox 129 and Safari 17 for Ed25519; Workers; Node 22), and
// @noble/post-quantum for ML-DSA-65 (pure JavaScript), the same in a browser, an extension, a Worker and Node. Everything is a pure function of its inputs and the pinned keys: the
// caller fetches the record (the site's /.well-known/purser-code-manifest.json, or the log), the newer records it knows
// of, and the page's scripts; this module never fetches.
//
// What is checked, in order (each failure is one refusal reason):
// 1. malformed: the record is a code log entry of the expected shape.
// 2. bad_signature: the manifest's Ed25519 AND ML-DSA-65 signatures verify under the pinned code transparency key
//    (both must; one alone is refused).
// 3. not_in_log: the log entry holds SHA-256 of exactly this signed manifest, under Purser's pinned log-submission key,
//    with the log's signed entry timestamp, an inclusion proof up to a checkpoint the log signed.
// 4. not_witnessed (only when asked): a witness cosigned that checkpoint (the hand-off in WitnessPort).
// 5. wrong_origin: the manifest is for the origin the page came from.
// 6. rolled_back / equivocation: no valid record the caller knows (from the log, or its own high-water mark) is newer
//    for this origin, and none has the same sequence with other contents.
// 7. script_mismatch: every script the page loaded is listed: an inline one by the SHA-384 of its text, one from a
//    URL by its path and the SHA-384 of its bytes; a script from another origin is never listed.

import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  canonicalJson, CODE_PQ_CONTEXT, CODE_SIG_SCHEME, fromB64, fromB64u, fromHex, isSha384B64, LOG_RECORD_SCHEMA, MANIFEST_SCHEMA, manifestMessage,
  pageCovers, SIGNED_SCHEMA, signedArtifact, toB64, toHex, utf8, type CodeLogRecord, type CodeManifest, type ManifestPage,
} from "./manifest.js";

/** The keys a client pins (shipped with the extension and the key host; committed in docs/transparency/code/). */
export interface CodeTrust {
  /** The code transparency key: Ed25519 (32 bytes) and ML-DSA-65 (1952 bytes) raw public keys, base64url. */
  codeKey: { ed25519: string; ml_dsa_65: string };
  /** Purser's log-submission key (docs/transparency/purser-transparency.pub, ECDSA P-256), PEM. */
  logSignerPem: string;
  /** The transparency log: its public key (PEM, ECDSA P-256) and the origin its checkpoints carry. */
  log: { publicKeyPem: string; origin: string };
}

/** A checkpoint handed to a witness (a signed note; https://github.com/transparency-dev/formats/blob/main/log/README.md). */
export interface WitnessCheckpoint { origin: string; treeSize: number; rootHash: string; note: string }
/**
 * The witness hand-off: given the checkpoint a record's inclusion proof ends in, says whether a witness the client
 * trusts cosigned it (saw the same tree, so the log did not show this client a fork). No witness runs on this base
 * yet: a client passes one when it has one, and with requireWitness a record no witness cosigned is refused.
 */
export interface WitnessPort { cosigned(cp: WitnessCheckpoint): Promise<"cosigned" | "not_cosigned" | "unavailable"> }

/** A script the page loaded: its src (null inline) and either its SHA-384 (base64) or its content to hash here. */
export interface LoadedScript { src: string | null; sha384?: string; content?: string | Uint8Array }

export type RefusalReason = "malformed" | "bad_signature" | "not_in_log" | "not_witnessed" | "wrong_origin" | "rolled_back" | "equivocation" | "script_mismatch";

export interface ScriptMismatch { src: string | null; got: string; expected: string | null; why: string }

export type Verdict =
  | { ok: true; target: string; origin: string; sequence: number; commit: string; manifest_sha256: string; log_index: number; scripts_checked: number }
  | { ok: false; reason: RefusalReason; details: string[]; mismatches?: ScriptMismatch[] };

export interface VerifyOptions {
  /** The record to check: the site's /.well-known/purser-code-manifest.json, or one read from the log. */
  record: unknown;
  trust: CodeTrust;
  /** The page's path ("/approve/P-0001"): its scripts must be the ones the manifest lists for that page. */
  page?: string;
  /** Other records the client knows (from the log, an earlier visit): a valid newer one for this origin refuses this one. */
  logView?: unknown[];
  /** The highest sequence this client accepted before for this origin. */
  highWater?: number;
  witness?: WitnessPort;
  requireWitness?: boolean;
}

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("no WebCrypto here (crypto.subtle)");
  return s;
};
const digest = async (alg: "SHA-256" | "SHA-384", data: Uint8Array): Promise<Uint8Array> => new Uint8Array(await subtle().digest(alg, data as BufferSource));
export const sha256Hex = async (data: Uint8Array): Promise<string> => toHex(await digest("SHA-256", data));
/** SHA-384 of the bytes (a string as UTF-8), base64: what an integrity attribute and a manifest carry. */
export const sha384B64 = async (data: Uint8Array | string): Promise<string> => toB64(await digest("SHA-384", typeof data === "string" ? utf8(data) : data));
/** A key's id: the first 16 hex of SHA-256 of its raw bytes (src/audit/pq.ts pqKeyIdOf; an Ed25519 key's id the same way). */
export const rawKeyId = async (raw: Uint8Array): Promise<string> => (await sha256Hex(raw)).slice(0, 16);

// --- shapes -------------------------------------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const HEX40 = /^[0-9a-f]{40}$/, HEX64 = /^[0-9a-f]{64}$/, B64U = /^[A-Za-z0-9_-]+$/;

/** What is wrong with a manifest's shape, or []. */
export function manifestShapeProblems(m: unknown): string[] {
  const p: string[] = [];
  if (!isObj(m)) return ["the manifest is not an object"];
  if (m.schema !== MANIFEST_SCHEMA) p.push(`schema is not ${MANIFEST_SCHEMA}`);
  if (m.sig_scheme !== CODE_SIG_SCHEME) p.push(`sig_scheme is not ${CODE_SIG_SCHEME}`);
  if (!isStr(m.target) || !m.target) p.push("no target");
  if (!isStr(m.origin) || !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/.test(m.origin)) p.push("origin is not https://host");
  if (!isInt(m.sequence) || m.sequence <= 0) p.push("sequence is not a positive integer");
  const g = m.git;
  if (!isObj(g) || !isStr(g.commit) || !HEX40.test(g.commit) || g.ref !== "refs/heads/main") p.push("git is not a full commit on refs/heads/main");
  const b = m.build;
  if (!isObj(b) || !isInt(b.source_date_epoch) || !isObj(b.toolchain) || !isObj(b.reproducible) || !isStr(b.bundle_sha256) || !HEX64.test(b.bundle_sha256)) p.push("build is malformed");
  if (m.provenance !== null && !(isObj(m.provenance) && isStr(m.provenance.digest))) p.push("provenance is malformed");
  if (!Array.isArray(m.files) || !m.files.every((f) => isObj(f) && isStr(f.path) && (f.route === null || (isStr(f.route) && f.route.startsWith("/"))) && isSha384B64(f.sha384) && isInt(f.size) && f.size >= 0)) p.push("files are malformed");
  if (!Array.isArray(m.pages) || !m.pages.every((pg) => isObj(pg) && isStr(pg.path) && pg.path.startsWith("/") && Array.isArray(pg.scripts) && pg.scripts.every((s) => isObj(s) && (s.src === null || (isStr(s.src) && s.src.startsWith("/"))) && isSha384B64(s.sha384)))) p.push("pages are malformed");
  return p;
}

function recordShapeProblems(r: unknown): string[] {
  if (!isObj(r)) return ["the record is not an object"];
  if (r.schema !== LOG_RECORD_SCHEMA) return [`schema is not ${LOG_RECORD_SCHEMA}`];
  const s = r.signed;
  if (!isObj(s) || s.schema !== SIGNED_SCHEMA) return [`signed is not a ${SIGNED_SCHEMA}`];
  const sig = s.signature;
  if (!isObj(sig) || !isObj(sig.ed25519) || !isObj(sig.ml_dsa_65) || !isStr(sig.ed25519.sig) || !isStr(sig.ml_dsa_65.sig) || !B64U.test(sig.ed25519.sig) || !B64U.test(sig.ml_dsa_65.sig)) return ["the signature is malformed"];
  const e = r.entry;
  if (!isObj(e) || !isStr(e.body) || !isInt(e.integratedTime) || !isStr(e.logID) || !isInt(e.logIndex) || !isObj(e.verification)) return ["the log entry is malformed"];
  if (!isStr(r.uuid) || !isStr(r.artifact_sha256)) return ["the record names no log entry"];
  return manifestShapeProblems(s.manifest);
}

// --- signatures ---------------------------------------------------------------------------------------------------------

/** The raw P-256 point (65 bytes) of a PEM SubjectPublicKeyInfo; throws on anything else. */
export function p256FromPem(pem: string): Uint8Array {
  const der = fromB64(pem.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s+/g, ""));
  const prefix = "3059301306072a8648ce3d020106082a8648ce3d030107034200";
  if (der.length !== 91 || toHex(der.subarray(0, 26)) !== prefix) throw new Error("not an ECDSA P-256 public key");
  return der.subarray(26);
}
/** SHA-256 (hex) of a PEM key's DER: Rekor's log id and Purser's key id for a P-256 key (src/transparency/rekor.ts keyId). */
const pemKeyId = async (pem: string) => sha256Hex(fromB64(pem.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s+/g, "")));

/** An ECDSA signature in DER (what Rekor and X.509 write) as WebCrypto's r || s (32 bytes each); null when not strict DER. */
export function derToP1363(der: Uint8Array): Uint8Array | null {
  if (der.length < 8 || der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  const out = new Uint8Array(64);
  let i = 2;
  for (const at of [0, 32]) {
    if (der[i] !== 0x02) return null;
    const len = der[i + 1]!;
    if (len < 1 || len > 33 || i + 2 + len > der.length) return null;
    let v = der.subarray(i + 2, i + 2 + len);
    if (v.length > 1 && v[0] === 0 && (v[1]! & 0x80) === 0) return null; // not minimal
    if ((v[0]! & 0x80) !== 0) return null; // negative
    if (v[0] === 0) v = v.subarray(1);
    if (v.length > 32) return null;
    out.set(v, at + 32 - v.length);
    i += 2 + len;
  }
  return i === der.length ? out : null;
}

const ecdsaOk = async (pub: Uint8Array, data: Uint8Array, derSig: Uint8Array): Promise<boolean> => {
  const raw = derToP1363(derSig);
  if (!raw) return false;
  try {
    const key = await subtle().importKey("raw", pub as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, key, raw as BufferSource, data as BufferSource);
  } catch { return false; }
};

const ed25519Ok = async (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array): Promise<boolean> => {
  if (sig.length !== 64) return false;
  try {
    const key = await subtle().importKey("raw", pub as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await subtle().verify({ name: "Ed25519" }, key, sig as BufferSource, msg as BufferSource);
  } catch { return false; }
};

/** The signature checks of a signed manifest: both halves under the pinned keys. Problems, or []. */
export async function signatureProblems(s: { manifest: CodeManifest; signature: { ed25519: { key_id: string; sig: string }; ml_dsa_65: { key_id: string; sig: string } } }, key: CodeTrust["codeKey"]): Promise<string[]> {
  const p: string[] = [];
  let edPub: Uint8Array, pqPub: Uint8Array;
  try { edPub = fromB64u(key.ed25519); pqPub = fromB64u(key.ml_dsa_65); } catch { return ["the pinned code key is not base64url"]; }
  if (edPub.length !== 32 || pqPub.length !== 1952) return ["the pinned code key is not an Ed25519 and an ML-DSA-65 public key"];
  const msg = manifestMessage(s.manifest);
  if (s.signature.ed25519.key_id !== (await rawKeyId(edPub))) p.push("the Ed25519 signature names another key than the pinned one");
  if (s.signature.ml_dsa_65.key_id !== (await rawKeyId(pqPub))) p.push("the ML-DSA-65 signature names another key than the pinned one");
  let edOk = false, pqOk = false;
  try { edOk = await ed25519Ok(edPub, msg, fromB64u(s.signature.ed25519.sig)); } catch { /* malformed */ }
  try { pqOk = ml_dsa65.verify(fromB64u(s.signature.ml_dsa_65.sig), msg, pqPub, { context: utf8(CODE_PQ_CONTEXT) }); } catch { /* malformed */ }
  if (!edOk) p.push("the Ed25519 signature does not verify over the manifest");
  if (!pqOk) p.push("the ML-DSA-65 signature does not verify over the manifest");
  return p;
}

// --- the log ------------------------------------------------------------------------------------------------------------

const leafHash = async (body: Uint8Array) => digest("SHA-256", new Uint8Array([0, ...body]));
const nodeHash = async (l: Uint8Array, r: Uint8Array) => digest("SHA-256", new Uint8Array([1, ...l, ...r]));

/** RFC 9162 2.1.3.2: the root an inclusion proof leads to from a leaf (hex), or null (src/transparency/rekor.ts rootFromInclusion). */
export async function rootFromInclusion(leafHex: string, index: number, treeSize: number, hashes: string[]): Promise<string | null> {
  if (!HEX64.test(leafHex) || !isInt(index) || !isInt(treeSize) || index < 0 || index >= treeSize || !hashes.every((h) => HEX64.test(h))) return null;
  let fn = BigInt(index), sn = BigInt(treeSize - 1), r = fromHex(leafHex);
  for (const h of hashes) {
    const p = fromHex(h);
    if (sn === 0n) return null;
    if ((fn & 1n) === 1n || fn === sn) {
      r = await nodeHash(p, r);
      if ((fn & 1n) === 0n) while ((fn & 1n) === 0n && fn !== 0n) { fn >>= 1n; sn >>= 1n; }
    } else r = await nodeHash(r, p);
    fn >>= 1n; sn >>= 1n;
  }
  return sn === 0n ? toHex(r) : null;
}

interface ParsedCheckpoint { origin: string; treeSize: number; rootHash: string; body: string; sigs: { name: string; hint: string; sig: Uint8Array }[] }
function parseCheckpoint(text: string): ParsedCheckpoint | null {
  const split = text.indexOf("\n\n");
  if (split < 0) return null;
  const body = text.slice(0, split + 1);
  const [origin, size, root] = body.split("\n");
  if (!origin || !size || !/^\d+$/.test(size) || !root) return null;
  let rootBytes: Uint8Array;
  try { rootBytes = fromB64(root); } catch { return null; }
  if (rootBytes.length !== 32 || toB64(rootBytes) !== root) return null;
  const sigs: ParsedCheckpoint["sigs"] = [];
  for (const line of text.slice(split + 2).split("\n")) {
    if (!line) continue;
    const m = /^— (\S+) ([A-Za-z0-9+/=]+)$/.exec(line);
    if (!m) return null;
    const raw = fromB64(m[2]!);
    if (raw.length < 5) return null;
    sigs.push({ name: m[1]!, hint: toHex(raw.subarray(0, 4)), sig: raw.subarray(4) });
  }
  return { origin, treeSize: Number(size), rootHash: toHex(rootBytes), body, sigs };
}

/**
 * The log checks of a record: the entry is a hashedrekord of SHA-256 of exactly this signed manifest, signed by
 * Purser's pinned log-submission key; the log's SET verifies; the inclusion proof leads to the root of a checkpoint the
 * log signed. Problems, or []. Returns the checkpoint too, for a witness.
 */
export async function logProblems(r: CodeLogRecord, trust: CodeTrust): Promise<{ problems: string[]; checkpoint: WitnessCheckpoint | null }> {
  const p: string[] = [];
  const artifact = signedArtifact(r.signed);
  const want = await sha256Hex(artifact);
  if (r.artifact_sha256 !== want) p.push("artifact_sha256 is not SHA-256 of the signed manifest");
  let body: { kind?: unknown; apiVersion?: unknown; spec?: { data?: { hash?: { algorithm?: unknown; value?: unknown } }; signature?: { content?: unknown; publicKey?: { content?: unknown } } } };
  try { body = JSON.parse(new TextDecoder().decode(fromB64(r.entry.body))) as typeof body; } catch { return { problems: [...p, "the log entry's body is not JSON"], checkpoint: null }; }
  if (body.kind !== "hashedrekord" || body.apiVersion !== "0.0.1" || body.spec?.data?.hash?.algorithm !== "sha256") return { problems: [...p, "the log entry is not a hashedrekord v0.0.1 of a SHA-256"], checkpoint: null };
  if (body.spec.data.hash.value !== want) p.push("the log holds another digest than this signed manifest's");
  let entryKeyPem = "";
  try { entryKeyPem = new TextDecoder().decode(fromB64(String(body.spec.signature?.publicKey?.content ?? ""))); } catch { /* not base64 */ }
  let signerRaw: Uint8Array | null = null;
  try { signerRaw = p256FromPem(trust.logSignerPem); } catch { p.push("the pinned log-submission key is not ECDSA P-256"); }
  let entryRaw: Uint8Array | null = null;
  try { entryRaw = p256FromPem(entryKeyPem); } catch { /* not a P-256 key */ }
  if (!signerRaw || !entryRaw || toHex(signerRaw) !== toHex(entryRaw)) p.push("the log entry was not submitted with Purser's pinned log-submission key");
  else {
    let sig: Uint8Array = new Uint8Array();
    try { sig = fromB64(String(body.spec.signature?.content ?? "")); } catch { /* not base64 */ }
    if (!(await ecdsaOk(signerRaw, artifact, sig))) p.push("the log entry's signature does not verify over the signed manifest");
  }
  let logRaw: Uint8Array;
  try { logRaw = p256FromPem(trust.log.publicKeyPem); } catch { return { problems: [...p, "the pinned log key is not ECDSA P-256"], checkpoint: null }; }
  const logId = await pemKeyId(trust.log.publicKeyPem);
  if (r.entry.logID !== logId) p.push(`the entry is from log ${r.entry.logID}, not the pinned ${logId}`);
  const set = utf8(canonicalJson({ body: r.entry.body, integratedTime: r.entry.integratedTime, logID: r.entry.logID, logIndex: r.entry.logIndex }));
  let setSig: Uint8Array = new Uint8Array();
  try { setSig = fromB64(r.entry.verification.signedEntryTimestamp ?? ""); } catch { /* not base64 */ }
  if (!setSig.length || !(await ecdsaOk(logRaw, set, setSig))) p.push("the log's signed entry timestamp does not verify");
  const leaf = toHex(await leafHash(fromB64(r.entry.body)));
  if (!(r.uuid.length >= 64 && r.uuid.endsWith(leaf))) p.push("the entry's uuid does not end with its leaf hash");
  const proof = r.entry.verification.inclusionProof;
  if (!proof) return { problems: [...p, "no inclusion proof"], checkpoint: null };
  const root = await rootFromInclusion(leaf, proof.logIndex, proof.treeSize, proof.hashes ?? []);
  if (!root || root !== proof.rootHash) p.push("the inclusion proof does not lead to its root");
  const cp = parseCheckpoint(proof.checkpoint ?? "");
  if (!cp || cp.rootHash !== proof.rootHash || cp.treeSize !== proof.treeSize) return { problems: [...p, "the checkpoint is malformed or names another tree"], checkpoint: null };
  const hint = logId.slice(0, 8);
  const originOk = cp.origin === trust.log.origin || cp.origin.startsWith(`${trust.log.origin} - `);
  let signed = false;
  for (const s of cp.sigs) if (originOk && s.name === trust.log.origin && s.hint === hint && (await ecdsaOk(logRaw, utf8(cp.body), s.sig))) signed = true;
  if (!signed) p.push("the checkpoint is not signed by the pinned log");
  return { problems: p, checkpoint: { origin: cp.origin, treeSize: cp.treeSize, rootHash: cp.rootHash, note: proof.checkpoint } };
}

/** A record's verdict without the page: shape, signatures, log (and witness). Null when it holds, else the refusal. */
async function recordRefusal(record: unknown, o: Pick<VerifyOptions, "trust" | "witness" | "requireWitness">): Promise<Extract<Verdict, { ok: false }> | null> {
  const shape = recordShapeProblems(record);
  if (shape.length) return { ok: false, reason: "malformed", details: shape };
  const r = record as CodeLogRecord;
  const sig = await signatureProblems(r.signed, o.trust.codeKey);
  if (sig.length) return { ok: false, reason: "bad_signature", details: sig };
  const log = await logProblems(r, o.trust);
  if (log.problems.length) return { ok: false, reason: "not_in_log", details: log.problems };
  if (o.requireWitness) {
    const w = o.witness && log.checkpoint ? await o.witness.cosigned(log.checkpoint) : "unavailable";
    if (w !== "cosigned") return { ok: false, reason: "not_witnessed", details: [`no witness cosigned the log's checkpoint (${w})`] };
  }
  return null;
}

/** Checks one record alone (no page): what the deploy gate and the post-deploy check run. */
export async function verifyRecord(o: Omit<VerifyOptions, "page">): Promise<Verdict> {
  return verifyPageAgainstManifestImpl(null, null, o);
}

const originOf = (s: string): string | null => { try { return new URL(s).origin; } catch { return null; } };

function expectedFor(m: CodeManifest, page: ManifestPage | null, src: string): string | null {
  const fromPage = (page ? [page] : m.pages).flatMap((p) => p.scripts).find((s) => s.src === src);
  if (fromPage) return fromPage.sha384;
  return m.files.find((f) => f.route === src)?.sha384 ?? null;
}

/**
 * verifyPageAgainstManifest(origin, scripts, options) -> { ok: true, ... } | { ok: false, reason, details, mismatches }.
 * `origin` is the page's origin (https://host); `scripts` every script it loaded (document.scripts, and modules it
 * imported), each with its src (null inline) and its SHA-384 or its content. See the module comment for the checks.
 */
export async function verifyPageAgainstManifest(origin: string, scripts: LoadedScript[], o: VerifyOptions): Promise<Verdict> {
  return verifyPageAgainstManifestImpl(origin, scripts, o);
}

async function verifyPageAgainstManifestImpl(origin: string | null, scripts: LoadedScript[] | null, o: VerifyOptions): Promise<Verdict> {
  const refused = await recordRefusal(o.record, o);
  if (refused) return refused;
  const r = o.record as CodeLogRecord;
  const m = r.signed.manifest;
  if (origin !== null) {
    const want = originOf(origin);
    if (want !== m.origin) return { ok: false, reason: "wrong_origin", details: [`the manifest is for ${m.origin}, the page is from ${want ?? origin}`] };
  }
  // Freshness: a valid record the client knows that is newer, or as new with other contents, refuses this one.
  if (o.highWater !== undefined && m.sequence < o.highWater) return { ok: false, reason: "rolled_back", details: [`this client accepted sequence ${o.highWater} for ${m.origin} before; the record served is ${m.sequence}`] };
  const digest = r.artifact_sha256;
  for (const other of o.logView ?? []) {
    if (await recordRefusal(other, { trust: o.trust })) continue; // an invalid record in the view proves nothing
    const om = (other as CodeLogRecord).signed.manifest;
    if (om.origin !== m.origin || om.target !== m.target) continue;
    if (om.sequence > m.sequence) return { ok: false, reason: "rolled_back", details: [`the log holds a newer manifest for ${m.origin}: sequence ${om.sequence} (commit ${om.git.commit.slice(0, 12)}), the one served is ${m.sequence} (commit ${m.git.commit.slice(0, 12)})`] };
    if (om.sequence === m.sequence && canonicalJson(om) !== canonicalJson(m)) return { ok: false, reason: "equivocation", details: [`the log holds two different manifests with sequence ${m.sequence} for ${m.origin}`] };
  }
  let checked = 0;
  if (scripts !== null && origin !== null) {
    const page = o.page !== undefined ? m.pages.find((p) => pageCovers(p.path, o.page!)) ?? null : null;
    if (o.page !== undefined && !page) return { ok: false, reason: "script_mismatch", details: [`the manifest lists no page at ${o.page}: nothing it runs can be checked`] };
    const inline = new Set((page ? [page] : m.pages).flatMap((p) => p.scripts.filter((s) => s.src === null).map((s) => s.sha384)));
    const mismatches: ScriptMismatch[] = [];
    const seen: { src: string | null; got: string }[] = [];
    for (const s of scripts) {
      let got = s.sha384;
      if (s.content !== undefined) got = await sha384B64(s.content);
      if (!isSha384B64(got)) { mismatches.push({ src: s.src, got: String(got ?? ""), expected: null, why: "no SHA-384 for this script" }); continue; }
      if (s.content !== undefined && s.sha384 !== undefined && s.sha384 !== got) { mismatches.push({ src: s.src, got, expected: s.sha384, why: "the hash given is not the content's" }); continue; }
      checked++;
      if (s.src === null) {
        seen.push({ src: null, got });
        if (!inline.has(got)) mismatches.push({ src: null, got, expected: null, why: "an inline script the manifest does not list" });
        continue;
      }
      let u: URL;
      try { u = new URL(s.src, m.origin); } catch { mismatches.push({ src: s.src, got, expected: null, why: "not a URL" }); continue; }
      if (u.origin !== m.origin) { mismatches.push({ src: s.src, got, expected: null, why: `a script from another origin (${u.origin})` }); continue; }
      seen.push({ src: u.pathname, got });
      const want = expectedFor(m, page, u.pathname);
      if (want === null) mismatches.push({ src: u.pathname, got, expected: null, why: "a script the manifest does not list" });
      else if (want !== got) mismatches.push({ src: u.pathname, got, expected: want, why: "its bytes differ from the published build" });
    }
    // Every script of the published page must have run too: a page without one is not the published page either.
    if (page) {
      for (const s of page.scripts) {
        if (!seen.some((x) => x.src === s.src && x.got === s.sha384)) mismatches.push({ src: s.src, got: "", expected: s.sha384, why: "a script of the published page is not among those loaded" });
      }
    }
    if (mismatches.length) return { ok: false, reason: "script_mismatch", details: mismatches.map((x) => `${x.src ?? "inline script"}: ${x.why}${x.expected ? ` (expected sha384-${x.expected}${x.got ? `, got sha384-${x.got}` : ""})` : ` (sha384-${x.got})`}`), mismatches };
  }
  return { ok: true, target: m.target, origin: m.origin, sequence: m.sequence, commit: m.git.commit, manifest_sha256: digest, log_index: r.entry.logIndex, scripts_checked: checked };
}

export class CodeMismatchError extends Error {
  constructor(readonly verdict: Extract<Verdict, { ok: false }>) {
    super(`refusing to sign: the page's code is not the published build (${verdict.reason}: ${verdict.details.slice(0, 3).join("; ")})`);
    this.name = "CodeMismatchError";
  }
}

/** The approval flow's gate: returns when the verdict is ok, throws CodeMismatchError (nothing is signed) otherwise. */
export function assertSafeToSign(v: Verdict): asserts v is Extract<Verdict, { ok: true }> {
  if (!v.ok) throw new CodeMismatchError(v);
}
