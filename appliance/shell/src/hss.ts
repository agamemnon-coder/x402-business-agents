// HSS/LMS signature verification (RFC 8554, Leighton-Micali hash-based signatures; NIST SP 800-208), SHA-256 with
// n = 32 only. The Updates centre checks a release's SHA256SUMS.hss.sig with it, beside the SLH-DSA signature: two
// independent hash-based schemes, so a flaw in one does not let a forged release through. Fedora 45's OpenSSL has no
// LMS, so this is done here, in TypeScript, with node:crypto's SHA-256 and nothing else.
//
// Verification only: the signing key is the owner's, offline (appliance/KEYS.md). Everything is parsed with fixed
// sizes; anything that does not parse is a refusal, never an exception that could be read as "no signature".
import { createHash } from "node:crypto";

const N = 32;
/** LMS_SHA256_M32_H5..H25 (RFC 8554 table 2): type → tree height. */
export const LMS_TYPES: Readonly<Record<number, number>> = { 5: 5, 6: 10, 7: 15, 8: 20, 9: 25 };
/** LMOTS_SHA256_N32_W1..W8 (RFC 8554 table 1): type → w, p, ls. */
export const LMOTS_TYPES: Readonly<Record<number, { w: number; p: number; ls: number }>> = {
  1: { w: 1, p: 265, ls: 7 }, 2: { w: 2, p: 133, ls: 6 }, 3: { w: 4, p: 67, ls: 4 }, 4: { w: 8, p: 34, ls: 0 },
};
const D_PBLC = 0x8080, D_MESG = 0x8181, D_LEAF = 0x8282, D_INTR = 0x8383;

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const H = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();

export function coef(s: Buffer, i: number, w: number): number {
  return ((1 << w) - 1) & (s[Math.floor((i * w) / 8)]! >> (8 - (w * (i % (8 / w)) + w)));
}
export function checksum(q: Buffer, w: number, ls: number): Buffer {
  let sum = 0;
  for (let i = 0; i < (N * 8) / w; i++) sum += (1 << w) - 1 - coef(q, i, w);
  return u16(sum << ls);
}

class Reader {
  off = 0;
  constructor(readonly b: Buffer) {}
  take(n: number): Buffer { if (this.off + n > this.b.length) throw new Error("short"); const s = this.b.subarray(this.off, this.off + n); this.off += n; return s; }
  u32(): number { return this.take(4).readUInt32BE(0); }
}

/** The LM-OTS public key candidate Kc from a signature (RFC 8554 algorithm 4b). */
export function lmotsCandidate(I: Buffer, q: number, sig: Buffer, message: Buffer, expectType: number): Buffer {
  const r = new Reader(sig);
  const type = r.u32();
  if (type !== expectType) throw new Error("the LM-OTS type differs from the key's");
  const t = LMOTS_TYPES[type];
  if (!t) throw new Error("unknown LM-OTS type");
  const C = r.take(N);
  const Q = H(I, u32(q), u16(D_MESG), C, message);
  const QC = Buffer.concat([Q, checksum(Q, t.w, t.ls)]);
  const z: Buffer[] = [];
  for (let i = 0; i < t.p; i++) {
    let tmp = r.take(N);
    for (let j = coef(QC, i, t.w); j < (1 << t.w) - 1; j++) tmp = H(I, u32(q), u16(i), Buffer.from([j]), tmp);
    z.push(tmp);
  }
  if (r.off !== sig.length) throw new Error("trailing bytes after the LM-OTS signature");
  return H(I, u32(q), u16(D_PBLC), ...z);
}

export function lmotsSigLength(type: number): number { const t = LMOTS_TYPES[type]; if (!t) throw new Error("unknown LM-OTS type"); return 4 + N + t.p * N; }

/** One LMS signature over `message` under the LMS public key `pub` (type || otstype || I || T1). */
export function lmsVerify(pub: Buffer, sig: Buffer, message: Buffer): boolean {
  try {
    const pk = new Reader(pub);
    const type = pk.u32(), otsType = pk.u32(), I = pk.take(16), T1 = pk.take(N);
    if (pk.off !== pub.length) return false;
    const h = LMS_TYPES[type];
    if (h === undefined) return false;
    const r = new Reader(sig);
    const q = r.u32();
    if (q >= 2 ** h) return false;
    const ots = r.take(lmotsSigLength(otsType));
    if (r.u32() !== type) return false;
    const path: Buffer[] = [];
    for (let i = 0; i < h; i++) path.push(r.take(N));
    if (r.off !== sig.length) return false;
    const Kc = lmotsCandidate(I, q, ots, message, otsType);
    let node = 2 ** h + q;
    let tmp = H(I, u32(node), u16(D_LEAF), Kc);
    for (let i = 0; node > 1; i++, node = Math.floor(node / 2)) {
      tmp = node % 2 === 1 ? H(I, u32(Math.floor(node / 2)), u16(D_INTR), path[i]!, tmp) : H(I, u32(Math.floor(node / 2)), u16(D_INTR), tmp, path[i]!);
    }
    return tmp.equals(T1);
  } catch {
    return false;
  }
}

/** The byte length of an LMS signature that starts at `off` (its types are inside it). */
function lmsSigLengthAt(b: Buffer, off: number): number {
  const otsType = b.readUInt32BE(off + 4);
  const otsLen = lmotsSigLength(otsType);
  const type = b.readUInt32BE(off + 4 + otsLen);
  const h = LMS_TYPES[type];
  if (h === undefined) throw new Error("unknown LMS type");
  return 4 + otsLen + 4 + h * N;
}
const LMS_PUB_LEN = 4 + 4 + 16 + N;

/** An HSS signature (u32 Nspk || (lms_sig || lms_pub) * Nspk || lms_sig) under an HSS public key (u32 L || lms_pub). */
export function hssVerify(hssPub: Buffer, sig: Buffer, message: Buffer): boolean {
  try {
    if (hssPub.length !== 4 + LMS_PUB_LEN) return false;
    const L = hssPub.readUInt32BE(0);
    if (L < 1 || L > 8) return false;
    let key = hssPub.subarray(4);
    const nspk = sig.readUInt32BE(0);
    if (nspk !== L - 1) return false;
    let off = 4;
    for (let i = 0; i < nspk; i++) {
      const sl = lmsSigLengthAt(sig, off);
      const s = sig.subarray(off, off + sl); off += sl;
      const next = sig.subarray(off, off + LMS_PUB_LEN); off += LMS_PUB_LEN;
      if (next.length !== LMS_PUB_LEN || !lmsVerify(key, s, next)) return false;
      key = next;
    }
    const last = sig.subarray(off);
    if (last.length !== lmsSigLengthAt(sig, off)) return false;
    return lmsVerify(key, last, message);
  } catch {
    return false;
  }
}
