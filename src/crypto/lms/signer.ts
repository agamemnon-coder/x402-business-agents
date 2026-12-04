// Purser's HSS key for firmware and image signing (docs/security/post-quantum.md, "LMS/HSS for firmware and images"):
// RFC 8554 HSS with two levels, each LMS_SHA256_M32_H10 with LMOTS_SHA256_N32_W4 (an SP 800-208 approved set), so
// 2^20 = 1,048,576 signatures per key, 5,076-byte signatures, a 60-byte public key, and a few seconds of CPU per
// signature (both trees are rebuilt from the seed each time; nothing but the index is kept between signatures).
//
// One 32-byte SEED and one 16-byte I make the whole key. The top tree is RFC 8554 Appendix A over (I, SEED). The
// second-level tree j (j = index >> 10) is derived from the same secret, so no lower-level key is ever stored:
//   SEED_j = H(I || u32str(j) || u16str(0xfffe) || u8str(0xff) || SEED)
//   I_j    = H(I || u32str(j) || u16str(0xfffd) || u8str(0xff) || SEED)[0..16]
//   C_j    = H(I || u32str(j) || u16str(0xfffc) || u8str(0xff) || SEED)   the top signature's randomizer
// The u16 values are never a chain index (at most 264), so none of these equals an LM-OTS private element x_q[i]. The
// top tree's leaf j only ever signs one message, tree j's public key, and with C_j fixed it gives the same bytes every
// time: re-making it for each signature under tree j is the same signature, never a second message under one OTS key.
// The second level's randomizer is fresh (src/crypto/random.ts) for every signature.
//
// What is signed is never the raw file: it is "purser.hss/v1" || 0x00 || u8(len(context)) || context || message, so a
// signature made for one purpose (an appliance image) is not one for another (a Purser Key firmware image).
//
// Signing here is the stateless step only: signAtReservedIndex must be handed an index that src/crypto/lms/state.ts
// reserved on disk first. Nothing else in the repository calls it.

import { createHash } from "node:crypto";
import { artifactSignatureRefusal } from "../artifactSignature.js";
import { secureRandomBytes } from "../random.js";
import { H, HSS_PUBLIC_KEY_BYTES, hssVerify, lmsSign, lmsTree, u32, type LmotsType, type LmsType } from "./hss.js";

/** The kill-switch id (src/config/cryptoAgility.ts, kind artifact-signature) of every HSS/LMS signature Purser checks. */
export const HSS_ALGORITHM = "hss-lms-sha256";
/** Purser's parameter set: two levels of LMS_SHA256_M32_H10 / LMOTS_SHA256_N32_W4. */
export const HSS_PARAMS = "hss-l2-h10w4-h10w4";
const LMS_H10 = 6 as LmsType;
const LMOTS_W4 = 3 as LmotsType;
const LOWER_BITS = 10;
/** How many signatures one key can make, ever. */
export const HSS_CAPACITY = 2 ** (2 * LOWER_BITS);
/** The length of every signature under HSS_PARAMS: u32 Nspk || LMS sig (2,508) || child key (56) || LMS sig (2,508). */
export const HSS_SIGNATURE_BYTES = 4 + 2508 + 56 + 2508;

/** The contexts a Purser HSS signature may carry: one per thing signed. */
export const HSS_CONTEXTS = {
  applianceImage: "purser.appliance-image/v1",
  keyFirmware: "purser.key-firmware/v1",
} as const;
const CONTEXT_RE = /^purser\.[a-z0-9.-]{1,80}\/v[0-9]{1,3}$/;

const PUB_TAG = "purser-hss-key-v1";
const SECRET_TAG = "purser-hss-secret-v1";
export const SIGNATURE_TAG = "purser-hss-signature-v1";
const SECRET_BYTES = 48; // SEED (32) || I (16)

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
export const sha256Hex = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
function unb64(s: string, len: number, what: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new Error(`${what}: not base64`);
  const b = new Uint8Array(Buffer.from(s, "base64"));
  if (b.length !== len || b64(b) !== s) throw new Error(`${what}: ${b.length} bytes, not ${len}`);
  return b;
}

/** The secret: SEED and I. Held only by the signing tool on the owner's offline machine. */
export interface HssSecret { seed: Uint8Array; I: Uint8Array }

/** The bytes a signature covers: the domain, the context and the message. */
export function framed(context: string, message: Uint8Array): Uint8Array {
  if (!CONTEXT_RE.test(context)) throw new Error(`not a Purser HSS context: ${JSON.stringify(context.slice(0, 90))}`);
  const c = enc.encode(context);
  return new Uint8Array(Buffer.concat([enc.encode("purser.hss/v1"), Uint8Array.of(0, c.length), c, message]));
}

const derive = (s: HssSecret, j: number, marker: number) => H(s.I, u32(j), Uint8Array.of(marker >> 8, marker & 0xff), Uint8Array.of(0xff), s.seed);
// The last top tree and the last second-level tree built, kept for the process (a few seconds each to build): nodes
// of a tree are public (every signature's path shows some), and they hold a reference to the secret this process has.
let lastTop: { id: string; tree: ReturnType<typeof lmsTree> } | null = null;
let lastChild: { id: string; tree: ReturnType<typeof lmsTree> } | null = null;
const secretId = (s: HssSecret) => sha256Hex(Buffer.concat([s.I, s.seed]));
/** Drop the kept trees and wipe their copies of the secret (the signing tool calls it when it is done). */
export function forgetTrees(): void {
  for (const t of [lastTop?.tree, lastChild?.tree]) t?.seed.fill(0);
  lastTop = lastChild = null;
}
function topTree(s: HssSecret) {
  const id = secretId(s);
  if (lastTop?.id !== id) lastTop = { id, tree: lmsTree(LMS_H10, LMOTS_W4, s.I.slice(), s.seed.slice()) };
  return lastTop.tree;
}
function childTree(s: HssSecret, j: number) {
  const id = `${secretId(s)}/${j}`;
  if (lastChild?.id !== id) lastChild = { id, tree: lmsTree(LMS_H10, LMOTS_W4, derive(s, j, 0xfffd).slice(0, 16), derive(s, j, 0xfffe)) };
  return lastChild.tree;
}

/** A new key from fresh randomness (or a given 48-byte secret, for tests): the secret and the 60-byte HSS public key. */
export function generateHssKey(secret?: Uint8Array): { secret: HssSecret; publicKey: Uint8Array } {
  const raw = secret ?? secureRandomBytes(SECRET_BYTES);
  if (raw.length !== SECRET_BYTES) throw new Error(`an HSS secret is ${SECRET_BYTES} bytes, not ${raw.length}`);
  const s = { seed: raw.slice(0, 32), I: raw.slice(32, 48) };
  return { secret: s, publicKey: publicKeyOf(s) };
}

export function publicKeyOf(s: HssSecret): Uint8Array {
  const out = new Uint8Array(HSS_PUBLIC_KEY_BYTES);
  out.set(u32(2), 0);
  out.set(topTree(s).publicKey, 4);
  return out;
}

export const keyId = (publicKey: Uint8Array): string => sha256Hex(publicKey);
export const formatPublicKey = (publicKey: Uint8Array): string => `${PUB_TAG} ${HSS_ALGORITHM} ${b64(publicKey)}\n`;
export const formatSecret = (s: HssSecret): string => `${SECRET_TAG} ${HSS_PARAMS} ${b64(Buffer.concat([s.seed, s.I]))}\n`;

export function parsePublicKey(text: string): Uint8Array {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== PUB_TAG) throw new Error(`not a Purser HSS public key (expected "${PUB_TAG} ${HSS_ALGORITHM} <base64>")`);
  if (parts[1] !== HSS_ALGORITHM) throw new Error(`the key is ${parts[1]}, not ${HSS_ALGORITHM}`);
  return unb64(parts[2]!, HSS_PUBLIC_KEY_BYTES, "HSS public key");
}

export function parseSecret(text: string): HssSecret {
  const parts = text.trim().split(/\s+/);
  // Never echo the text: it is the secret.
  if (parts.length !== 3 || parts[0] !== SECRET_TAG) throw new Error(`not a Purser HSS secret key (expected one line "${SECRET_TAG} ${HSS_PARAMS} <base64>")`);
  if (parts[1] !== HSS_PARAMS) throw new Error(`the secret key is for ${parts[1]}, not ${HSS_PARAMS}`);
  const raw = unb64(parts[2]!, SECRET_BYTES, "HSS secret key");
  return { seed: raw.slice(0, 32), I: raw.slice(32, 48) };
}

/**
 * The HSS signature at `index`. STATELESS: call it only with an index src/crypto/lms/state.ts has just reserved on disk
 * (journal, counter and state synced); called twice with one index and two messages, it gives the key away.
 * The randomizer of the second level is fresh unless a test passes one.
 */
export function signAtReservedIndex(s: HssSecret, index: number, context: string, message: Uint8Array, randomizer?: Uint8Array): Uint8Array {
  if (!Number.isSafeInteger(index) || index < 0 || index >= HSS_CAPACITY) throw new Error(`index ${index} is outside this key's ${HSS_CAPACITY} signatures`);
  const j = index >>> LOWER_BITS, q = index & ((1 << LOWER_BITS) - 1);
  const child = childTree(s, j);
  const top = lmsSign(topTree(s), j, child.publicKey, derive(s, j, 0xfffc));
  const bottom = lmsSign(child, q, framed(context, message), randomizer ?? secureRandomBytes(32));
  return new Uint8Array(Buffer.concat([u32(1), top, child.publicKey, bottom]));
}

/** A signature file: tag line, then "field: value" lines. The fields only explain a refusal; the decision is the HSS verification. */
export function formatSignatureFile(o: { context: string; publicKey: Uint8Array; index: number; message: Uint8Array; signature: Uint8Array }): string {
  return [
    SIGNATURE_TAG,
    `algorithm: ${HSS_ALGORITHM}`,
    `params: ${HSS_PARAMS}`,
    `context: ${o.context}`,
    `key-sha256: ${keyId(o.publicKey)}`,
    `index: ${o.index}`,
    `signed-sha256: ${sha256Hex(o.message)}`,
    `signature: ${b64(o.signature)}`,
    "",
  ].join("\n");
}

export type HssVerdict = { ok: true; index: number; summary: string } | { ok: false; reason: string };

/** The index an HSS signature under HSS_PARAMS was made at, from its two leaf indices. */
const indexOf = (q: number[]) => q[0]! * 2 ** LOWER_BITS + q[1]!;

/**
 * Verify a signature file over `message` with the pinned public key, for this context. Refused, fail closed: the
 * crypto-agility switch off for hss-lms-sha256, another algorithm, parameter set, context or key, another file
 * (its SHA-256), a signature that does not verify, or an index field that is not the index the signature carries.
 */
export function verifySignatureFile(message: Uint8Array, signatureFile: string, publicKey: Uint8Array, context: string): HssVerdict {
  const off = artifactSignatureRefusal(HSS_ALGORITHM);
  if (off) return { ok: false, reason: off };
  const lines = signatureFile.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines[0] !== SIGNATURE_TAG) return { ok: false, reason: `not a Purser HSS signature (first line is not "${SIGNATURE_TAG}")` };
  const fields = new Map<string, string>();
  for (const l of lines.slice(1)) {
    const m = /^([a-z0-9-]+): (\S+)$/.exec(l);
    if (!m || fields.has(m[1]!)) return { ok: false, reason: "the signature file is malformed" };
    fields.set(m[1]!, m[2]!);
  }
  if (fields.get("algorithm") !== HSS_ALGORITHM) return { ok: false, reason: `the signature is ${fields.get("algorithm") ?? "of no algorithm"}, not ${HSS_ALGORITHM}` };
  if (fields.get("params") !== HSS_PARAMS) return { ok: false, reason: `the parameter set is ${fields.get("params") ?? "none"}, not ${HSS_PARAMS}` };
  if (fields.get("context") !== context) return { ok: false, reason: `the signature is for ${fields.get("context") ?? "no context"}, not ${context}` };
  const id = keyId(publicKey);
  if (fields.get("key-sha256") !== id) return { ok: false, reason: `signed by another key (${(fields.get("key-sha256") ?? "none").slice(0, 16)}…), not the pinned key ${id.slice(0, 16)}…` };
  if (fields.get("signed-sha256") !== sha256Hex(message)) return { ok: false, reason: "the file is not the one that was signed (its SHA-256 differs)" };
  let sig: Uint8Array;
  try { sig = unb64(fields.get("signature") ?? "", HSS_SIGNATURE_BYTES, "signature"); } catch (e) { return { ok: false, reason: (e as Error).message }; }
  const v = hssVerify(publicKey, framed(context, message), sig);
  if (!v.ok) return { ok: false, reason: `the HSS signature does not verify: ${v.reason}` };
  const index = indexOf(v.q);
  if (fields.get("index") !== String(index)) return { ok: false, reason: `the file says index ${fields.get("index") ?? "none"}; the signature was made at index ${index}` };
  return { ok: true, index, summary: `OK: signed with ${HSS_ALGORITHM} (RFC 8554 HSS, ${HSS_PARAMS}; SP 800-208) by the key ${id.slice(0, 16)}…, index ${index}, context ${context}` };
}

/**
 * Two signature files that share an index over different files: the one-time key at that index signed twice, so the
 * whole key must be treated as compromised (RFC 8554 section 4.1). Read from the published signatures, it catches a
 * reuse that a restored machine made, which no local state can.
 */
export function findIndexReuse(signatures: readonly { name: string; index: number; signedSha256: string }[]): { index: number; names: string[] }[] {
  const by = new Map<number, { name: string; signedSha256: string }[]>();
  for (const s of signatures) by.set(s.index, [...(by.get(s.index) ?? []), s]);
  return [...by].filter(([, v]) => new Set(v.map((x) => x.signedSha256)).size > 1).map(([index, v]) => ({ index, names: v.map((x) => x.name) }));
}

/** The fields of a signature file, read without verifying (for findIndexReuse and status lines). */
export function signatureFileFields(text: string): { index: number; signedSha256: string; keySha256: string } | null {
  const get = (f: string) => new RegExp(`^${f}: (\\S+)$`, "m").exec(text)?.[1];
  const index = Number(get("index"));
  const signedSha256 = get("signed-sha256"), keySha256 = get("key-sha256");
  if (!text.startsWith(`${SIGNATURE_TAG}\n`) || !Number.isSafeInteger(index) || index < 0 || !signedSha256 || !keySha256) return null;
  return { index, signedSha256, keySha256 };
}
