// Threshold ML-DSA, a research prototype (docs/security/threshold-mldsa.md): t of n parties jointly produce ONE standard
// FIPS 204 ML-DSA signature, verifiable with one ordinary ML-DSA public key by an unmodified verifier
// (@noble/post-quantum's ml_dsa verify checks every signature before it leaves combine), while no machine holds the
// whole signing key after key generation.
//
// The scheme is the one of Celi, del Pino, Espitau, Niot and Prest, "Efficient Threshold ML-DSA" (USENIX Security 2026,
// IACR ePrint 2026/013, which supersedes ePrint 2025/1166 "Threshold Signatures Reloaded"), previewed to NIST's
// threshold call as "Mithril". Followed here figure by figure:
// - key generation (Fig. 5) with short replicated secret sharing: one ML-DSA-shaped secret s_I = (s1_I, s2_I) with
//   coefficients in [-η, η] for every set I of N-T+1 parties, held by exactly the members of I; the key is
//   t = Σ_I (A·s1_I + s2_I), published as a standard ML-DSA public key (ρ, t1). Any T parties hold every s_I; T-1 miss one.
//   A TRUSTED DEALER makes the shares in this prototype (dealerKeygen) and holds the whole key while it does so; the
//   paper's distributed key generation (Appendix D) is a later step, described in the doc, not implemented;
// - signing (Fig. 6) in three rounds per attempt, K instances in parallel: (1) each party samples its randomness from a
//   hyperball and publishes a hash of its commitments w_i = A·y1 + y2; (2) it reveals the w_i; (3) it checks every
//   party's w against its hash, derives the challenge c from μ and HighBits(Σ w_i) itself, and answers z_i = c·s_part + y
//   only if its own hyperball rejection test (HRej, Fig. 4) accepts. s_part is the sum of the s_I that the public,
//   deterministic partition (RSSRecover, Alg. 6 of the paper) assigns to it for this signing set;
// - combine (Fig. 7): z = Σ z_i, the hint from δ = w - (A·z - 2^d·c·t1), and the ML-DSA bounds (||z||∞ < γ1-β,
//   ||δ||∞ ≤ γ2, at most ω hints); the first of the K instances that passes is the signature (c̃, z, h).
// Parameters (r, r', K, ν) are the paper's Figures 9-11, aiming at a success probability of 1/2 per attempt.
//
// What this file adds, outside the paper's figures, each named in the doc:
// - a session id, the party id and the security level bound into every commitment hash, and a transcript digest every
//   response carries, so a coordinator who shows different commitment lists or messages to different signers is caught
//   by name (transcript_mismatch), as FROST's commitment_list_mismatch (src/crypto/frost/frost.ts);
// - identifiable aborts, optional: with the dealer's public verification shares t_I = A·s1_I + s2_I, combine recomputes
//   each party's z2 = w_i + c·t_part - A·z_i and refuses, naming the party, a response that is not short (bad_share).
//   Without them a bad response still never yields a signature: combine verifies the result and aborts. Publishing t_I
//   goes beyond the paper's security theorem (its adversary sees only (ρ, t1)); see the doc;
// - single-use signer state (state_reused) whose randomness is zeroed once answered, secrets kept out of JSON and
//   util.inspect, and every message from another party parsed with zod before use (CLAUDE.md, invariant 6).
//
// Behind the crypto-agility switch (src/config/cryptoAgility.ts, kind "threshold-signature"), whose committed list does
// not name it: every entry point refuses, naming the switch, unless the caller passes { lab: LAB }, the explicit
// acknowledgement that this is a research prototype. Nothing in Purser's money path imports this file
// (test/threshold-mldsa.test.ts holds that). Not constant-time: the hyperball sampler uses floating point (as the
// paper's Go proof of concept does) and the arithmetic is JavaScript numbers.

import { inspect } from "node:util";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import { cryptoRefusal } from "../../config/cryptoAgility.js";
import { secureRandomBytes } from "../random.js";
import {
  addVec, centered, concat, D, expandA, highBits, highBitsVec, infNorm, invNtt, matVec, ML_DSA, modQ, mulPolyVecCentered, N, newPoly, nttOf,
  packModQ, packSigned24, pkEncode, pointwise, power2RoundHigh, rejBoundedPoly, sampleInBall, shake256, sigEncode, subVec, unpackBits,
  unpackModQ, unpackSigned24, w1Encode, type Level, type MlDsaParams, type PolyVec,
} from "./mlDsaRing.js";

export type { Level } from "./mlDsaRing.js";

/** The ids the crypto-agility switch knows this prototype by (kind "threshold-signature"); none is on the committed list. */
export const THRESHOLD_SCHEME_IDS: Readonly<Record<Level, string>> = {
  44: "purser.thmldsa/ml-dsa-44/v0",
  65: "purser.thmldsa/ml-dsa-65/v0",
  87: "purser.thmldsa/ml-dsa-87/v0",
};
/** The acknowledgement a caller passes to run the prototype while the switch leaves it off. */
export const LAB = "research prototype: not on the money path" as const;
export interface Gate { lab?: typeof LAB }

export type ThresholdErrorCode =
  | "disabled" | "bad_parameters" | "too_few_participants" | "unknown_participant" | "not_a_participant" | "bad_message"
  | "commitment_mismatch" | "transcript_mismatch" | "state_reused" | "bad_share" | "no_valid_signature";

export class ThresholdMlDsaError extends Error {
  constructor(readonly code: ThresholdErrorCode, message: string, readonly parties: readonly number[] = []) {
    super(message);
    this.name = "ThresholdMlDsaError";
  }
}

/** Why the switch refuses this level's threshold scheme, or null when it is listed. */
export const thresholdSchemeRefusal = (level: Level): string | null => cryptoRefusal("threshold-signature", THRESHOLD_SCHEME_IDS[level]);

function gate(level: Level, g: Gate | undefined): void {
  const why = thresholdSchemeRefusal(level);
  if (why !== null && g?.lab !== LAB) throw new ThresholdMlDsaError("disabled", why);
}

// --- Parameters (the paper's Figures 9, 10, 11) ----------------------------------------------------------------------

/** [T, N, r, r', K] for each level; ν is per level. Transcribed from ePrint 2026/013, Appendix A. */
const TABLE: Readonly<Record<Level, { nu: number; rows: readonly (readonly [number, number, number, number, number])[] }>> = {
  44: { nu: 3, rows: [
    [2, 2, 252778, 252833, 2], [2, 3, 310060, 310138, 3], [3, 3, 246490, 246546, 4], [2, 4, 305919, 305997, 3], [3, 4, 279235, 279314, 7],
    [4, 4, 243463, 243519, 8], [2, 5, 285363, 285459, 3], [3, 5, 282800, 282912, 14], [4, 5, 259427, 259526, 30], [5, 5, 239924, 239981, 16],
    [2, 6, 300265, 300362, 4], [3, 6, 277014, 277139, 19], [4, 6, 268705, 268831, 74], [5, 6, 250590, 250686, 100], [6, 6, 219245, 219301, 37],
  ] },
  65: { nu: 6, rows: [
    [2, 2, 501495, 501613, 3], [2, 3, 540212, 540378, 5], [3, 3, 510387, 510504, 9], [2, 4, 540212, 540378, 6], [3, 4, 506761, 506928, 20],
    [4, 4, 433594, 433711, 26], [2, 5, 552371, 552575, 8], [3, 5, 552909, 553145, 62], [4, 5, 474331, 474535, 205], [5, 5, 425914, 426032, 78],
    [2, 6, 571208, 571412, 8], [3, 6, 536793, 537058, 95], [4, 6, 488704, 488969, 804], [5, 6, 461324, 461529, 1200], [6, 6, 414896, 415013, 250],
  ] },
  87: { nu: 7, rows: [
    [2, 2, 503119, 503192, 3], [2, 3, 631601, 631703, 4], [3, 3, 483107, 483180, 6], [2, 4, 632903, 633006, 4], [3, 4, 551752, 551854, 11],
    [4, 4, 487958, 488031, 14], [2, 5, 607694, 607820, 5], [3, 5, 577400, 577546, 26], [4, 5, 518384, 518510, 70], [5, 5, 468214, 468287, 35],
    [2, 6, 665106, 665232, 5], [3, 6, 577541, 577704, 39], [4, 6, 517689, 517853, 208], [5, 6, 479692, 479819, 295], [6, 6, 424124, 424197, 87],
  ] },
};

export interface ThresholdParams {
  ml: MlDsaParams;
  t: number;
  n: number;
  /** Parallel instances per attempt. */
  K: number;
  /** Expansion factor of the first l coordinates. */
  nu: number;
  /** Target ball radius. */
  r: number;
  /** Randomness ball radius. */
  rPrime: number;
  /** The paper's heuristic bound on ||(c·s1_part/ν, c·s2_part)||_2 (Section 3.4): an instance above it is not answered. */
  B: number;
  /** n·(l+k), the dimension of the hyperball. */
  dim: number;
}

const binom = (n: number, k: number): number => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return Math.round(c); };

export function thresholdParams(level: Level, t: number, n: number): ThresholdParams {
  if (!(level in TABLE)) throw new ThresholdMlDsaError("bad_parameters", `no threshold parameters for ML-DSA-${String(level)}`);
  const row = TABLE[level].rows.find(([T, NN]) => T === t && NN === n);
  if (!row) throw new ThresholdMlDsaError("bad_parameters", `the paper gives parameters for 2 ≤ t ≤ n ≤ 6, not t=${t}, n=${n}`);
  const ml = ML_DSA[level], nu = TABLE[level].nu;
  const variance = (ml.eta * (ml.eta + 1)) / 3;
  const B = 1.3 * Math.sqrt(ml.tau) * Math.sqrt(N * (ml.k + ml.l / (nu * nu)) * variance * Math.ceil(binom(n, t - 1) / t));
  return { ml, t, n, K: row[4], nu, r: row[2], rPrime: row[3], B, dim: N * (ml.l + ml.k) };
}

// --- Replicated secret sharing and its partition (the paper's Fig. 5 and Alg. 6) --------------------------------------

/** Every set of n-t+1 parties, as a bitmask, in increasing order: one secret each. */
export function subsetsOf(t: number, n: number): number[] {
  const out: number[] = [];
  for (let m = 1; m < 1 << n; m++) if (popcount(m) === n - t + 1) out.push(m);
  return out;
}
const popcount = (m: number): number => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };

/** Alg. 6's hard-coded optimal sharings for the signing set {0..t-1}, as bitmasks over slots (equal to the Go code's). */
const SHARING: Readonly<Record<string, readonly (readonly number[])[]>> = {
  "2,3": [[3, 5], [6]],
  "2,4": [[11, 13], [7, 14]],
  "3,4": [[3, 9], [6, 10], [12, 5]],
  "2,5": [[27, 29, 23], [30, 15]],
  "3,5": [[25, 11, 19, 13], [7, 14, 22, 26], [28, 21]],
  "4,5": [[3, 9, 17], [6, 10, 18], [12, 5, 20], [24]],
  "2,6": [[61, 47, 55], [62, 31, 59]],
  "3,6": [[27, 23, 43, 57, 39], [51, 58, 46, 30, 54], [45, 53, 29, 15, 60]],
  "4,6": [[19, 13, 35, 7, 49], [42, 26, 38, 50, 22], [52, 21, 44, 28, 37], [25, 11, 14, 56, 41]],
  "5,6": [[3, 5, 33], [6, 10, 34], [12, 20, 36], [9, 24, 40], [48, 17, 18]],
};

/** RSSRecover(act): which secrets (bitmasks over parties) each signer of `act` uses. Public and deterministic. */
export function partitionFor(t: number, n: number, act: readonly number[]): Map<number, number[]> {
  checkAct(t, n, act);
  const out = new Map<number, number[]>();
  if (t === n) { for (const i of act) out.set(i, [1 << i]); return out; }
  const sharing = SHARING[`${t},${n}`];
  if (!sharing) throw new ThresholdMlDsaError("bad_parameters", `no sharing pattern for t=${t}, n=${n}`);
  const slots = [...act, ...Array.from({ length: n }, (_, i) => i).filter((i) => !act.includes(i))];
  act.forEach((party, slot) => {
    out.set(party, sharing[slot]!.map((u) => { let m = 0; for (let b = 0; b < n; b++) if (u & (1 << b)) m |= 1 << slots[b]!; return m; }));
  });
  return out;
}

function checkAct(t: number, n: number, act: readonly number[]): void {
  if (act.length < t) throw new ThresholdMlDsaError("too_few_participants", `${act.length} signer(s); this key needs ${t}`);
  if (act.length !== t) throw new ThresholdMlDsaError("bad_parameters", `a signing set has exactly t=${t} members, not ${act.length}`);
  for (let i = 0; i < act.length; i++) {
    const p = act[i]!;
    if (!Number.isInteger(p) || p < 0 || p >= n) throw new ThresholdMlDsaError("unknown_participant", `party ${String(p)} is not one of 0..${n - 1}`, [p]);
    if (i > 0 && p <= act[i - 1]!) throw new ThresholdMlDsaError("bad_parameters", "the signing set must be sorted and without repeats");
  }
}

// --- Keys --------------------------------------------------------------------------------------------------------------

interface Secret { s1: PolyVec; s2: PolyVec }
/** Secrets live here, out of reach of JSON.stringify, Object.keys and util.inspect. */
const SECRETS = new WeakMap<KeyShare, Map<number, Secret>>();

/** One party's key share: the secrets s_I of every set I it belongs to. Secret. */
export class KeyShare {
  constructor(readonly level: Level, readonly t: number, readonly n: number, readonly party: number, readonly publicKey: Uint8Array, secrets: Map<number, Secret>) {
    SECRETS.set(this, secrets);
  }
  /** The sets (bitmasks over parties) whose secrets this share holds. */
  get subsets(): number[] { return [...(SECRETS.get(this)?.keys() ?? [])]; }
  /** Overwrites the secrets with zeros; the share can no longer sign. */
  destroy(): void {
    const s = SECRETS.get(this);
    if (s) for (const v of s.values()) for (const p of [...v.s1, ...v.s2]) p.fill(0);
    SECRETS.delete(this);
  }
  toJSON(): object { return { level: this.level, t: this.t, n: this.n, party: this.party, secrets: "[redacted]" }; }
  [inspect.custom](): string { return `KeyShare(ML-DSA-${this.level}, ${this.t}-of-${this.n}, party ${this.party}, secrets redacted)`; }
}

/** What everyone may see: the standard ML-DSA public key, and (optionally) the verification shares t_I. */
export interface GroupInfo {
  level: Level;
  t: number;
  n: number;
  /** A standard FIPS 204 public key (pkEncode(ρ, t1)). */
  publicKey: Uint8Array;
  /** t_I = A·s1_I + s2_I mod q, per set I: lets combine name a party whose response is wrong. Absent: abort, unnamed. */
  verificationShares?: Map<number, PolyVec>;
}

interface Expanded { ml: MlDsaParams; rho: Uint8Array; aHat: PolyVec[]; t1: PolyVec; tr: Uint8Array }
const expandedCache = new Map<string, Expanded>();
function expanded(level: Level, publicKey: Uint8Array): Expanded {
  const ml = ML_DSA[level];
  const want = 32 + ml.k * 320;
  if (publicKey.length !== want) throw new ThresholdMlDsaError("bad_parameters", `an ML-DSA-${level} public key is ${want} bytes, not ${publicKey.length}`);
  const id = `${level}:${Buffer.from(publicKey).toString("base64")}`;
  let e = expandedCache.get(id);
  if (!e) {
    const rho = publicKey.slice(0, 32);
    const flat = unpackBits(publicKey.slice(32), 10, ml.k * N);
    const t1 = Array.from({ length: ml.k }, (_, i) => Int32Array.from(flat.slice(i * N, (i + 1) * N)));
    e = { ml, rho, aHat: expandA(rho, ml), t1, tr: shake256(publicKey, 64) };
    if (expandedCache.size > 16) expandedCache.clear();
    expandedCache.set(id, e);
  }
  return e;
}

/**
 * Trusted-dealer key generation (the paper's Fig. 5). The dealer holds every secret, and so the whole key, while it
 * runs: run it offline and let the shares go each to its party. A distributed key generation is a later step (doc).
 */
export function dealerKeygen(o: { level: Level; t: number; n: number; verificationShares?: boolean }, g?: Gate): { group: GroupInfo; shares: KeyShare[] } {
  gate(o.level, g);
  const p = thresholdParams(o.level, o.t, o.n);
  const ml = p.ml;
  const rho = secureRandomBytes(32);
  const aHat = expandA(rho, ml);
  const perSet = new Map<number, Secret>();
  const tI = new Map<number, PolyVec>();
  let t: PolyVec = Array.from({ length: ml.k }, newPoly);
  for (const m of subsetsOf(o.t, o.n)) {
    const seed = secureRandomBytes(64);
    const s1 = Array.from({ length: ml.l }, (_, j) => rejBoundedPoly(seed, j, ml.eta));
    const s2 = Array.from({ length: ml.k }, (_, j) => rejBoundedPoly(seed, ml.l + j, ml.eta));
    seed.fill(0);
    const ti = addVec(matVec(aHat, s1.map(nttOf)), s2.map((x) => Int32Array.from(x, modQ)));
    perSet.set(m, { s1, s2 });
    tI.set(m, ti);
    t = addVec(t, ti);
  }
  const t1 = t.map((x) => Int32Array.from(x, power2RoundHigh));
  const publicKey = pkEncode(rho, t1);
  const shares = Array.from({ length: o.n }, (_, i) => {
    const mine = new Map<number, Secret>();
    for (const [m, s] of perSet) if (m & (1 << i)) mine.set(m, { s1: s.s1.map((x) => x.slice()), s2: s.s2.map((x) => x.slice()) });
    return new KeyShare(o.level, o.t, o.n, i, publicKey, mine);
  });
  for (const s of perSet.values()) for (const x of [...s.s1, ...s.s2]) x.fill(0);
  const group: GroupInfo = { level: o.level, t: o.t, n: o.n, publicKey };
  if (o.verificationShares !== false) group.verificationShares = tI;
  return { group, shares };
}

/** A key share as a party stores it (SECRET: its own file, its own machine). Parsed with zod when read back. */
export const KeyShareFile = z.strictObject({
  scheme: z.literal("purser.thmldsa/v0/key-share"),
  level: z.union([z.literal(44), z.literal(65), z.literal(87)]),
  t: z.number().int().min(2).max(6),
  n: z.number().int().min(2).max(6),
  party: z.number().int().min(0).max(5),
  publicKey: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/),
  secrets: z.array(z.strictObject({ set: z.number().int().min(1).max(63), s1: z.array(z.array(z.number().int())), s2: z.array(z.array(z.number().int())) })).max(20),
});
export type KeyShareFile = z.infer<typeof KeyShareFile>;

export function exportKeyShare(share: KeyShare): KeyShareFile {
  const s = SECRETS.get(share);
  if (!s) throw new ThresholdMlDsaError("bad_parameters", "this key share was destroyed");
  return {
    scheme: "purser.thmldsa/v0/key-share", level: share.level, t: share.t, n: share.n, party: share.party, publicKey: Buffer.from(share.publicKey).toString("base64"),
    secrets: [...s].map(([set, v]) => ({ set, s1: v.s1.map((p) => Array.from(p)), s2: v.s2.map((p) => Array.from(p)) })),
  };
}

/** Reads a key share back: exactly the sets of n-t+1 parties that contain this party, each an ML-DSA-shaped secret. */
export function importKeyShare(raw: unknown, g?: Gate): KeyShare {
  const r = KeyShareFile.safeParse(raw);
  if (!r.success) throw new ThresholdMlDsaError("bad_message", `key share: ${r.error.issues[0]?.message ?? "invalid"}`);
  const f = r.data;
  gate(f.level, g);
  const p = thresholdParams(f.level, f.t, f.n);
  if (f.party >= f.n) throw new ThresholdMlDsaError("unknown_participant", `party ${f.party} is not one of 0..${f.n - 1}`, [f.party]);
  const want = subsetsOf(f.t, f.n).filter((m) => m & (1 << f.party));
  const got = f.secrets.map((s) => s.set);
  if (got.length !== want.length || !want.every((m) => got.includes(m))) throw new ThresholdMlDsaError("bad_parameters", `party ${f.party} holds the sets ${want.map((m) => m.toString(2)).join(", ")}, not ${got.map((m) => m.toString(2)).join(", ")}`);
  const poly = (xs: number[][], count: number): PolyVec => {
    if (xs.length !== count || xs.some((x) => x.length !== N || x.some((c) => Math.abs(c) > p.ml.eta))) throw new ThresholdMlDsaError("bad_parameters", `a secret is ${count} polynomials of ${N} coefficients in [-${p.ml.eta}, ${p.ml.eta}]`);
    return xs.map((x) => Int32Array.from(x));
  };
  const pk = new Uint8Array(Buffer.from(f.publicKey, "base64"));
  expanded(f.level, pk);
  return new KeyShare(f.level, f.t, f.n, f.party, pk, new Map(f.secrets.map((s) => [s.set, { s1: poly(s.s1, p.ml.l), s2: poly(s.s2, p.ml.k) }])));
}

// --- Messages (what crosses the network: all public, parsed with zod) ---------------------------------------------

const hex = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n * 2}}$`));
const b64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const SCHEME = "purser.thmldsa/v0";

export const Round1Message = z.strictObject({ scheme: z.literal(SCHEME), level: z.union([z.literal(44), z.literal(65), z.literal(87)]), session: hex(32), party: z.number().int().min(0).max(5), commitment: hex(32) });
export const Round2Message = z.strictObject({ scheme: z.literal(SCHEME), session: hex(32), party: z.number().int().min(0).max(5), w: b64 });
export const Round3Message = z.strictObject({ scheme: z.literal(SCHEME), session: hex(32), party: z.number().int().min(0).max(5), transcript: hex(32), responses: z.array(b64.nullable()).max(2000) });
export type Round1Message = z.infer<typeof Round1Message>;
export type Round2Message = z.infer<typeof Round2Message>;
export type Round3Message = z.infer<typeof Round3Message>;

const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const fromHex = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "hex"));
const toB64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
const fromB64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

function parseAll<T>(schema: z.ZodType<T>, list: unknown, what: string): T[] {
  if (!Array.isArray(list)) throw new ThresholdMlDsaError("bad_message", `${what}: not a list`);
  return list.map((m, i) => {
    const r = schema.safeParse(m);
    if (!r.success) throw new ThresholdMlDsaError("bad_message", `${what} #${i}: ${r.error.issues[0]?.message ?? "invalid"}`);
    return r.data;
  });
}

/** One message per signer of act, in act's order; a missing, extra or repeated sender is refused by name. */
function byParty<T extends { party: number; session: string }>(msgs: T[], act: readonly number[], session: string, what: string): T[] {
  const out: T[] = [];
  for (const p of act) {
    const mine = msgs.filter((m) => m.party === p);
    if (mine.length !== 1) throw new ThresholdMlDsaError("bad_message", `${what}: ${mine.length} message(s) from party ${p}, expected 1`, [p]);
    if (mine[0]!.session !== session) throw new ThresholdMlDsaError("bad_message", `${what}: party ${p} answered another session`, [p]);
    out.push(mine[0]!);
  }
  const extra = msgs.filter((m) => !act.includes(m.party)).map((m) => m.party);
  if (extra.length) throw new ThresholdMlDsaError("not_a_participant", `${what}: from party(ies) ${extra.join(", ")}, not in the signing set`, extra);
  return out;
}

function commitmentHash(level: Level, tr: Uint8Array, session: Uint8Array, party: number, ws: PolyVec[]): Uint8Array {
  return shake256(concat(utf8(`${SCHEME}/commit`), Uint8Array.of(level, party), tr, session, ...ws.map(packModQ)), 32);
}

/** μ = H(tr ‖ M', 64) with M' = 0 ‖ |ctx| ‖ ctx ‖ M (FIPS 204 Algorithms 2 and 7, pure ML-DSA). */
function muOf(tr: Uint8Array, message: Uint8Array, context: Uint8Array): Uint8Array {
  if (context.length > 255) throw new ThresholdMlDsaError("bad_parameters", "a FIPS 204 context is at most 255 bytes");
  return shake256(concat(tr, Uint8Array.of(0, context.length), context, message), 64);
}

function transcriptDigest(level: Level, tr: Uint8Array, session: Uint8Array, act: readonly number[], mu: Uint8Array, r1: Round1Message[], r2: Round2Message[]): string {
  return toHex(shake256(concat(utf8(`${SCHEME}/transcript`), Uint8Array.of(level, ...act), tr, session, mu, ...r1.map((m) => fromHex(m.commitment)), ...r2.map((m) => fromB64(m.w))), 32));
}

const wBytes = (ml: MlDsaParams): number => Math.ceil((ml.k * N * 23) / 8);
const zBytes = (ml: MlDsaParams): number => ml.l * N * 3;

function unpackWs(b64w: string, p: ThresholdParams, party: number): PolyVec[] {
  const bytes = fromB64(b64w);
  const per = wBytes(p.ml);
  if (bytes.length !== per * p.K) throw new ThresholdMlDsaError("bad_message", `party ${party}'s commitments are ${bytes.length} bytes, not ${per * p.K}`, [party]);
  try {
    return Array.from({ length: p.K }, (_, j) => unpackModQ(bytes.slice(j * per, (j + 1) * per), p.ml.k));
  } catch (e) {
    throw new ThresholdMlDsaError("bad_message", `party ${party}'s commitments: ${(e as Error).message}`, [party]);
  }
}

// --- Signing --------------------------------------------------------------------------------------------------------

interface StateSecret { p: Float64Array[]; ws: PolyVec[]; act?: number[]; message?: Uint8Array; context?: Uint8Array; round1?: Round1Message[] }
const STATES = new WeakMap<SignerState, StateSecret>();

/** One signer's state for one session: its hyperball samples (secret). Single use. */
export class SignerState {
  phase: "committed" | "revealed" | "spent" = "committed";
  constructor(readonly share: KeyShare, readonly params: ThresholdParams, readonly session: string, secret: StateSecret) { STATES.set(this, secret); }
  toJSON(): object { return { party: this.share.party, session: this.session, phase: this.phase, randomness: "[redacted]" }; }
  [inspect.custom](): string { return `SignerState(party ${this.share.party}, ${this.phase}, randomness redacted)`; }
}

/** 53-bit uniform in (0, 1) from 8 bytes. */
const uniform = (b: Uint8Array, o: number): number => {
  const a = ((b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 5);
  const c = ((b[o + 4]! | (b[o + 5]! << 8) | (b[o + 6]! << 16) | (b[o + 7]! << 24)) >>> 6);
  return (a * 67108864 + c + 0.5) / 9007199254740992;
};

/**
 * A uniform sample of the hyperball of radius r' in dimension n(l+k), its first n·l coordinates scaled by ν: draw
 * dim+2 standard normals (Box-Muller), normalise, scale, keep dim (the "drop two coordinates" method, as the paper's
 * Go code samples it).
 */
function sampleHyperball(p: ThresholdParams): Float64Array {
  const m = p.dim + 2;
  const rnd = secureRandomBytes(m * 8);
  const g = new Float64Array(m);
  let sq = 0;
  for (let i = 0; i < m; i += 2) {
    const u1 = uniform(rnd, i * 8), u2 = uniform(rnd, (i + 1) * 8);
    const rad = Math.sqrt(-2 * Math.log(u1));
    g[i] = rad * Math.cos(2 * Math.PI * u2);
    g[i + 1] = rad * Math.sin(2 * Math.PI * u2);
    sq += g[i]! * g[i]! + g[i + 1]! * g[i + 1]!;
  }
  rnd.fill(0);
  const f = p.rPrime / Math.sqrt(sq);
  const out = new Float64Array(p.dim);
  const first = N * p.ml.l;
  for (let i = 0; i < p.dim; i++) out[i] = g[i]! * f * (i < first ? p.nu : 1);
  g.fill(0);
  return out;
}

/** The integer vector round(p), split as (y1 ∈ R^l, y2 ∈ R^k), reduced mod q. */
function roundSplit(v: Float64Array, ml: MlDsaParams): { y1: PolyVec; y2: PolyVec } {
  const polys = Array.from({ length: ml.l + ml.k }, (_, i) => Int32Array.from(v.subarray(i * N, (i + 1) * N), (x) => modQ(Math.round(x))));
  return { y1: polys.slice(0, ml.l), y2: polys.slice(ml.l) };
}

/** Round 1: K hyperball samples, their commitments w = A·y1 + y2, and one hash over them (the only thing sent). */
export function round1(share: KeyShare, session: Uint8Array, g?: Gate): { state: SignerState; message: Round1Message } {
  gate(share.level, g);
  if (!SECRETS.has(share)) throw new ThresholdMlDsaError("bad_parameters", "this key share was destroyed");
  if (session.length !== 32) throw new ThresholdMlDsaError("bad_parameters", "a session id is 32 bytes");
  const p = thresholdParams(share.level, share.t, share.n);
  const e = expanded(share.level, share.publicKey);
  const ps: Float64Array[] = [], ws: PolyVec[] = [];
  for (let j = 0; j < p.K; j++) {
    const v = sampleHyperball(p);
    const { y1, y2 } = roundSplit(v, p.ml);
    ws.push(addVec(matVec(e.aHat, y1.map((y) => nttOf(y))), y2));
    ps.push(v);
    for (const y of [...y1, ...y2]) y.fill(0);
  }
  const commitment = commitmentHash(share.level, e.tr, session, share.party, ws);
  const state = new SignerState(share, p, toHex(session), { p: ps, ws });
  return { state, message: { scheme: SCHEME, level: share.level, session: toHex(session), party: share.party, commitment: toHex(commitment) } };
}

/** Round 2: told the signing set, the message and every commitment hash, reveal the commitments themselves. */
export function round2(state: SignerState, o: { act: number[]; message: Uint8Array; context?: Uint8Array; round1: unknown }): Round2Message {
  const sec = STATES.get(state);
  if (state.phase !== "committed" || !sec) throw new ThresholdMlDsaError("state_reused", `this signer state is ${state.phase}: round 2 runs once`);
  const { share, params: p } = state;
  checkAct(p.t, p.n, o.act);
  if (!o.act.includes(share.party)) throw new ThresholdMlDsaError("not_a_participant", `party ${share.party} is not in the signing set`, [share.party]);
  const r1 = byParty(parseAll(Round1Message, o.round1, "round 1"), o.act, state.session, "round 1");
  const e = expanded(share.level, share.publicKey);
  const mine = r1.find((m) => m.party === share.party)!;
  if (mine.commitment !== toHex(commitmentHash(share.level, e.tr, fromHex(state.session), share.party, sec.ws))) throw new ThresholdMlDsaError("commitment_mismatch", "my own commitment was altered on the way", [share.party]);
  sec.act = [...o.act];
  sec.message = Uint8Array.from(o.message);
  sec.context = Uint8Array.from(o.context ?? new Uint8Array(0));
  sec.round1 = r1;
  state.phase = "revealed";
  return { scheme: SCHEME, session: state.session, party: share.party, w: toB64(concat(...sec.ws.map((w) => packModQ(w)))) };
}

/** Each party's commitments, checked against its round-1 hash; a party whose reveal does not match is named. */
function checkedWs(level: Level, tr: Uint8Array, session: string, p: ThresholdParams, r1: Round1Message[], r2: Round2Message[]): PolyVec[][] {
  const bad: number[] = [];
  const all = r2.map((m, i) => {
    const ws = unpackWs(m.w, p, m.party);
    if (toHex(commitmentHash(level, tr, fromHex(session), m.party, ws)) !== r1[i]!.commitment) bad.push(m.party);
    return ws;
  });
  if (bad.length) throw new ThresholdMlDsaError("commitment_mismatch", `party(ies) ${bad.join(", ")} revealed commitments that do not match their round-1 hash`, bad);
  return all;
}

/** Σ w_i of instance j, its high bits, c̃ and c (NTT domain). */
function challengeOf(e: Expanded, mu: Uint8Array, all: PolyVec[][], j: number): { w: PolyVec; ctilde: Uint8Array; cHat: Int32Array } {
  let w = all[0]![j]!;
  for (let i = 1; i < all.length; i++) w = addVec(w, all[i]![j]!);
  const ctilde = shake256(concat(mu, w1Encode(highBitsVec(w, e.ml.gamma2), e.ml.gamma2)), e.ml.ctildeBytes);
  return { w, ctilde, cHat: nttOf(sampleInBall(ctilde, e.ml.tau)) };
}

function sumSecrets(share: KeyShare, masks: number[], ml: MlDsaParams): Secret {
  const own = SECRETS.get(share);
  if (!own) throw new ThresholdMlDsaError("bad_parameters", "this key share was destroyed");
  const s1 = Array.from({ length: ml.l }, newPoly), s2 = Array.from({ length: ml.k }, newPoly);
  for (const m of masks) {
    const s = own.get(m);
    if (!s) throw new ThresholdMlDsaError("bad_parameters", `party ${share.party} does not hold the secret of set ${m.toString(2)}`);
    s.s1.forEach((x, i) => { for (let c = 0; c < N; c++) s1[i]![c] = s1[i]![c]! + x[c]!; });
    s.s2.forEach((x, i) => { for (let c = 0; c < N; c++) s2[i]![c] = s2[i]![c]! + x[c]!; });
  }
  return { s1, s2 };
}

/** Round 3: check every reveal against its hash, derive each instance's challenge, answer those the rejection test accepts. */
export function round3(state: SignerState, o: { round2: unknown }): Round3Message {
  const sec = STATES.get(state);
  if (state.phase !== "revealed" || !sec || !sec.act || !sec.round1 || !sec.message || !sec.context) throw new ThresholdMlDsaError("state_reused", `this signer state is ${state.phase}: round 3 runs once, after round 2`);
  state.phase = "spent";
  const { share, params: p } = state;
  try {
    const e = expanded(share.level, share.publicKey);
    const r2 = byParty(parseAll(Round2Message, o.round2, "round 2"), sec.act, state.session, "round 2");
    const all = checkedWs(share.level, e.tr, state.session, p, sec.round1, r2);
    const mine = all[sec.act.indexOf(share.party)]!;
    if (mine.some((w, j) => !Buffer.from(packModQ(w)).equals(Buffer.from(packModQ(sec.ws[j]!))))) throw new ThresholdMlDsaError("commitment_mismatch", "my own commitments were altered on the way", [share.party]);
    const mu = muOf(e.tr, sec.message, sec.context);
    const transcript = transcriptDigest(share.level, e.tr, fromHex(state.session), sec.act, mu, sec.round1, r2);
    const part = sumSecrets(share, partitionFor(p.t, p.n, sec.act).get(share.party)!, p.ml);
    const s1Hat = part.s1.map(nttOf), s2Hat = part.s2.map(nttOf);
    const responses: (string | null)[] = [];
    for (let j = 0; j < p.K; j++) {
      const { cHat } = challengeOf(e, mu, all, j);
      const v1 = mulPolyVecCentered(cHat, s1Hat), v2 = mulPolyVecCentered(cHat, s2Hat);
      responses.push(hyperballResponse(p, v1, v2, sec.p[j]!));
      for (const x of [...v1, ...v2]) x.fill(0);
    }
    for (const x of [...part.s1, ...part.s2, ...s1Hat, ...s2Hat]) x.fill(0);
    return { scheme: SCHEME, session: state.session, party: share.party, transcript, responses };
  } finally {
    for (const v of sec.p) v.fill(0);
    STATES.delete(state);
  }
}

/** HRej (the paper's Fig. 4): accept iff ||(v1/ν + x1, v2 + x2)||_2 ≤ r, where p = (ν·x1, x2); answer z1 = v1 + round(ν·x1). */
function hyperballResponse(p: ThresholdParams, v1: PolyVec, v2: PolyVec, sample: Float64Array): string | null {
  let secretNorm = 0, sq = 0;
  const first = N * p.ml.l;
  for (let i = 0; i < p.dim; i++) {
    const v = i < first ? v1[Math.floor(i / N)]![i % N]! : v2[Math.floor((i - first) / N)]![(i - first) % N]!;
    const zf = v + sample[i]!;
    if (i < first) { secretNorm += (v / p.nu) ** 2; sq += (zf / p.nu) ** 2; } else { secretNorm += v * v; sq += zf * zf; }
  }
  // Game 1 of the paper's proof: the bound B on c·s_part holds with overwhelming probability; above it, do not answer.
  if (Math.sqrt(secretNorm) > p.B) return null;
  if (sq > p.r * p.r) return null;
  const z1 = v1.map((poly, a) => Int32Array.from(poly, (c, i) => c + Math.round(sample[a * N + i]!)));
  return toB64(packSigned24(z1));
}

// --- Combine ----------------------------------------------------------------------------------------------------------

const VERIFY: Readonly<Record<Level, (sig: Uint8Array, msg: Uint8Array, pk: Uint8Array, opts?: { context?: Uint8Array }) => boolean>> = {
  44: (s, m, k, o) => ml_dsa44.verify(s, m, k, o),
  65: (s, m, k, o) => ml_dsa65.verify(s, m, k, o),
  87: (s, m, k, o) => ml_dsa87.verify(s, m, k, o),
};

export interface CombineResult {
  /** A standard FIPS 204 ML-DSA signature, already accepted by @noble/post-quantum's verify. */
  signature: Uint8Array;
  /** Which of the K instances gave it. */
  instance: number;
  /** Instances every signer answered. */
  answered: number;
}

/**
 * Combine (the paper's Fig. 7), run by a coordinator trusted with nothing secret. Refuses, naming the parties, a reveal
 * that does not match its hash, a response computed over another transcript and (with verification shares) a response
 * that is not a short answer for its signer's share. When no instance passes the ML-DSA bounds it throws
 * no_valid_signature: start again with a fresh session (expected about half of the attempts).
 */
export function combine(group: GroupInfo, o: { session: string; act: number[]; message: Uint8Array; context?: Uint8Array; round1: unknown; round2: unknown; round3: unknown }, g?: Gate): CombineResult {
  gate(group.level, g);
  const p = thresholdParams(group.level, group.t, group.n);
  const e = expanded(group.level, group.publicKey);
  const ml = p.ml;
  checkAct(p.t, p.n, o.act);
  const r1 = byParty(parseAll(Round1Message, o.round1, "round 1"), o.act, o.session, "round 1");
  const r2 = byParty(parseAll(Round2Message, o.round2, "round 2"), o.act, o.session, "round 2");
  const r3 = byParty(parseAll(Round3Message, o.round3, "round 3"), o.act, o.session, "round 3");
  const all = checkedWs(group.level, e.tr, o.session, p, r1, r2);
  const context = o.context ?? new Uint8Array(0);
  const mu = muOf(e.tr, o.message, context);
  const transcript = transcriptDigest(group.level, e.tr, fromHex(o.session), o.act, mu, r1, r2);
  const otherTranscript = r3.filter((m) => m.transcript !== transcript).map((m) => m.party);
  if (otherTranscript.length) throw new ThresholdMlDsaError("transcript_mismatch", `party(ies) ${otherTranscript.join(", ")} answered another transcript (another message, signing set or commitment list)`, otherTranscript);

  const zs: (PolyVec | null)[][] = r3.map((m) => {
    if (m.responses.length !== p.K) throw new ThresholdMlDsaError("bad_message", `party ${m.party} sent ${m.responses.length} responses, not ${p.K}`, [m.party]);
    return m.responses.map((rz) => {
      if (rz === null) return null;
      const bytes = fromB64(rz);
      if (bytes.length !== zBytes(ml)) throw new ThresholdMlDsaError("bad_message", `party ${m.party} sent a response of ${bytes.length} bytes`, [m.party]);
      return unpackSigned24(bytes, ml.l);
    });
  });

  const challenges = Array.from({ length: p.K }, (_, j) => challengeOf(e, mu, all, j));
  if (group.verificationShares) {
    const bad = new Set<number>();
    const parts = partitionFor(p.t, p.n, o.act);
    const bound = p.r + 0.5 * Math.sqrt(p.dim) + 1e-6;
    o.act.forEach((party, i) => {
      let tp: PolyVec = Array.from({ length: ml.k }, newPoly);
      for (const m of parts.get(party)!) {
        const ti = group.verificationShares!.get(m);
        if (!ti) throw new ThresholdMlDsaError("bad_parameters", `no verification share for set ${m.toString(2)}`);
        tp = addVec(tp, ti);
      }
      const tpHat = tp.map((x) => nttOf(x));
      zs[i]!.forEach((zi, j) => {
        if (!zi) return;
        // z2 = w_i + c·t_part - A·z1 must be the short second half of an honest answer.
        const ctp = tpHat.map((x) => invNtt(pointwise(challenges[j]!.cHat, x)));
        const z2 = subVec(addVec(all[i]![j]!, ctp), matVec(e.aHat, zi.map((x) => nttOf(x))));
        let sq = 0;
        for (const poly of zi) for (let c = 0; c < N; c++) sq += (poly[c]! / p.nu) ** 2;
        for (const poly of z2) for (let c = 0; c < N; c++) sq += centered(poly[c]!) ** 2;
        if (Math.sqrt(sq) > bound) bad.add(party);
      });
    });
    if (bad.size) throw new ThresholdMlDsaError("bad_share", `party(ies) ${[...bad].join(", ")} sent a response that is not a valid partial signature for their share`, [...bad]);
  }

  const t1Hat = e.t1.map((x) => nttOf(Int32Array.from(x, (c) => c * (1 << D))));
  let answered = 0;
  for (let j = 0; j < p.K; j++) {
    if (zs.some((row) => row[j] === null)) continue;
    answered++;
    const zsum = zs.map((row) => row[j]!).reduce((a, b) => a.map((poly, i) => Int32Array.from(poly, (c, k) => c + b[i]![k]!)));
    if (infNorm(zsum) >= ml.gamma1 - ml.beta) continue;
    const { w, ctilde, cHat } = challenges[j]!;
    const az = matVec(e.aHat, zsum.map((x) => nttOf(x)));
    const ct1 = t1Hat.map((x) => invNtt(pointwise(cHat, x)));
    const rPrime = subVec(az, ct1); // A·z - 2^d·c·t1, what the verifier computes
    const f = subVec(rPrime, w);
    if (infNorm(f) >= ml.gamma2) continue;
    let hints = 0;
    const h = rPrime.map((poly, i) => Int32Array.from(poly, (c, k) => { const b = highBits(c, ml.gamma2) !== highBits(w[i]![k]!, ml.gamma2) ? 1 : 0; hints += b; return b; }));
    if (hints > ml.omega) continue;
    const signature = sigEncode(ctilde, zsum, h, ml);
    if (!VERIFY[group.level](signature, o.message, group.publicKey, { context })) continue;
    return { signature, instance: j, answered };
  }
  throw new ThresholdMlDsaError("no_valid_signature", `none of the ${p.K} instances gave a valid signature (${answered} answered by every signer): start a new session`);
}

// --- A local run (tests and the benchmark): every party in one process ----------------------------------------------

export interface AttemptStats { round1Bytes: number[]; round2Bytes: number[]; round3Bytes: number[]; ms: { round1: number[]; round2: number[]; round3: number[]; combine: number }; answered: number; ok: boolean }

/** Runs all signers of `act` and the coordinator in this process, a fresh session per attempt, until one succeeds. */
export function runLocally(group: GroupInfo, shares: KeyShare[], o: { act: number[]; message: Uint8Array; context?: Uint8Array; maxAttempts?: number }, g?: Gate): { signature: Uint8Array; attempts: AttemptStats[] } {
  const attempts: AttemptStats[] = [];
  const signers = o.act.map((i) => { const s = shares.find((x) => x.party === i); if (!s) throw new ThresholdMlDsaError("unknown_participant", `no share for party ${i}`, [i]); return s; });
  const bytes = (m: unknown) => Buffer.byteLength(JSON.stringify(m));
  const time = <T>(f: () => T): [T, number] => { const t0 = performance.now(); const r = f(); return [r, performance.now() - t0]; };
  for (let a = 0; a < (o.maxAttempts ?? 32); a++) {
    const session = secureRandomBytes(32);
    const one = signers.map((s) => time(() => round1(s, session, g)));
    const r1 = one.map(([x]) => x.message);
    const two = one.map(([x]) => time(() => round2(x.state, { act: o.act, message: o.message, context: o.context, round1: r1 })));
    const r2 = two.map(([x]) => x);
    const three = one.map(([x]) => time(() => round3(x.state, { round2: r2 })));
    const r3 = three.map(([x]) => x);
    const stats: AttemptStats = { round1Bytes: r1.map(bytes), round2Bytes: r2.map(bytes), round3Bytes: r3.map(bytes), ms: { round1: one.map(([, t]) => t), round2: two.map(([, t]) => t), round3: three.map(([, t]) => t), combine: 0 }, answered: 0, ok: false };
    attempts.push(stats);
    const t0 = performance.now();
    try {
      const res = combine(group, { session: toHex(session), act: o.act, message: o.message, context: o.context, round1: r1, round2: r2, round3: r3 }, g);
      Object.assign(stats, { ok: true, answered: res.answered });
      stats.ms.combine = performance.now() - t0;
      return { signature: res.signature, attempts };
    } catch (e) {
      stats.ms.combine = performance.now() - t0;
      if (!(e instanceof ThresholdMlDsaError) || e.code !== "no_valid_signature") throw e;
    }
  }
  throw new ThresholdMlDsaError("no_valid_signature", `no signature after ${attempts.length} attempts`);
}
