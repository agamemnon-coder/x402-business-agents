// Purser's checkpoint-head witness: the core, with no I/O (server.mjs wraps it in HTTP). It cosigns checkpoints of the
// logs it is configured with, after checking each is consistent with the last one it cosigned for that log, as the
// C2SP specifications say (opened 4 Dec 2026, editor's copies):
//   c2sp.org/tlog-witness       add-checkpoint: "old <size>\n", up to 63 base64 consistency-proof lines, a blank line,
//                               then the checkpoint; 200 with cosignature lines; 409 text/x.tlog.size with the size held;
//                               403 not signed by the log; 404 unknown origin; 400 malformed or old > new; 422 a proof
//                               that does not verify, or a size-0 checkpoint whose root is not the empty tree's.
//   c2sp.org/tlog-checkpoint    note text "<origin>\n<size>\n<base64 root>\n".
//   c2sp.org/signed-note        "— <name> base64(key ID || signature)" lines; key ID = SHA-256(name || 0x0A || type || key)[:4].
//   c2sp.org/tlog-cosignature   ML-DSA-44 (type 0x06, the default here: quantum-safe) over CosignedSubtree
//                               {"subtree/v1\n\0", name<1..255>, uint64 time, origin<1..255>, uint64 0, uint64 size, hash[32]},
//                               or Ed25519 (type 0x04) over "cosignature/v1\ntime <T>\n" + the checkpoint text; the
//                               signature value is the 8-byte big-endian time, then the signature.
// And RFC 6962 2.1 / RFC 9162 2.1.4.2 for the consistency proof.
//
// Written apart from Purser's own code (src/witness/tlog.ts) on purpose: the service runs alone on the owner's VPS, and
// the tests check each against the other.

import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from "node:crypto";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();
export const EMPTY_ROOT = sha256();
const NAME = /^[^\s+\u0000-\u001f]{1,255}$/u;
export const TYPE = { logEd25519: 0x01, cosigEd25519: 0x04, cosigMlDsa44: 0x06 };

/** Canonical standard base64, or null. */
export function b64(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  const b = Buffer.from(text, "base64");
  return b.toString("base64") === text ? b : null;
}

export const keyIdOf = (name, type, pub) => sha256(Buffer.from(name, "utf8"), Buffer.from([0x0a, type]), pub).subarray(0, 4);
export const vkeyOf = (name, type, pub) => `${name}+${keyIdOf(name, type, pub).toString("hex")}+${Buffer.concat([Buffer.from([type]), pub]).toString("base64")}`;

/** A log's vkey (Ed25519, type 0x01), checked. */
export function parseLogVkey(text) {
  // The name has no "+" and the key ID is hex: the first two "+" split it; the base64 key may hold more.
  const m = /^([^+]+)\+([^+]+)\+(.+)$/s.exec(String(text).trim());
  const [, name, id, key] = m ?? [];
  const raw = b64(key ?? "");
  if (!m || !name || !NAME.test(name) || !/^[0-9a-f]{8}$/.test(id ?? "") || !raw || raw.length !== 33 || raw[0] !== TYPE.logEd25519) throw new Error("a log vkey is <origin>+<key ID>+base64(0x01 || 32-byte Ed25519 key)");
  const pub = raw.subarray(1);
  if (!keyIdOf(name, TYPE.logEd25519, pub).equals(Buffer.from(id, "hex"))) throw new Error(`log vkey ${name}: its key ID does not match its key`);
  return { origin: name, keyId: Buffer.from(id, "hex"), pub };
}

const edPub = (raw) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const vec8 = (s) => { const b = Buffer.from(s, "utf8"); return Buffer.concat([Buffer.from([b.length]), b]); };

/** The witness's key: { alg: "ml-dsa-44", seed (32 bytes) } or { alg: "ed25519", pem }. Returns its signer and vkey. */
export function loadKey(name, k) {
  if (!NAME.test(name)) throw new Error("the witness name has no spaces, no plus and no control characters (e.g. witness.example.fr/purser)");
  if (k.alg === "ml-dsa-44") {
    if (!Buffer.isBuffer(k.seed) || k.seed.length !== 32) throw new Error("an ML-DSA-44 witness key is a 32-byte seed");
    const { publicKey, secretKey } = ml_dsa44.keygen(k.seed);
    const pub = Buffer.from(publicKey);
    return {
      vkey: vkeyOf(name, TYPE.cosigMlDsa44, pub),
      cosign(cp, time) {
        const msg = Buffer.concat([Buffer.from("subtree/v1\n\0", "latin1"), vec8(name), u64(time), vec8(cp.origin), u64(0), u64(cp.size), cp.root]);
        const sig = Buffer.from(ml_dsa44.sign(msg, secretKey, { extraEntropy: false }));
        return `— ${name} ${Buffer.concat([keyIdOf(name, TYPE.cosigMlDsa44, pub), u64(time), sig]).toString("base64")}\n`;
      },
    };
  }
  if (k.alg === "ed25519") {
    const key = createPrivateKey(k.pem);
    if (key.asymmetricKeyType !== "ed25519") throw new Error("the witness key is not Ed25519");
    const pub = Buffer.from(createPublicKey(key).export({ format: "jwk" }).x, "base64url");
    return {
      vkey: vkeyOf(name, TYPE.cosigEd25519, pub),
      cosign(cp, time) {
        const sig = edSign(null, Buffer.from(`cosignature/v1\ntime ${time}\n${cp.text}`, "utf8"), key);
        return `— ${name} ${Buffer.concat([keyIdOf(name, TYPE.cosigEd25519, pub), u64(time), sig]).toString("base64")}\n`;
      },
    };
  }
  throw new Error("the witness key's algorithm is ml-dsa-44 or ed25519");
}

/** A checkpoint note: its text (origin, size, root), and its signature lines. null when malformed. */
export function readCheckpoint(note) {
  if (/[\u0000-\u0009\u000b-\u001f]/.test(note) || !note.endsWith("\n")) return null;
  const at = note.lastIndexOf("\n\n");
  if (at < 0) return null;
  const text = note.slice(0, at + 1);
  const lines = text.split("\n");
  if (lines.length !== 4) return null;
  const [origin, size, root64] = lines;
  const root = b64(root64);
  if (!NAME.test(origin) || !/^(0|[1-9]\d*)$/.test(size) || !Number.isSafeInteger(Number(size)) || !root || root.length !== 32) return null;
  const sigs = [];
  for (const line of note.slice(at + 2).split("\n").slice(0, -1)) {
    const m = /^— (\S+) (\S+)$/u.exec(line);
    const raw = m ? b64(m[2]) : null;
    if (!m || !raw || raw.length < 5) return null;
    sigs.push({ name: m[1], keyId: raw.subarray(0, 4), sig: raw.subarray(4), line: `${line}\n` });
  }
  if (!sigs.length || sigs.length > 64) return null;
  return { origin, size: Number(size), root, text, sigs };
}

const node = (l, r) => sha256(Buffer.from([1]), l, r);

/** RFC 9162 2.1.4.2 (with old size 0: no proof; equal sizes: equal roots, no proof). */
export function consistent(first, second, firstHash, secondHash, proof) {
  if (first > second) return false;
  if (first === 0) return proof.length === 0;
  if (first === second) return proof.length === 0 && firstHash.equals(secondHash);
  if (!proof.length) return false;
  const path = (first & (first - 1)) === 0 ? [firstHash, ...proof] : [...proof];
  let fn = BigInt(first - 1), sn = BigInt(second - 1);
  while (fn & 1n) { fn >>= 1n; sn >>= 1n; }
  let fr = path[0], sr = path[0];
  for (const c of path.slice(1)) {
    if (sn === 0n) return false;
    if (fn & 1n || fn === sn) {
      fr = node(c, fr); sr = node(c, sr);
      if (!(fn & 1n)) while (!(fn & 1n) && fn !== 0n) { fn >>= 1n; sn >>= 1n; }
    } else sr = node(sr, c);
    fn >>= 1n; sn >>= 1n;
  }
  return fr.equals(firstHash) && sr.equals(secondHash) && sn === 0n;
}

/**
 * One add-checkpoint request. `state` is { [origin]: { size, root (hex), note } }; the answer carries the new state, which
 * the caller persists before replying (and requests are taken one at a time: tlog-witness's race).
 */
export function addCheckpoint(state, body, { logs, signer, now }) {
  const say = (status, text, contentType = "text/plain; charset=utf-8") => ({ status, body: text, contentType, state });
  if (typeof body !== "string") return say(400, "no body\n");
  const blank = body.indexOf("\n\n");
  if (blank < 0) return say(400, "the request is an old size line, proof lines, a blank line and a checkpoint\n");
  const head = body.slice(0, blank).split("\n");
  const old = /^old (0|[1-9]\d*)$/.exec(head[0] ?? "");
  if (!old || head.length - 1 > 63) return say(400, "the first line is \"old <size>\", then at most 63 proof lines\n");
  const proof = head.slice(1).map(b64);
  if (proof.some((p) => !p || p.length !== 32)) return say(400, "a proof line is not one base64 SHA-256 hash\n");
  const cp = readCheckpoint(body.slice(blank + 2));
  if (!cp) return say(400, "not a checkpoint\n");
  const keys = logs.filter((l) => l.origin === cp.origin);
  if (!keys.length) return say(404, "unknown log origin\n");
  let signed = false;
  for (const s of cp.sigs) for (const k of keys) {
    if (s.name !== k.origin || !s.keyId.equals(k.keyId)) continue;
    let ok = false;
    try { ok = edVerify(null, Buffer.from(cp.text, "utf8"), edPub(k.pub), s.sig); } catch { ok = false; }
    if (!ok) return say(403, "a signature by the log's key does not verify\n");
    signed = true;
  }
  if (!signed) return say(403, "no signature by the log's key\n");
  const oldSize = Number(old[1]);
  if (oldSize > cp.size) return say(400, "the old size is larger than the checkpoint's\n");
  const held = state[cp.origin] ?? { size: 0, root: EMPTY_ROOT.toString("hex") };
  if (oldSize !== held.size) return say(409, `${held.size}\n`, "text/x.tlog.size");
  if (cp.size === 0 && !cp.root.equals(EMPTY_ROOT)) return say(422, "a tree of size 0 has the empty tree's root\n");
  if (!consistent(oldSize, cp.size, Buffer.from(held.root, "hex"), cp.root, proof)) return say(422, "the consistency proof does not verify\n");
  const line = signer.cosign(cp, Math.floor(now.getTime() / 1000));
  const logLines = cp.sigs.filter((s) => keys.some((k) => s.name === k.origin && s.keyId.equals(k.keyId))).map((s) => s.line).join("");
  const next = { ...state, [cp.origin]: { size: cp.size, root: cp.root.toString("hex"), note: `${cp.text}\n${logLines}${line}` } };
  return { status: 200, body: line, contentType: "text/plain; charset=utf-8", state: next };
}

/** The monitoring path's origin hash: SHA-256 of the origin, lower-case hex (tlog-witness "Monitor Retrieval"). */
export const originHash = (origin) => createHash("sha256").update(origin, "utf8").digest("hex");
