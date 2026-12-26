// The notary's side of the post-quantum link with Purser (docs/security/approval-notary.md, "The link"; Purser's side is
// src/notary/link.ts, and test/notary-link.test.ts holds the two to the same bytes). Written apart, as the rest of the
// notary is: it imports nothing from Purser.
//
// A request arrives sealed to this notary's X-Wing link key with RFC 9180 HPKE (base mode, single shot; KEM X-Wing
// 0x647a = ML-KEM-768 + X25519, KDF HKDF-SHA256, AEAD AES-256-GCM) and signed by Purser with Ed25519 AND ML-DSA-65
// (FIPS 204 context "purser.notary-link/v1"), both checked against Purser's link keys the owner pinned here. The notary
// answers sealed to the reply key the signed request names, signed with its own notary keys (the ones that co-sign).
// A message more than 120 s from this clock, or with an id already seen, is refused; the answer names the request's id
// and SHA-256. A recorded transcript stays confidential against a future quantum computer, whatever TLS or WireGuard did.

import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { checkPrivate, type NotaryKeys } from "./keys.js";

export const LINK_V = "purser.notary-link/v1";
export const LINK_KEM_FILE = "notary-link-x-wing.seed";
export const MAX_SKEW_MS = 120_000;
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const concat = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p));
const u16 = (n: number) => new Uint8Array([n >> 8, n & 0xff]);

// --- RFC 9180, the parts used: base mode, one message, HKDF-SHA256, AES-256-GCM -------------------------------------------

const SUITE = concat(enc.encode("HPKE"), u16(0x647a), u16(0x0001), u16(0x0002));
const HPKE_V1 = enc.encode("HPKE-v1");
const extract = (salt: Uint8Array, ikm: Uint8Array) => new Uint8Array(createHmac("sha256", salt.length ? salt : new Uint8Array(32)).update(ikm).digest());
function expand(prk: Uint8Array, infoBytes: Uint8Array, length: number): Uint8Array {
  const out: Uint8Array[] = [];
  let t = new Uint8Array(0);
  for (let i = 1; out.reduce((n, b) => n + b.length, 0) < length; i++) { t = new Uint8Array(createHmac("sha256", prk).update(concat(t, infoBytes, new Uint8Array([i]))).digest()); out.push(t); }
  return concat(...out).slice(0, length);
}
const labeledExtract = (salt: Uint8Array, label: string, ikm: Uint8Array) => extract(salt, concat(HPKE_V1, SUITE, enc.encode(label), ikm));
const labeledExpand = (prk: Uint8Array, label: string, infoBytes: Uint8Array, len: number) => expand(prk, concat(u16(len), HPKE_V1, SUITE, enc.encode(label), infoBytes), len);
function schedule(shared: Uint8Array, infoBytes: Uint8Array): { key: Uint8Array; nonce: Uint8Array } {
  const empty = new Uint8Array(0);
  const ctx = concat(new Uint8Array([0]), labeledExtract(empty, "psk_id_hash", empty), labeledExtract(empty, "info_hash", infoBytes));
  const secret = labeledExtract(shared, "secret", empty);
  return { key: labeledExpand(secret, "key", ctx, 32), nonce: labeledExpand(secret, "base_nonce", ctx, 12) };
}
function seal(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, plain: Uint8Array): Uint8Array {
  const c = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 }).setAAD(aad);
  return concat(c.update(plain), c.final(), c.getAuthTag());
}
function open(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Uint8Array | null {
  if (sealed.length < 16) return null;
  const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 }).setAAD(aad);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  try { return concat(d.update(sealed.subarray(0, sealed.length - 16)), d.final()); } catch { return null; }
}

/** The id of an X-Wing public key (as Purser names a recipient key: purser.pqenc/kid/v1). */
export const kemKid = (pk: Uint8Array): string => createHash("sha256").update(concat(enc.encode("purser.pqenc/kid/v1\nx-wing\n"), pk)).digest("hex");
const infoOf = (kind: string, to: string) => concat(enc.encode(LINK_V), new Uint8Array([0]), enc.encode(kind), new Uint8Array([0]), enc.encode(to));
const aadOf = (kind: string, to: string, encB64: string) => enc.encode(`${LINK_V}\n${kind}\n${to}\n${encB64}`);

/** Sorted keys, strings, safe integers, nested objects: the message's canonical JSON. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isSafeInteger(v)) throw new Error("only integers here");
    return JSON.stringify(v);
  }
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

// --- Keys ------------------------------------------------------------------------------------------------------------------

export interface LinkKem { publicKey: Uint8Array; secretKey: Uint8Array; kid: string }
/** Purser's link keys as the owner pins them here (public): Ed25519 and ML-DSA-65, raw, base64url, and their key id.
 *  `next`: during a change of Purser's link seed, the keys it changes to; both count until the owner takes the old out. */
export interface PurserPin { ed25519: string; ml_dsa_65: string; key_id: string; next?: PurserPin }

/** The X-Wing link key in `dir`: its 32-byte seed made once (0600, never overwritten), like the notary's other keys. */
export function loadOrCreateLinkKey(dir: string): LinkKem {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, LINK_KEM_FILE);
  if (!existsSync(path)) {
    const fd = openSync(path, "wx", 0o600);
    try { writeSync(fd, `${randomBytes(32).toString("hex")}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  }
  checkPrivate(path);
  const hex = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${LINK_KEM_FILE} is not a 32-byte seed in hex`);
  return linkKemFromSeed(Buffer.from(hex, "hex"));
}

export function linkKemFromSeed(seed: Uint8Array): LinkKem {
  const { publicKey, secretKey } = ml_kem768_x25519.keygen(seed);
  return { publicKey, secretKey, kid: kemKid(publicKey) };
}

const keyIdOf = (ed: string, ml: string) => createHash("sha256").update(Buffer.from(ed, "base64url")).update(Buffer.from(ml, "base64url")).digest("hex").slice(0, 16);

/** Purser's pinned link keys from their JSON (NOTARY_LINK_PURSER_KEYS), or a list of two while they change (the keys in
 *  use, then the next); refused unless each key id is its keys'. */
export function parsePurserPin(text: string): PurserPin {
  const all = JSON.parse(text) as unknown;
  if (!Array.isArray(all)) return onePin(all as Partial<PurserPin>);
  if (all.length !== 2) throw new Error("Purser's link keys are one set of keys, or a list of two while they change");
  const [now, next] = [onePin(all[0] as Partial<PurserPin>), onePin(all[1] as Partial<PurserPin>)];
  if (now.key_id === next.key_id) throw new Error("the two sets of Purser's link keys are the same");
  return { ...now, next };
}

function onePin(j: Partial<PurserPin> | null): PurserPin {
  if (!j || typeof j !== "object") throw new Error("Purser's link keys are {ed25519, ml_dsa_65, key_id}");
  if (typeof j.ed25519 !== "string" || typeof j.ml_dsa_65 !== "string" || typeof j.key_id !== "string") throw new Error("Purser's link keys are {ed25519, ml_dsa_65, key_id}");
  if (Buffer.from(j.ed25519, "base64url").length !== 32 || Buffer.from(j.ml_dsa_65, "base64url").length !== 1952) throw new Error("Purser's link keys are a 32-byte Ed25519 key and a 1952-byte ML-DSA-65 key");
  if (keyIdOf(j.ed25519, j.ml_dsa_65) !== j.key_id) throw new Error("Purser's link key id is not its keys'");
  return { ed25519: j.ed25519, ml_dsa_65: j.ml_dsa_65, key_id: j.key_id };
}

// --- Opening a request, sealing the answer -----------------------------------------------------------------------------------

export interface LinkRequest { id: string; sha256: string; path: string; body: string; replyKem: Uint8Array }
export type Opened = { ok: true; req: LinkRequest } | { ok: false; code: string; reason: string };

const HEX64 = /^[0-9a-f]{64}$/;
const B64 = /^[A-Za-z0-9_-]*$/;
// Data from outside, parsed before a field is read (24 Dec 2026: a body that was `null` threw here, and stopped the process).
const outerSchema = z.object({ v: z.literal(LINK_V), kind: z.literal("request"), to: z.string(), enc: z.string().regex(B64), ct: z.string().regex(B64) });
const msgSchema = z.strictObject({
  v: z.literal(LINK_V), kind: z.literal("request"), from: z.string(), to: z.string(), id: z.string().regex(/^[0-9a-f]{32}$/),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/), path: z.string().regex(/^\/v1\/[a-z-]{1,40}(\/[a-z-]{1,40})?$/),
  body: z.string(), reply_kem: z.string().refine((x) => Buffer.from(x, "base64url").length === 1216),
});
const innerSchema = z.object({ msg: msgSchema, sig: z.string(), pq_sig: z.string() });

/** Whether an answer can be sealed to this X-Wing key: a key of the right length can still hold numbers no exchange takes. */
function takesAnAnswer(kemPublic: Uint8Array): boolean {
  try { ml_kem768_x25519.encapsulate(kemPublic); return true; } catch { return false; }
}

/** Opens and checks a sealed request; `seen` holds the ids received in the last few minutes (replay). */
export function openLinkRequest(wire: string, o: { kem: LinkKem; purser: PurserPin; seen: Map<string, number>; now: Date }): Opened {
  const no = (code: string, reason: string): Opened => ({ ok: false, code, reason });
  let raw: unknown;
  try { raw = JSON.parse(wire); } catch { return no("malformed", "not a sealed notary-link message"); }
  const o1 = outerSchema.safeParse(raw);
  if (!o1.success) return no("malformed", "not a sealed notary-link request");
  const outer = o1.data;
  if (outer.to !== o.kem.kid) return no("wrong_recipient", "sealed to another key than this notary's link key");
  const kemCt = unb64u(outer.enc);
  if (kemCt.length !== 1120 || !HEX64.test(outer.to)) return no("malformed", "the encapsulation is not an X-Wing ciphertext");
  let shared: Uint8Array;
  // The right length is not enough: X25519 refuses a point of low order by throwing.
  try { shared = ml_kem768_x25519.decapsulate(kemCt, o.kem.secretKey); } catch { return no("malformed", "the encapsulation is not an X-Wing ciphertext"); }
  const k = schedule(shared, infoOf("request", outer.to));
  const plain = open(k.key, k.nonce, aadOf("request", outer.to, outer.enc), unb64u(outer.ct));
  if (!plain) return no("does_not_open", "the request does not open (changed on the way, or sealed to another key)");
  let opened: unknown;
  try { opened = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)); } catch { return no("malformed", "the opened request is not JSON"); }
  const i1 = innerSchema.safeParse(opened);
  if (!i1.success) return no("malformed", "the opened request is not a signed notary-link request");
  const inner = i1.data, m = inner.msg;
  if (m.to !== outer.to) return no("wrong_recipient", "the signed request names another recipient than its envelope");
  const purser = [o.purser, ...(o.purser.next ? [o.purser.next] : [])].find((p) => p.key_id === m.from);
  if (!purser) return no("unknown_sender", "not signed by Purser's pinned link key");
  const bytes = enc.encode(`${LINK_V}\u0000${canonical(m)}`);
  let edOk = false;
  try { edOk = verify(null, bytes, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: purser.ed25519 }, format: "jwk" }), Buffer.from(inner.sig, "base64url")); } catch { /* refused below */ }
  let pqOk = false;
  try { pqOk = ml_dsa65.verify(Buffer.from(inner.pq_sig, "base64url"), bytes, Buffer.from(purser.ml_dsa_65, "base64url"), { context: enc.encode(LINK_V) }); } catch { /* refused below */ }
  if (!edOk || !pqOk) return no("bad_signature", `the request's ${!edOk ? "Ed25519" : "ML-DSA-65"} signature does not verify with Purser's pinned key`);
  if (Math.abs(o.now.getTime() - Date.parse(m.at)) > MAX_SKEW_MS) return no("stale", "the request was sent more than 120 s from this notary's clock");
  // Before anything inside is acted on: a co-signature given and then not answered would be lost.
  const replyKem = unb64u(m.reply_kem);
  if (!takesAnAnswer(replyKem)) return no("malformed", "the reply key is not an X-Wing public key");
  for (const [id, t] of o.seen) if (o.now.getTime() - t > 2 * MAX_SKEW_MS) o.seen.delete(id);
  if (o.seen.has(m.id)) return no("replay", "this request was already received");
  o.seen.set(m.id, o.now.getTime());
  return { ok: true, req: { id: m.id, sha256: createHash("sha256").update(bytes).digest("hex"), path: m.path, body: m.body, replyKem } };
}

/** The notary's answer to `req`: its status and body, signed with the notary's keys, sealed to the request's reply key. */
export function sealLinkResponse(keys: NotaryKeys, req: LinkRequest, status: number, body: string, now: Date): string {
  const to = kemKid(req.replyKem);
  const m = { v: LINK_V, kind: "response", from: keys.keyId, to, id: randomBytes(16).toString("hex"), at: now.toISOString(), path: req.path, body, status, in_reply_to: { id: req.id, sha256: req.sha256 } };
  const bytes = enc.encode(`${LINK_V}\u0000${canonical(m)}`);
  const inner = { msg: m, sig: b64u(sign(null, bytes, keys.ed25519)), pq_sig: b64u(ml_dsa65.sign(bytes, keys.mlDsaSecret, { context: enc.encode(LINK_V), extraEntropy: false })) };
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(req.replyKem);
  const encB64 = b64u(cipherText);
  const k = schedule(sharedSecret, infoOf("response", to));
  return JSON.stringify({ v: LINK_V, kind: "response", to, enc: encB64, ct: b64u(seal(k.key, k.nonce, aadOf("response", to, encB64), enc.encode(JSON.stringify(inner)))) });
}

/** What the notary prints for the owner to pin in Purser beside its signing keys. */
export const linkPublicKey = (k: LinkKem) => ({ kem: "x-wing", kem_public_key: b64u(k.publicKey), kem_kid: k.kid });
