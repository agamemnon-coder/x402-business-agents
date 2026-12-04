// Dual-implementation ML-DSA verification (4 Dec; docs/security/pq-assurance.md). Purser verifies ML-DSA (FIPS 204)
// with @noble/post-quantum, pure JavaScript and not independently audited. A verification bug there (a missing hint
// check, a norm bound off by one) would let a forged signature pass, and a forged passkey signature is a forged CFO
// approval. So where a second, independent implementation is at hand, a signature counts only when BOTH accept it:
//
//   noble   @noble/post-quantum (the caller hands its ml_dsaXX object in; this module imports no library)
//   native  the platform's C implementation through node:crypto: crypto.verify(null, message, key, signature) over the
//           key imported as its SubjectPublicKeyInfo (RFC 9881: the NIST OID, no parameters, the raw key as the BIT
//           STRING). OpenSSL 3.5 in Node; BoringSSL in Cloudflare's workerd (builds of December 2026 and later).
//
// Agreement is the answer. Disagreement is refused (false, fail closed, whichever side said yes) and reported as an
// integrity alarm (onPqDisagreement; by default one JSON line on stderr), so a flaw in one library cannot let a forgery
// through on its own: it has to be in both.
//
// Where the native side can do it is found out, never assumed, by a self-test the first time each parameter set is
// checked: a key and two signatures made with noble from a fixed seed (deterministic signing), which the native side
// must accept, with a changed byte refused. What was found on 4 Dec 2026 (docs/security/pq-assurance.md):
//   Node 22.23.5 (OpenSSL 3.5.9)  verifies ML-DSA-44/65/87 through createPublicKey and crypto.verify (undocumented in
//                                 Node 22) but ignores a FIPS 204 context string (verifies as if it were empty)
//   Node 24 (OpenSSL 3.5.x)       documents ML-DSA (key types 'ml-dsa-44', 'ml-dsa-65', 'ml-dsa-87') and `context`
//   workerd 1.20261201 (BoringSSL) verifies ML-DSA-44/65/87 with an empty context; refuses the context option
//   workerd 1.20260730            cannot import an ML-DSA key: noble alone, as before
// So the self-test also checks that a signature under a context verifies under that context only; where it does not, a
// signature with a non-empty context is checked by noble alone, and said so (pqVerifyStatus).
//
// On by default where both are available; PURSER_PQ_DUAL_VERIFY=off (or setPqDualVerify("off")) turns it off.

import type { SecurityKind } from "../lib/securityEvents.js";

export type MlDsaLevel = 44 | 65 | 87;

/** The part of a noble ML-DSA object (ml_dsa44, ml_dsa65, ml_dsa87) this module calls. */
export interface NobleMlDsa {
  keygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  sign(msg: Uint8Array, secretKey: Uint8Array, opts?: { context?: Uint8Array; extraEntropy?: Uint8Array | false }): Uint8Array;
  verify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array, opts?: { context?: Uint8Array }): boolean;
}

/** FIPS 204 Table 2 sizes and the RFC 9881 OIDs. */
export const ML_DSA_LEVELS: Readonly<Record<MlDsaLevel, { name: string; publicKey: number; signature: number; oid: string }>> = {
  44: { name: "ML-DSA-44", publicKey: 1312, signature: 2420, oid: "2.16.840.1.101.3.4.3.17" },
  65: { name: "ML-DSA-65", publicKey: 1952, signature: 3309, oid: "2.16.840.1.101.3.4.3.18" },
  87: { name: "ML-DSA-87", publicKey: 2592, signature: 4627, oid: "2.16.840.1.101.3.4.3.19" },
};

/** What the native side can do here for one parameter set: verify, and honour a context string; or why not. */
export interface NativeMlDsa { verify: boolean; context: boolean; why?: string }

/** A disagreement between the two implementations: an integrity alarm. No secret: public key prefix and lengths only. */
export interface PqDisagreement {
  kind: Extract<SecurityKind, "integrity.alarm">;
  event: "pq.verify_disagreement" | "pq.self_test_failed";
  alg: string;
  where: string;
  noble: boolean | null;
  native: boolean | null;
  context_bytes: number;
  message_bytes: number;
  public_key_prefix: string;
  at: string;
}

type Mode = "on" | "off";
let override: Mode | null = null;
const caps = new Map<MlDsaLevel, NativeMlDsa>();
const counts = { dual: 0, single: 0, agreed: 0, disagreements: 0 };
const listeners = new Set<(e: PqDisagreement) => void>();

/** The setting: on unless PURSER_PQ_DUAL_VERIFY is off (or 0 / false), or setPqDualVerify said otherwise. */
export function pqDualMode(): Mode {
  if (override) return override;
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PURSER_PQ_DUAL_VERIFY;
  return env !== undefined && /^(off|0|false|no)$/i.test(env.trim()) ? "off" : "on";
}

/** Sets the mode for this process (tests, a configuration that reads it elsewhere); null goes back to the environment. */
export function setPqDualVerify(mode: Mode | null): void {
  override = mode;
}

/** Hears every disagreement and failed self-test (the runner's or the Worker's security log). Returns the unsubscribe. */
export function onPqDisagreement(listener: (e: PqDisagreement) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function alarm(e: Omit<PqDisagreement, "kind" | "at">): void {
  const ev: PqDisagreement = { kind: "integrity.alarm", at: new Date().toISOString(), ...e };
  if (listeners.size === 0) console.error(JSON.stringify(ev));
  for (const l of listeners) {
    try { l(ev); } catch { /* a listener cannot stop the refusal */ }
  }
}

interface NodeCryptoPart {
  createPublicKey(o: { key: Uint8Array; format: "der"; type: "spki" }): unknown;
  verify(alg: null, data: Uint8Array, key: unknown, sig: Uint8Array): boolean;
}

/** node:crypto where there is one (Node; a Worker with nodejs_compat has one, without ML-DSA), else null. */
function nodeCrypto(): NodeCryptoPart | null {
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const c = p?.getBuiltinModule?.("node:crypto") as Partial<NodeCryptoPart> | undefined;
    return c && typeof c.createPublicKey === "function" && typeof c.verify === "function" ? (c as NodeCryptoPart) : null;
  } catch {
    return null;
  }
}

/** DER: a tag, its length and its contents. */
function der(tag: number, body: Uint8Array): Uint8Array {
  const n = body.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  const out = new Uint8Array(1 + len.length + n);
  out[0] = tag;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

function oidBytes(oid: string): Uint8Array {
  const arcs = oid.split(".").map(Number);
  const out: number[] = [];
  for (const arc of [arcs[0]! * 40 + arcs[1]!, ...arcs.slice(2)]) {
    const b = [arc & 0x7f];
    for (let v = arc >>> 7; v > 0; v >>>= 7) b.unshift((v & 0x7f) | 0x80);
    out.push(...b);
  }
  return Uint8Array.from(out);
}

/** The SubjectPublicKeyInfo of a raw ML-DSA public key (RFC 9881 section 4). */
export function mlDsaSpkiDer(level: MlDsaLevel, publicKey: Uint8Array): Uint8Array {
  const bits = new Uint8Array(1 + publicKey.length);
  bits.set(publicKey, 1);
  const alg = der(0x30, der(0x06, oidBytes(ML_DSA_LEVELS[level].oid)));
  const spk = der(0x03, bits);
  const body = new Uint8Array(alg.length + spk.length);
  body.set(alg, 0);
  body.set(spk, alg.length);
  return der(0x30, body);
}

/** The native verdict, or null when the key could not be imported. */
function nativeVerdict(c: NodeCryptoPart, level: MlDsaLevel, pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, context: Uint8Array | undefined): boolean | null {
  let key: unknown;
  try {
    key = c.createPublicKey({ key: mlDsaSpkiDer(level, pub), format: "der", type: "spki" });
  } catch {
    return null;
  }
  try {
    return c.verify(null, msg, context && context.length > 0 ? { key, context } : key, sig) === true;
  } catch {
    return false; // the native side refused the signature's shape (or the option): a rejection
  }
}

/** The first 8 bytes of a public key, hex: enough to find the key, nothing secret. */
const hex8 = (u: Uint8Array) => Array.from(u.subarray(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");

const SELF_TEST_SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const enc = new TextEncoder();

/** Finds out, once per parameter set, what the native side verifies here (the self-test above). */
function capability(level: MlDsaLevel, noble: NobleMlDsa): NativeMlDsa {
  const known = caps.get(level);
  if (known) return known;
  const c = nodeCrypto();
  let cap: NativeMlDsa;
  if (!c) cap = { verify: false, context: false, why: "no node:crypto here" };
  else {
    const p = ML_DSA_LEVELS[level];
    // First the key import alone (no signing): where there is no native ML-DSA (an older workerd or OpenSSL) it ends here.
    let imported = false;
    try { c.createPublicKey({ key: mlDsaSpkiDer(level, new Uint8Array(p.publicKey)), format: "der", type: "spki" }); imported = true; } catch { /* no ML-DSA */ }
    if (!imported) cap = { verify: false, context: false, why: `node:crypto here cannot import an ${p.name} key` };
    else {
      try {
        const { publicKey, secretKey } = noble.keygen(SELF_TEST_SEED);
        const msg = enc.encode("purser/pq-verify/self-test/v1"), ctx = enc.encode("purser.pq-verify/self-test");
        const plain = noble.sign(msg, secretKey, { extraEntropy: false });
        const withCtx = noble.sign(msg, secretKey, { context: ctx, extraEntropy: false });
        const broken = plain.slice();
        broken[broken.length >> 1]! ^= 0x01;
        const plainOk = nativeVerdict(c, level, publicKey, msg, plain, undefined) === true;
        const brokenRefused = nativeVerdict(c, level, publicKey, msg, broken, undefined) === false;
        if (!plainOk || !brokenRefused) {
          cap = { verify: false, context: false, why: `the native ${p.name} failed the self-test (valid ${plainOk ? "accepted" : "REFUSED"}, changed ${brokenRefused ? "refused" : "ACCEPTED"})` };
          alarm({ event: "pq.self_test_failed", alg: p.name, where: "self-test", noble: null, native: plainOk, context_bytes: 0, message_bytes: msg.length, public_key_prefix: hex8(publicKey) });
        } else {
          const ctxHonoured = nativeVerdict(c, level, publicKey, msg, withCtx, ctx) === true
            && nativeVerdict(c, level, publicKey, msg, withCtx, enc.encode("purser.pq-verify/other")) === false
            && nativeVerdict(c, level, publicKey, msg, withCtx, undefined) === false;
          cap = ctxHonoured ? { verify: true, context: true } : { verify: true, context: false, why: "this node:crypto does not honour a FIPS 204 context string (Node 22 ignores it, workerd refuses it): signatures under a context are checked by noble alone" };
        }
      } catch (e) {
        cap = { verify: false, context: false, why: `self-test could not run: ${(e as Error).message}` };
      }
    }
  }
  caps.set(level, cap);
  return cap;
}

/** A verification request: the raw public key, the message, the signature and the FIPS 204 context (none: empty). */
export interface MlDsaCheck {
  level: MlDsaLevel;
  publicKey: Uint8Array;
  message: Uint8Array;
  signature: Uint8Array;
  context?: Uint8Array;
  /** noble's object for this parameter set (ml_dsa44, ml_dsa65 or ml_dsa87). */
  noble: NobleMlDsa;
  /** Who asks, for the alarm: "passkey", "checkpoint", "intent", ... */
  where: string;
}

/**
 * Whether the ML-DSA signature verifies: noble's verdict, and where the native side can check it too, both must accept
 * (fail closed on disagreement, reported). Never throws: a malformed key, signature or context is false.
 */
export function mlDsaVerifyDual(r: MlDsaCheck): boolean {
  const p = ML_DSA_LEVELS[r.level];
  if (!p || !(r.publicKey instanceof Uint8Array) || !(r.signature instanceof Uint8Array) || !(r.message instanceof Uint8Array)) return false;
  if (r.publicKey.length !== p.publicKey || r.signature.length !== p.signature) return false;
  const ctx = r.context ?? new Uint8Array(0);
  if (!(ctx instanceof Uint8Array) || ctx.length > 255) return false; // FIPS 204: a context is at most 255 bytes
  let nobleSays: boolean;
  try {
    nobleSays = r.noble.verify(r.signature, r.message, r.publicKey, ctx.length > 0 ? { context: ctx } : undefined) === true;
  } catch {
    nobleSays = false;
  }
  let cap: NativeMlDsa;
  try {
    cap = pqDualMode() === "off" ? { verify: false, context: false } : capability(r.level, r.noble);
  } catch {
    cap = { verify: false, context: false };
  }
  const c = cap.verify && (ctx.length === 0 || cap.context) ? nodeCrypto() : null;
  if (!c) {
    counts.single++;
    return nobleSays;
  }
  // The native side passed the self-test here, so a key it will not import (noble took it) is a disagreement, not a skip.
  const nativeSays = nativeVerdict(c, r.level, r.publicKey, r.message, r.signature, ctx) === true;
  counts.dual++;
  if (nativeSays === nobleSays) {
    counts.agreed++;
    return nobleSays;
  }
  counts.disagreements++;
  alarm({ event: "pq.verify_disagreement", alg: p.name, where: r.where, noble: nobleSays, native: nativeSays, context_bytes: ctx.length, message_bytes: r.message.length, public_key_prefix: hex8(r.publicKey) });
  return false;
}

/** What dual verification does here: the mode, the native side per parameter set (once probed), and the counts so far. */
export function pqVerifyStatus(): { mode: Mode; native: Partial<Record<MlDsaLevel, NativeMlDsa>>; counts: typeof counts } {
  return { mode: pqDualMode(), native: Object.fromEntries(caps) as Partial<Record<MlDsaLevel, NativeMlDsa>>, counts: { ...counts } };
}

/** Tests: forget what the self-test found and the counts. */
export function resetPqVerifyForTests(): void {
  caps.clear();
  counts.dual = counts.single = counts.agreed = counts.disagreements = 0;
}
