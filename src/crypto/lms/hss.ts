// Leighton-Micali hash-based signatures (RFC 8554; NIST SP 800-208, section 4 and 5): LM-OTS, LMS and HSS, SHA-256
// with n = m = 32 bytes only (the parameter sets RFC 8554 defines and SP 800-208 approves; the SHA-256/192 and SHAKE256
// sets of SP 800-208 are refused here, as is every type this file does not list). No dependency: every hash is
// node:crypto's SHA-256, so the scheme rests on SHA-256 alone, as SLH-DSA-SHA2 does.
//
// Verification is what Purser needs everywhere (an appliance image, a Purser Key firmware image): hssVerify, strict,
// never throws, with a reason for every refusal. test/lms-rfc8554.test.ts holds it to RFC 8554 Appendix F's two test
// cases byte for byte, and holds the signing primitives below to Test Case 2, whose private seeds the RFC publishes.
//
// Signing is STATEFUL: an LM-OTS key (one leaf, index q) must never sign two different messages, or anyone holding both
// signatures can forge (RFC 8554 section 4.1; SP 800-208 section 9.1). These primitives do not keep that state and
// must never be called with an index that is not freshly reserved: the only caller is src/crypto/lms/state.ts's
// signer, which reserves the index on disk (journal, monotonic counter, state, each synced) before it signs.
//
// Private keys follow RFC 8554 Appendix A: x_q[i] = H(I || u32str(q) || u16str(i) || u8str(0xff) || SEED).

import { createHash, hash } from "node:crypto";

const D_PBLC = 0x8080;
const D_MESG = 0x8181;
const D_LEAF = 0x8282;
const D_INTR = 0x8383;

/** LM-OTS parameter sets (RFC 8554 section 4.1, Table 1): n bytes per hash, Winternitz w, p chains, checksum shift ls. */
export const LMOTS_TYPES = {
  1: { name: "LMOTS_SHA256_N32_W1", n: 32, w: 1, p: 265, ls: 7 },
  2: { name: "LMOTS_SHA256_N32_W2", n: 32, w: 2, p: 133, ls: 6 },
  3: { name: "LMOTS_SHA256_N32_W4", n: 32, w: 4, p: 67, ls: 4 },
  4: { name: "LMOTS_SHA256_N32_W8", n: 32, w: 8, p: 34, ls: 0 },
} as const;
/** LMS parameter sets (RFC 8554 section 5.1, Table 2): m bytes per node, tree height h. */
export const LMS_TYPES = {
  5: { name: "LMS_SHA256_M32_H5", m: 32, h: 5 },
  6: { name: "LMS_SHA256_M32_H10", m: 32, h: 10 },
  7: { name: "LMS_SHA256_M32_H15", m: 32, h: 15 },
  8: { name: "LMS_SHA256_M32_H20", m: 32, h: 20 },
  9: { name: "LMS_SHA256_M32_H25", m: 32, h: 25 },
} as const;
export type LmotsType = keyof typeof LMOTS_TYPES;
export type LmsType = keyof typeof LMS_TYPES;
const isLmots = (t: number): t is LmotsType => Object.hasOwn(LMOTS_TYPES, t);
const isLms = (t: number): t is LmsType => Object.hasOwn(LMS_TYPES, t);

/** HSS allows 1 to 8 levels (RFC 8554 section 6). */
export const HSS_MAX_LEVELS = 8;
/** An LMS public key: u32 type || u32 otstype || I (16) || T[1] (32). */
export const LMS_PUBLIC_KEY_BYTES = 56;
/** An HSS public key: u32 L || the top LMS public key. */
export const HSS_PUBLIC_KEY_BYTES = 60;

export const u32 = (x: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, x >>> 0); return b; };
const u16 = (x: number): Uint8Array => Uint8Array.of((x >>> 8) & 0xff, x & 0xff);
const u8 = (x: number): Uint8Array => Uint8Array.of(x & 0xff);
const readU32 = (b: Uint8Array, at: number): number => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);

/** SHA-256 over the concatenation of the parts. */
export function H(...parts: Uint8Array[]): Uint8Array {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
}

const equal = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
};

/**
 * Walk chain i of leaf q from `from` (step `start`) to step `end`: tmp = H(I || u32str(q) || u16str(i) || u8str(j) || tmp)
 * for j = start .. end - 1 (RFC 8554 Algorithms 1, 3 and 4b). One 55-byte buffer is reused and node:crypto's one-shot
 * hash is used: the walk is most of the work (a height-10, w = 4 tree is about a million of these).
 */
function chain(I: Uint8Array, q: number, i: number, from: Uint8Array, start: number, end: number): Uint8Array {
  const buf = Buffer.alloc(55);
  buf.set(I, 0);
  buf.writeUInt32BE(q, 16);
  buf.writeUInt16BE(i, 20);
  buf.set(from, 23);
  for (let j = start; j < end; j++) {
    buf[22] = j;
    buf.set(hash("sha256", buf, "buffer"), 23);
  }
  return new Uint8Array(buf.subarray(23));
}

/** coef(S, i, w): the i-th w-bit digit of S, most significant first (RFC 8554 section 3.1.3). */
function coef(S: Uint8Array, i: number, w: number): number {
  return ((1 << w) - 1) & (S[Math.floor((i * w) / 8)]! >> (8 - (w * (i % (8 / w)) + w)));
}

/** Q || Cksm(Q) (RFC 8554 section 4.4): the digits each chain is walked by. */
function digits(Q: Uint8Array, t: LmotsType): number[] {
  const { n, w, p, ls } = LMOTS_TYPES[t];
  let sum = 0;
  for (let i = 0; i < (n * 8) / w; i++) sum += (1 << w) - 1 - coef(Q, i, w);
  const S = new Uint8Array(n + 2);
  S.set(Q);
  S.set(u16((sum << ls) & 0xffff), n);
  return Array.from({ length: p }, (_, i) => coef(S, i, w));
}

/** The length of an LM-OTS signature of this type: u32 type || C || y[0..p-1]. */
export const lmotsSignatureBytes = (t: LmotsType): number => 4 + LMOTS_TYPES[t].n * (LMOTS_TYPES[t].p + 1);
/** The length of an LMS signature: u32 q || LM-OTS signature || u32 type || path[0..h-1]. */
export const lmsSignatureBytes = (t: LmsType, ots: LmotsType): number => 4 + lmotsSignatureBytes(ots) + 4 + LMS_TYPES[t].h * LMS_TYPES[t].m;

/** The candidate LM-OTS public key a signature implies (RFC 8554 section 4.6, Algorithm 4b). */
function lmotsCandidate(t: LmotsType, I: Uint8Array, q: number, message: Uint8Array, C: Uint8Array, y: Uint8Array[]): Uint8Array {
  const { w, p } = LMOTS_TYPES[t];
  const Q = H(I, u32(q), u16(D_MESG), C, message);
  const a = digits(Q, t);
  const z: Uint8Array[] = [];
  const top = (1 << w) - 1;
  for (let i = 0; i < p; i++) {
    z.push(chain(I, q, i, y[i]!, a[i]!, top));
  }
  return H(I, u32(q), u16(D_PBLC), ...z);
}

export interface ParsedLmsSignature { q: number; otsType: LmotsType; C: Uint8Array; y: Uint8Array[]; lmsType: LmsType; path: Uint8Array[]; bytes: number }

/** Parse one LMS signature at the front of `b` (its length follows from its own types), or a reason. */
export function parseLmsSignature(b: Uint8Array): ParsedLmsSignature | string {
  if (b.length < 8) return "an LMS signature is shorter than its header";
  const q = readU32(b, 0);
  const ots = readU32(b, 4);
  if (!isLmots(ots)) return `LM-OTS type ${ots} is not supported (SHA-256, n = 32 only: types 1 to 4)`;
  const { n, p } = LMOTS_TYPES[ots];
  const otsEnd = 4 + lmotsSignatureBytes(ots);
  if (b.length < otsEnd + 4) return "an LMS signature is shorter than its LM-OTS signature says";
  const lt = readU32(b, otsEnd);
  if (!isLms(lt)) return `LMS type ${lt} is not supported (SHA-256, m = 32 only: types 5 to 9)`;
  const { h, m } = LMS_TYPES[lt];
  const bytes = lmsSignatureBytes(lt, ots);
  if (b.length < bytes) return "an LMS signature is shorter than its types say";
  if (q >= 2 ** h) return `the leaf index q = ${q} is outside a tree of height ${h}`;
  const C = b.slice(8, 8 + n);
  const y = Array.from({ length: p }, (_, i) => b.slice(8 + n + i * n, 8 + n + (i + 1) * n));
  const path = Array.from({ length: h }, (_, i) => b.slice(otsEnd + 4 + i * m, otsEnd + 4 + (i + 1) * m));
  return { q, otsType: ots, C, y, lmsType: lt, path, bytes };
}

export interface ParsedLmsPublicKey { lmsType: LmsType; otsType: LmotsType; I: Uint8Array; T1: Uint8Array }

export function parseLmsPublicKey(b: Uint8Array): ParsedLmsPublicKey | string {
  if (b.length !== LMS_PUBLIC_KEY_BYTES) return `an LMS public key is ${LMS_PUBLIC_KEY_BYTES} bytes, not ${b.length}`;
  const lt = readU32(b, 0), ots = readU32(b, 4);
  if (!isLms(lt)) return `LMS type ${lt} is not supported (SHA-256, m = 32 only: types 5 to 9)`;
  if (!isLmots(ots)) return `LM-OTS type ${ots} is not supported (SHA-256, n = 32 only: types 1 to 4)`;
  return { lmsType: lt, otsType: ots, I: b.slice(8, 24), T1: b.slice(24, 56) };
}

/** RFC 8554 section 5.4.2 (Algorithm 6): an exact LMS signature over `message` under an LMS public key. */
export function lmsVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): { ok: true; q: number } | { ok: false; reason: string } {
  const pub = parseLmsPublicKey(publicKey);
  if (typeof pub === "string") return { ok: false, reason: pub };
  const sig = parseLmsSignature(signature);
  if (typeof sig === "string") return { ok: false, reason: sig };
  if (sig.bytes !== signature.length) return { ok: false, reason: `the LMS signature is ${signature.length} bytes; its types say ${sig.bytes}` };
  if (sig.lmsType !== pub.lmsType) return { ok: false, reason: `the signature's LMS type ${sig.lmsType} is not the key's ${pub.lmsType}` };
  if (sig.otsType !== pub.otsType) return { ok: false, reason: `the signature's LM-OTS type ${sig.otsType} is not the key's ${pub.otsType}` };
  const Kc = lmotsCandidate(sig.otsType, pub.I, sig.q, message, sig.C, sig.y);
  const h = LMS_TYPES[pub.lmsType].h;
  let node = 2 ** h + sig.q;
  let tmp = H(pub.I, u32(node), u16(D_LEAF), Kc);
  for (let i = 0; node > 1; i++, node = Math.floor(node / 2)) {
    tmp = node % 2 === 1
      ? H(pub.I, u32(Math.floor(node / 2)), u16(D_INTR), sig.path[i]!, tmp)
      : H(pub.I, u32(Math.floor(node / 2)), u16(D_INTR), tmp, sig.path[i]!);
  }
  return equal(tmp, pub.T1) ? { ok: true, q: sig.q } : { ok: false, reason: "the LMS signature does not verify (the computed root is not the key's)" };
}

export type HssCheck = { ok: true; levels: number; q: number[] } | { ok: false; reason: string };

/**
 * RFC 8554 section 6.3 (Algorithm 8): an HSS signature over `message` under an HSS public key. Exact: the signature
 * must be exactly as long as its levels say (nothing after it), Nspk + 1 must equal the key's L, and every level's
 * types must be ones this file supports. Returns each level's leaf index q (top first), so a signer's log can be
 * checked for an index used twice. Never throws.
 */
export function hssVerify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): HssCheck {
  try {
    if (!(publicKey instanceof Uint8Array) || !(message instanceof Uint8Array) || !(signature instanceof Uint8Array)) return { ok: false, reason: "not bytes" };
    if (publicKey.length !== HSS_PUBLIC_KEY_BYTES) return { ok: false, reason: `an HSS public key (SHA-256, m = 32) is ${HSS_PUBLIC_KEY_BYTES} bytes, not ${publicKey.length}` };
    const L = readU32(publicKey, 0);
    if (L < 1 || L > HSS_MAX_LEVELS) return { ok: false, reason: `the HSS key has ${L} levels (1 to ${HSS_MAX_LEVELS} allowed)` };
    if (signature.length < 4) return { ok: false, reason: "the HSS signature is shorter than its header" };
    const nspk = readU32(signature, 0);
    if (nspk + 1 !== L) return { ok: false, reason: `the signature has ${nspk + 1} level(s); the key has ${L}` };
    let key: Uint8Array = publicKey.slice(4);
    let at = 4;
    const qs: number[] = [];
    for (let level = 0; level < L; level++) {
      const sig = parseLmsSignature(signature.subarray(at));
      if (typeof sig === "string") return { ok: false, reason: `level ${level}: ${sig}` };
      const sigBytes = signature.slice(at, at + sig.bytes);
      at += sig.bytes;
      let signed: Uint8Array;
      if (level < L - 1) {
        if (signature.length < at + LMS_PUBLIC_KEY_BYTES) return { ok: false, reason: `level ${level}: the signed public key of level ${level + 1} is missing` };
        signed = signature.slice(at, at + LMS_PUBLIC_KEY_BYTES);
        at += LMS_PUBLIC_KEY_BYTES;
      } else {
        if (at !== signature.length) return { ok: false, reason: `the HSS signature has ${signature.length - at} byte(s) after its last level` };
        signed = message;
      }
      const v = lmsVerify(key, signed, sigBytes);
      if (!v.ok) return { ok: false, reason: `level ${level}: ${v.reason}` };
      qs.push(v.q);
      key = signed;
    }
    return { ok: true, levels: L, q: qs };
  } catch (e) {
    return { ok: false, reason: `the HSS signature could not be read: ${(e as Error).message}` };
  }
}

// --- Signing primitives (stateless: the caller owns the index; see the comment at the top) ---------------------------

/** RFC 8554 Appendix A: the i-th LM-OTS private element of leaf q. */
const x = (I: Uint8Array, q: number, i: number, seed: Uint8Array): Uint8Array => H(I, u32(q), u16(i), u8(0xff), seed);

/** The LM-OTS public key hash K of leaf q (RFC 8554 section 4.3, Algorithm 1 with Appendix A's private key). */
export function lmotsPublicKey(t: LmotsType, I: Uint8Array, q: number, seed: Uint8Array): Uint8Array {
  const { w, p } = LMOTS_TYPES[t];
  const top = (1 << w) - 1;
  const y: Uint8Array[] = [];
  for (let i = 0; i < p; i++) {
    y.push(chain(I, q, i, x(I, q, i, seed), 0, top));
  }
  return H(I, u32(q), u16(D_PBLC), ...y);
}

/** RFC 8554 section 4.5 (Algorithm 3): the LM-OTS signature of leaf q over `message`, with the randomizer C given. */
export function lmotsSign(t: LmotsType, I: Uint8Array, q: number, seed: Uint8Array, message: Uint8Array, C: Uint8Array): Uint8Array {
  const { n, p } = LMOTS_TYPES[t];
  if (C.length !== n) throw new Error(`the LM-OTS randomizer C is ${n} bytes, not ${C.length}`);
  const a = digits(H(I, u32(q), u16(D_MESG), C, message), t);
  const out = new Uint8Array(lmotsSignatureBytes(t));
  out.set(u32(t), 0);
  out.set(C, 4);
  for (let i = 0; i < p; i++) {
    out.set(chain(I, q, i, x(I, q, i, seed), 0, a[i]!), 4 + n + i * n);
  }
  return out;
}

/** One LMS tree, held whole in memory (2^(h+1) nodes): built for h <= 15 only (h = 10: 2,048 nodes, about 1 M hashes at w = 4). */
export interface LmsTree { lmsType: LmsType; otsType: LmotsType; I: Uint8Array; seed: Uint8Array; nodes: Uint8Array[]; publicKey: Uint8Array }

/** RFC 8554 section 5.3: every node of the tree T[1..2^(h+1)-1] and the LMS public key. */
export function lmsTree(lmsType: LmsType, otsType: LmotsType, I: Uint8Array, seed: Uint8Array): LmsTree {
  const { h } = LMS_TYPES[lmsType];
  if (h > 15) throw new Error(`a tree of height ${h} is not built here (at most 15)`);
  if (I.length !== 16) throw new Error(`the LMS identifier I is 16 bytes, not ${I.length}`);
  if (seed.length !== 32) throw new Error(`the LMS SEED is 32 bytes, not ${seed.length}`);
  const leaves = 2 ** h;
  const nodes: Uint8Array[] = new Array(2 * leaves);
  for (let q = 0; q < leaves; q++) nodes[leaves + q] = H(I, u32(leaves + q), u16(D_LEAF), lmotsPublicKey(otsType, I, q, seed));
  for (let r = leaves - 1; r >= 1; r--) nodes[r] = H(I, u32(r), u16(D_INTR), nodes[2 * r]!, nodes[2 * r + 1]!);
  const publicKey = new Uint8Array(LMS_PUBLIC_KEY_BYTES);
  publicKey.set(u32(lmsType), 0);
  publicKey.set(u32(otsType), 4);
  publicKey.set(I, 8);
  publicKey.set(nodes[1]!, 24);
  return { lmsType, otsType, I, seed, nodes, publicKey };
}

/** RFC 8554 section 5.4.1: the LMS signature of leaf q over `message`, with the LM-OTS randomizer C given. */
export function lmsSign(tree: LmsTree, q: number, message: Uint8Array, C: Uint8Array): Uint8Array {
  const { h, m } = LMS_TYPES[tree.lmsType];
  if (!Number.isSafeInteger(q) || q < 0 || q >= 2 ** h) throw new Error(`leaf index ${q} is outside a tree of height ${h}`);
  const ots = lmotsSign(tree.otsType, tree.I, q, tree.seed, message, C);
  const out = new Uint8Array(lmsSignatureBytes(tree.lmsType, tree.otsType));
  out.set(u32(q), 0);
  out.set(ots, 4);
  out.set(u32(tree.lmsType), 4 + ots.length);
  let node = 2 ** h + q;
  for (let i = 0; i < h; i++, node = Math.floor(node / 2)) out.set(tree.nodes[node ^ 1]!, 8 + ots.length + i * m);
  return out;
}
