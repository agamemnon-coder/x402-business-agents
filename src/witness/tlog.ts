// A witness for Purser's checkpoint-head log, in the C2SP formats (docs/security/long-term-evidence.md): the log of
// batch digests (src/witness/publish.ts) is an RFC 6962 Merkle tree whose head is a checkpoint (c2sp.org/tlog-checkpoint)
// signed by Purser's log key, and a witness that holds its own key outside Cloudflare (witness-server/, the owner's VPS)
// cosigns it (c2sp.org/tlog-cosignature) after checking that it is consistent with every head it cosigned before
// (c2sp.org/tlog-witness add-checkpoint). Its cosignature is verified here with the witness's own public key, pinned as a
// vkey (c2sp.org/signed-note); a note signed by keys the verifier does not know proves nothing.
//
// The specifications this follows, as opened on 4 Dec 2026 (the C2SP editor's copies):
//   signed-note        text, a blank line, then "— <key name> base64(4-byte key ID || signature)" lines; key ID =
//                      SHA-256(name || 0x0A || type || public key)[:4]; vkey "<name>+<hex key ID>+base64(type || key)".
//                      Type 0xff is for a signature type without an assigned byte, followed by a longer identifier: the
//                      log's second signature (25 Dec 2026), ML-DSA-87 over the same text (LOG_PQ_ID, below), so a head
//                      holds when Ed25519 falls. Witnesses that do not know it ignore the line, as the format says.
//   tlog-checkpoint    note text "<origin>\n<tree size>\n<base64 root hash>\n" (extension lines after, not used here).
//   tlog-cosignature   Ed25519 (type 0x04): Ed25519 over "cosignature/v1\ntime <T>\n" + the checkpoint text; ML-DSA-44
//                      (type 0x06, SHOULD for new deployments, and quantum-safe): ML-DSA-44 over the CosignedSubtree
//                      struct {label "subtree/v1\n\0", cosigner name<1..255>, uint64 timestamp, origin<1..255>,
//                      uint64 start 0, uint64 end = size, hash[32]}. Either signature value is the 8-byte big-endian
//                      timestamp followed by the signature. The FIPS 204 context string is empty: the spec names none.
//   tlog-witness       POST <prefix>/add-checkpoint with "old <size>\n", consistency proof lines, a blank line and the
//                      checkpoint; 200 with cosignature lines, 409 (text/x.tlog.size) with the size the witness holds,
//                      403 unsigned, 404 unknown origin, 400 old > new, 422 a proof that does not verify.
// And RFC 6962 section 2.1 (the tree, its inclusion and consistency proofs; leaf = SHA-256(0x00 || data), node =
// SHA-256(0x01 || left || right)), with RFC 9162 section 2.1.4.2 for checking a consistency proof.
//
// Pure functions and one HTTP client behind a port (WitnessClient), so the tests use a witness in-process.

import { createHash, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { ML_DSA_87, pqSign, pqVerify, type PqSigner } from "../audit/pq.js";
import { rootFromInclusion } from "../transparency/rekor.js";

const sha256 = (...b: Buffer[]) => createHash("sha256").update(Buffer.concat(b)).digest();

/** The root of the empty tree (RFC 6962 2.1: the hash of the empty string). */
export const EMPTY_ROOT = sha256();
export const leafHashOf = (data: Buffer): Buffer => sha256(Buffer.from([0]), data);
const nodeHash = (l: Buffer, r: Buffer) => sha256(Buffer.from([1]), l, r);
/** The largest power of two smaller than n (n > 1). */
const split = (n: number) => { let k = 1; while (k * 2 < n) k *= 2; return k; };

/** MTH over leaf hashes (RFC 6962 2.1). */
export function treeHash(leaves: Buffer[]): Buffer {
  if (leaves.length === 0) return EMPTY_ROOT;
  if (leaves.length === 1) return leaves[0]!;
  const k = split(leaves.length);
  return nodeHash(treeHash(leaves.slice(0, k)), treeHash(leaves.slice(k)));
}

/** PATH(m, D[n]) over leaf hashes (RFC 6962 2.1.1). */
export function inclusionPath(m: number, leaves: Buffer[]): Buffer[] {
  if (leaves.length <= 1) return [];
  const k = split(leaves.length);
  return m < k ? [...inclusionPath(m, leaves.slice(0, k)), treeHash(leaves.slice(k))] : [...inclusionPath(m - k, leaves.slice(k)), treeHash(leaves.slice(0, k))];
}

/** PROOF(m, D[n]) over leaf hashes (RFC 6962 2.1.2); empty when m is 0 or n. */
export function consistencyProof(m: number, leaves: Buffer[]): Buffer[] {
  if (m <= 0 || m >= leaves.length) return [];
  const sub = (m2: number, d: Buffer[], b: boolean): Buffer[] => {
    if (m2 === d.length) return b ? [] : [treeHash(d)];
    const k = split(d.length);
    return m2 <= k ? [...sub(m2, d.slice(0, k), b), treeHash(d.slice(k))] : [...sub(m2 - k, d.slice(k), false), treeHash(d.slice(0, k))];
  };
  return sub(m, leaves, true);
}

/** Whether a leaf hash is at `index` of a tree of `size` with `root` (RFC 9162 2.1.3.2, src/transparency/rekor.ts). */
export function verifyInclusionPath(leaf: Buffer, index: number, size: number, path: Buffer[], root: Buffer): boolean {
  const r = rootFromInclusion(leaf.toString("hex"), index, size, path.map((p) => p.toString("hex")));
  return r !== null && r === root.toString("hex");
}

/** RFC 9162 2.1.4.2, with the cases it leaves aside: an old size of 0 (any tree, no proof) and equal sizes (equal roots, no proof). */
export function verifyConsistency(first: number, second: number, firstHash: Buffer, secondHash: Buffer, proof: Buffer[]): boolean {
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(second) || first < 0 || first > second) return false;
  if (first === 0) return proof.length === 0;
  if (first === second) return proof.length === 0 && firstHash.equals(secondHash);
  if (proof.length === 0) return false;
  const path = (first & (first - 1)) === 0 ? [firstHash, ...proof] : [...proof];
  let fn = BigInt(first - 1), sn = BigInt(second - 1);
  while ((fn & 1n) === 1n) { fn >>= 1n; sn >>= 1n; }
  let fr = path[0]!, sr = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0n) return false;
    if ((fn & 1n) === 1n || fn === sn) {
      fr = nodeHash(c, fr); sr = nodeHash(c, sr);
      if ((fn & 1n) === 0n) while ((fn & 1n) === 0n && fn !== 0n) { fn >>= 1n; sn >>= 1n; }
    } else sr = nodeHash(sr, c);
    fn >>= 1n; sn >>= 1n;
  }
  return fr.equals(firstHash) && sr.equals(secondHash) && sn === 0n;
}

// ---- signed notes and checkpoints ----

export const SIG_TYPE = { ed25519: 0x01, cosignatureEd25519: 0x04, cosignatureMlDsa44: 0x06, other: 0xff } as const;
/** The longer identifier after 0xff: the log's own ML-DSA-87 signature (FIPS 204, context purser.head-log/v1) over the note text. */
const LOG_PQ_ID = Buffer.from("purser/log-ml-dsa-87/v1\0", "utf8");
/** A control character other than newline (signed notes allow none). */
const hasControl = (s: string, allowNewline = false) => [...s].some((c) => c.charCodeAt(0) < 0x20 && !(allowNewline && c === "\n"));
/** A key name, cosigner name or origin: 1 to 255 bytes, no space, no plus, no control character (C2SP). */
const NAME = { test: (s: string) => { const n = Buffer.byteLength(s, "utf8"); return n >= 1 && n <= 255 && !/[\s+]/u.test(s) && !hasControl(s); } };

/** Canonical standard base64 (RFC 4648 3.5), as the C2SP formats require; null on anything else. */
export function b64(text: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  const b = Buffer.from(text, "base64");
  return b.toString("base64") === text ? b : null;
}

export const noteKeyId = (name: string, type: number, publicKey: Buffer): Buffer => sha256(Buffer.from(name, "utf8"), Buffer.from([0x0a, type]), publicKey).subarray(0, 4);

export interface Vkey { name: string; keyId: Buffer; type: number; publicKey: Buffer }

export function formatVkey(v: Omit<Vkey, "keyId">): string {
  return `${v.name}+${noteKeyId(v.name, v.type, v.publicKey).toString("hex")}+${Buffer.concat([Buffer.from([v.type]), v.publicKey]).toString("base64")}`;
}

/** A vkey (signed-note "Verifier keys"), checked: its key ID must be the one its name, type and key give. */
export function parseVkey(text: string): Vkey {
  // The name has no "+" and the key ID is hex: the first two "+" split it; the base64 key may hold more.
  const m = /^([^+]+)\+([^+]+)\+(.+)$/s.exec(text.trim());
  if (!m) throw new Error("a vkey is <name>+<key ID>+<key>");
  const [, name, id, key] = m as unknown as [string, string, string, string];
  const raw = b64(key);
  if (!NAME.test(name) || !/^[0-9a-f]{8}$/.test(id) || !raw || raw.length < 2) throw new Error(`not a vkey: ${name}`);
  const type = raw[0]!, publicKey = raw.subarray(1);
  const size = type === SIG_TYPE.cosignatureMlDsa44 ? 1312 : type === SIG_TYPE.ed25519 || type === SIG_TYPE.cosignatureEd25519 ? 32
    : type === SIG_TYPE.other && publicKey.subarray(0, LOG_PQ_ID.length).equals(LOG_PQ_ID) ? LOG_PQ_ID.length + ML_DSA_87.publicKey : -1;
  if (publicKey.length !== size) throw new Error(`vkey ${name}: type 0x${type.toString(16).padStart(2, "0")} is not one this verifier knows, or its key is the wrong size`);
  if (!noteKeyId(name, type, publicKey).equals(Buffer.from(id, "hex"))) throw new Error(`vkey ${name}: its key ID does not match its key`);
  return { name, keyId: Buffer.from(id, "hex"), type, publicKey };
}

export interface NoteSig { name: string; keyId: Buffer; sig: Buffer; line: string }

/** A signed note split into its text (with the final newline) and its signature lines; null when malformed. */
export function parseNote(note: string): { text: string; sigs: NoteSig[] } | null {
  if (hasControl(note, true) || !note.endsWith("\n")) return null;
  const at = note.lastIndexOf("\n\n");
  if (at < 0) return null;
  const text = note.slice(0, at + 1);
  const sigs: NoteSig[] = [];
  for (const line of note.slice(at + 2).split("\n").slice(0, -1)) {
    const m = /^— (\S+) (\S+)$/u.exec(line);
    const raw = m ? b64(m[2]!) : null;
    if (!m || !raw || raw.length < 5 || !NAME.test(m[1]!)) return null;
    sigs.push({ name: m[1]!, keyId: raw.subarray(0, 4), sig: raw.subarray(4), line: `${line}\n` });
  }
  return sigs.length ? { text, sigs } : null;
}

export const sigLine = (name: string, keyId: Buffer, sig: Buffer): string => `— ${name} ${Buffer.concat([keyId, sig]).toString("base64")}\n`;

export interface CheckpointText { origin: string; size: number; root: Buffer; text: string }

export function checkpointText(origin: string, size: number, root: Buffer): string {
  if (!NAME.test(origin)) throw new Error("a log origin has no spaces, no plus and no control characters");
  return `${origin}\n${size}\n${root.toString("base64")}\n`;
}

/** A checkpoint's note text read: origin, size and root (extension lines are refused here: this log writes none). */
export function readCheckpointText(text: string): CheckpointText | null {
  const lines = text.split("\n");
  if (lines.length !== 4 || lines[3] !== "") return null;
  const [origin, size, root] = lines as [string, string, string];
  const r = b64(root);
  if (!NAME.test(origin) || !/^(0|[1-9]\d*)$/.test(size) || !Number.isSafeInteger(Number(size)) || !r || r.length !== 32) return null;
  return { origin, size: Number(size), root: r, text };
}

const u64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const vec8 = (s: string) => { const b = Buffer.from(s, "utf8"); if (b.length < 1 || b.length > 255) throw new Error("a name is 1 to 255 bytes"); return Buffer.concat([Buffer.from([b.length]), b]); };

/** The bytes an Ed25519 checkpoint cosignature signs (tlog-cosignature, "Ed25519"). */
export const ed25519CosignedMessage = (cp: CheckpointText, time: number) => Buffer.from(`cosignature/v1\ntime ${time}\n${cp.text}`, "utf8");

/** The CosignedSubtree an ML-DSA-44 checkpoint cosignature signs (tlog-cosignature, "ML-DSA-44"): start 0, end = size. */
export function cosignedSubtree(name: string, cp: CheckpointText, time: number): Buffer {
  return Buffer.concat([Buffer.from("subtree/v1\n\0", "latin1"), vec8(name), u64(time), vec8(cp.origin), u64(0), u64(cp.size), cp.root]);
}

/** The raw Ed25519 public key of an Ed25519 key, 32 bytes. */
export function ed25519Raw(key: KeyObject): Buffer {
  const x = (key.type === "private" ? createPublicKey(key) : key).export({ format: "jwk" }).x;
  if (typeof x !== "string") throw new Error("not an Ed25519 key");
  return Buffer.from(x, "base64url");
}
const edPublic = (raw: Buffer) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });

/** The log's own signature on a checkpoint (signed-note Ed25519, type 0x01), as a signature line. */
export function logSignatureLine(name: string, key: KeyObject, text: string): string {
  return sigLine(name, noteKeyId(name, SIG_TYPE.ed25519, ed25519Raw(key)), edSign(null, Buffer.from(text, "utf8"), key));
}

const logPqKeyBytes = (s: PqSigner): Buffer => Buffer.concat([LOG_PQ_ID, Buffer.from(s.publicKey, "base64url")]);
/** The vkey of the log's second key, ML-DSA-87: what a verifier pins beside the log's Ed25519 vkey. */
export function logPqVkey(name: string, s: PqSigner): Vkey {
  if (s.level !== 87) throw new Error("the log's second key is ML-DSA-87");
  return parseVkey(formatVkey({ name, type: SIG_TYPE.other, publicKey: logPqKeyBytes(s) }));
}
/** The log's second signature on a checkpoint, as a signature line beside logSignatureLine's. */
export function logPqSignatureLine(name: string, s: PqSigner, text: string): string {
  return sigLine(name, logPqVkey(name, s).keyId, Buffer.from(pqSign("headLog", text, s), "base64url"));
}

/** A cosigner's key: Ed25519 (a KeyObject) or ML-DSA-44 (its 32-byte seed). */
export type CosignerKey = { alg: "ed25519"; key: KeyObject } | { alg: "ml-dsa-44"; seed: Buffer };

export function cosignerVkey(name: string, k: CosignerKey): string {
  if (k.alg === "ed25519") return formatVkey({ name, type: SIG_TYPE.cosignatureEd25519, publicKey: ed25519Raw(k.key) });
  return formatVkey({ name, type: SIG_TYPE.cosignatureMlDsa44, publicKey: Buffer.from(ml_dsa44.keygen(k.seed).publicKey) });
}

/** A checkpoint cosignature line by `name` at `time` (POSIX seconds). */
export function cosignatureLine(name: string, k: CosignerKey, cp: CheckpointText, time: number): string {
  if (k.alg === "ed25519") {
    const sig = edSign(null, ed25519CosignedMessage(cp, time), k.key);
    return sigLine(name, noteKeyId(name, SIG_TYPE.cosignatureEd25519, ed25519Raw(k.key)), Buffer.concat([u64(time), sig]));
  }
  const { publicKey, secretKey } = ml_dsa44.keygen(k.seed);
  const sig = ml_dsa44.sign(cosignedSubtree(name, cp, time), secretKey, { extraEntropy: false });
  return sigLine(name, noteKeyId(name, SIG_TYPE.cosignatureMlDsa44, Buffer.from(publicKey)), Buffer.concat([u64(time), Buffer.from(sig)]));
}

export type SigCheck = { ok: true; time?: number } | { ok: false; why: string };

/** One signature line checked against one vkey: a log signature (0x01) or a checkpoint cosignature (0x04, 0x06). */
export function verifyNoteSig(cp: CheckpointText, s: NoteSig, v: Vkey): SigCheck {
  if (s.name !== v.name || !s.keyId.equals(v.keyId)) return { ok: false, why: "another key" };
  try {
    if (v.type === SIG_TYPE.ed25519) return edVerify(null, Buffer.from(cp.text, "utf8"), edPublic(v.publicKey), s.sig) ? { ok: true } : { ok: false, why: "the log signature does not verify" };
    if (v.type === SIG_TYPE.other) {
      // "unavailable" (the library is not here) is not verified: a refusal, never a pass.
      const ok = pqVerify("headLog", cp.text, s.sig.toString("base64url"), v.publicKey.subarray(LOG_PQ_ID.length).toString("base64url"), 87);
      return ok === true ? { ok: true } : { ok: false, why: ok === false ? "the log's ML-DSA-87 signature does not verify" : "the log's ML-DSA-87 signature could not be checked here" };
    }
    if (s.sig.length < 8) return { ok: false, why: "a cosignature starts with its 8-byte time" };
    const t = s.sig.readBigUInt64BE(0);
    if (t > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, why: "the cosignature's time is out of range" };
    const time = Number(t), body = s.sig.subarray(8);
    const ok = v.type === SIG_TYPE.cosignatureEd25519
      ? edVerify(null, ed25519CosignedMessage(cp, time), edPublic(v.publicKey), body)
      : v.type === SIG_TYPE.cosignatureMlDsa44 && ml_dsa44.verify(body, cosignedSubtree(v.name, cp, time), v.publicKey);
    return ok ? { ok: true, time } : { ok: false, why: "the cosignature does not verify" };
  } catch {
    return { ok: false, why: "the signature cannot be read" };
  }
}

export interface CosignedCheck {
  ok: boolean;
  checkpoint: CheckpointText | null;
  /** Each pinned cosigner whose cosignature verified, with its time and the key ID it signed with (hex, 4 bytes). */
  cosigners: { name: string; time: number; keyId: string }[];
  logSigned: boolean;
  /** Whether the log's pinned ML-DSA-87 key signed it as well. */
  logPqSigned: boolean;
  problems: string[];
}

/**
 * A checkpoint note checked: signed by the pinned log key, and cosigned by at least `quorum` pinned witnesses.
 * Signatures by keys that are not pinned are ignored (signed-note: verifiers MUST ignore unknown keys); a signature by a
 * pinned key that fails rejects the whole note (signed-note: clients SHOULD reject it). `logPq`: the log's second key
 * and the tree size its signature is on every head from: such a head without it is refused, a smaller one (made before
 * that key) verifies as before.
 */
export function verifyCosignedCheckpoint(note: string, log: Vkey, witnesses: Vkey[], quorum = 1, now?: Date, logPq?: { vkey: Vkey; from: number }): CosignedCheck {
  const out: CosignedCheck = { ok: false, checkpoint: null, cosigners: [], logSigned: false, logPqSigned: false, problems: [] };
  const n = parseNote(note);
  const cp = n ? readCheckpointText(n.text) : null;
  if (!n || !cp) { out.problems.push("not a checkpoint (a signed note: origin, size, root hash, then signature lines)"); return out; }
  out.checkpoint = cp;
  if (logPq && logPq.vkey.type !== SIG_TYPE.other) { out.problems.push("the key pinned as the log's second one is no ML-DSA-87 key"); return out; }
  if (cp.origin !== log.name) out.problems.push(`the checkpoint's origin ${cp.origin} is not the pinned log ${log.name}`);
  for (const s of n.sigs) {
    for (const v of [log, ...(logPq ? [logPq.vkey] : []), ...witnesses]) {
      const c = verifyNoteSig(cp, s, v);
      if (!c.ok && c.why === "another key") continue;
      if (!c.ok) { out.problems.push(`${s.name}: ${c.why}`); continue; }
      if (v === log) out.logSigned = true;
      else if (v === logPq?.vkey) out.logPqSigned = true;
      else if (c.time !== undefined) {
        if (now && c.time > Math.floor(now.getTime() / 1000) + 300) out.problems.push(`${s.name}: the cosignature is dated in the future`);
        else if (!out.cosigners.some((x) => x.name === v.name && x.keyId === v.keyId.toString("hex"))) out.cosigners.push({ name: v.name, time: c.time, keyId: v.keyId.toString("hex") });
      }
    }
  }
  if (!out.logSigned) out.problems.push(`no valid signature by the pinned log key ${log.name}`);
  if (logPq && cp.size >= logPq.from && !out.logPqSigned) out.problems.push(`no valid ML-DSA-87 signature by the log ${log.name}, which signs every head from size ${logPq.from} with two keys`);
  // A witness counts once toward the quorum, whichever of its keys signed.
  const distinct = new Set(out.cosigners.map((x) => x.name)).size;
  if (distinct < quorum) out.problems.push(`${distinct} of the ${witnesses.length} pinned witness(es) cosigned it; ${quorum} needed`);
  out.ok = out.problems.length === 0;
  return out;
}

// ---- the witness's side (c2sp.org/tlog-witness add-checkpoint), as a pure function ----

export interface WitnessState { [origin: string]: { size: number; root: string } }
export interface WitnessConfig { name: string; key: CosignerKey; logs: Vkey[] }
export interface WitnessAnswer { status: number; body: string; contentType: string; state: WitnessState }

/**
 * One add-checkpoint request, as tlog-witness says a witness answers it. The new state is returned (the caller persists
 * it before answering, and runs one request at a time per origin: the race the spec describes).
 */
export function witnessAddCheckpoint(state: WitnessState, body: string, cfg: WitnessConfig, now: Date): WitnessAnswer {
  const say = (status: number, text: string, contentType = "text/plain; charset=utf-8"): WitnessAnswer => ({ status, body: text, contentType, state });
  const blank = body.indexOf("\n\n");
  if (blank < 0) return say(400, "the request is an old size line, proof lines, a blank line and a checkpoint\n");
  const head = body.slice(0, blank).split("\n");
  const old = /^old (0|[1-9]\d*)$/.exec(head[0] ?? "");
  if (!old || head.length - 1 > 63) return say(400, "the first line is \"old <size>\", followed by at most 63 proof lines\n");
  const proof = head.slice(1).map(b64);
  if (proof.some((p) => !p || p.length !== 32)) return say(400, "a proof line is not one base64 SHA-256 hash\n");
  const note = parseNote(body.slice(blank + 2));
  const cp = note ? readCheckpointText(note.text) : null;
  if (!note || !cp) return say(400, "not a checkpoint\n");
  const keys = cfg.logs.filter((v) => v.name === cp.origin);
  if (!keys.length) return say(404, "unknown log origin\n");
  let signed = false;
  for (const s of note.sigs) for (const v of keys) {
    const c = verifyNoteSig(cp, s, v);
    if (c.ok) signed = true;
    else if (c.why !== "another key") return say(403, "a signature by the log's key does not verify\n");
  }
  if (!signed) return say(403, "no signature by the log's key\n");
  const oldSize = Number(old[1]);
  if (oldSize > cp.size) return say(400, "the old size is larger than the checkpoint's\n");
  const held = state[cp.origin] ?? { size: 0, root: EMPTY_ROOT.toString("hex") };
  if (oldSize !== held.size) return say(409, `${held.size}\n`, "text/x.tlog.size");
  if (cp.size === 0 && !cp.root.equals(EMPTY_ROOT)) return say(422, "a tree of size 0 has the empty tree's root\n");
  if (!verifyConsistency(oldSize, cp.size, Buffer.from(held.root, "hex"), cp.root, proof as Buffer[])) return say(422, "the consistency proof does not verify\n");
  const next = { ...state, [cp.origin]: { size: cp.size, root: cp.root.toString("hex") } };
  return { status: 200, body: cosignatureLine(cfg.name, cfg.key, cp, Math.floor(now.getTime() / 1000)), contentType: "text/plain; charset=utf-8", state: next };
}

/** The request body add-checkpoint takes. */
export const addCheckpointBody = (oldSize: number, proof: Buffer[], note: string) => `old ${oldSize}\n${proof.map((p) => `${p.toString("base64")}\n`).join("")}\n${note}`;

/** A witness, as a port: add-checkpoint, answered with its status and body. */
export interface WitnessClient { name: string; addCheckpoint(body: string): Promise<{ status: number; body: string }> }

/** A witness over HTTPS (its submission prefix). Errors carry the status only. */
export function httpWitness(name: string, prefix: string, fetcher: typeof fetch = fetch): WitnessClient {
  if (!/^https:\/\//.test(prefix) && !/^http:\/\/127\.0\.0\.1[:/]/.test(prefix)) throw new Error("a witness is reached over HTTPS");
  return {
    name,
    async addCheckpoint(body) {
      const res = await fetcher(`${prefix.replace(/\/$/, "")}/add-checkpoint`, { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body, signal: AbortSignal.timeout(30_000) });
      return { status: res.status, body: (await res.text()).slice(0, 100_000) };
    },
  };
}
