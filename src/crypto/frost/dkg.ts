// Distributed key generation for FROST(Ed25519, SHA-512) (docs/security/key-custody.md): no dealer, so the group key
// never exists whole, not even at its birth. RFC 9591 leaves key generation out of scope (section 5 and Appendix C give
// only the trusted dealer); this is the Pedersen DKG with Schnorr proofs of knowledge from the FROST paper (Komlo and
// Goldberg, SAC 2020, Figure 1), with the challenge H(contextString || "dkg" || identifier || phi_0 || R) as ZF FROST
// (frost-core) computes it. Not standardized; the trusted dealer stays the documented default for Purser's 2-of-3.
//
//   part 1  each participant draws a polynomial of degree t-1, publishes its Feldman commitment and a proof that it
//           knows the constant term (so no one can cancel another's contribution: the rogue-key attack);
//   part 2  each checks everyone's proof (a bad one is refused, naming its sender) and sends participant l the value
//           f_i(l), privately (a confidential, authenticated channel: not this module's);
//   part 3  each checks every value it received against its sender's commitment (a bad one is refused, naming the
//           sender), adds them into its key share, and derives the same group info as everyone else.
//
// Every participant must see the same part-1 packages (an authenticated broadcast); the group info each derives is
// compared out of band (its group public key), as the dealer's VSS commitment is.

import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  CONTEXT_STRING, deriveGroupInfo, deserializeElement, deserializeScalar, FrostError, ORDER, randomScalar, serializeElement, serializeScalar,
  verifyKeyShare, type KeyShare,
} from "./frost.js";

const Point = ed25519.Point;
type Point = InstanceType<typeof Point>;
const mod = (a: bigint): bigint => { const r = a % ORDER; return r < 0n ? r + ORDER : r; };
const mul = (p: Point, k: bigint): Point => (mod(k) === 0n ? Point.ZERO : p.multiply(mod(k)));
const le = (b: Uint8Array): bigint => { let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!); return v; };

/** The proof-of-knowledge challenge: SHA-512(contextString || "dkg" || id || phi_0 || R) mod L. */
function dkgChallenge(id: number, phi0: Uint8Array, R: Uint8Array): bigint {
  return mod(le(new Uint8Array(createHash("sha512").update(`${CONTEXT_STRING}dkg`).update(serializeScalar(BigInt(id))).update(phi0).update(R).digest())));
}

/** A participant's part-1 secret: its polynomial's coefficients. Kept by that participant only; wiped by part 3. */
export interface DkgSecret { id: number; min: number; max: number; coefficients: Uint8Array[] }
/** What a participant broadcasts in part 1. Public. */
export interface DkgRound1Package { id: number; commitment: Uint8Array[]; proof: { R: Uint8Array; z: Uint8Array } }
/** What participant `from` sends participant `to` in part 2: f_from(to). Secret, for `to` only. */
export interface DkgRound2Package { from: number; to: number; share: Uint8Array }

export function dkgPart1(id: number, min: number, max: number): { secret: DkgSecret; package: DkgRound1Package } {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 2 || max < min || max > 255) throw new FrostError("bad_parameters", `t of n needs 2 <= t <= n <= 255 (got ${min} of ${max})`);
  if (!Number.isSafeInteger(id) || id < 1 || id > max) throw new FrostError("unknown_participant", `participant identifier ${id} is not in 1..${max}`);
  const coeffs = Array.from({ length: min }, randomScalar);
  const commitment = coeffs.map((c) => serializeElement(mul(Point.BASE, c)));
  const k = randomScalar();
  const R = serializeElement(mul(Point.BASE, k));
  const z = serializeScalar(mod(k + coeffs[0]! * dkgChallenge(id, commitment[0]!, R)));
  const secret: DkgSecret = { id, min, max, coefficients: coeffs.map(serializeScalar) };
  coeffs.fill(0n);
  return { secret, package: { id, commitment, proof: { R, z } } };
}

function checkProof(p: DkgRound1Package, min: number, max: number): Point[] {
  if (!Number.isSafeInteger(p.id) || p.id < 1 || p.id > max) throw new FrostError("unknown_participant", `participant identifier ${p.id} is not in 1..${max}`, [p.id]);
  if (p.commitment.length !== min) throw new FrostError("bad_proof", `participant ${p.id}'s commitment has ${p.commitment.length} elements, not ${min}`, [p.id]);
  let phi: Point[], R: Point, z: bigint;
  try {
    phi = p.commitment.map(deserializeElement);
    R = deserializeElement(p.proof.R);
    z = deserializeScalar(p.proof.z);
  } catch { throw new FrostError("bad_proof", `participant ${p.id}'s part-1 package does not parse`, [p.id]); }
  const c = dkgChallenge(p.id, p.commitment[0]!, p.proof.R);
  if (!mul(Point.BASE, z).equals(R.add(mul(phi[0]!, c)))) throw new FrostError("bad_proof", `participant ${p.id}'s proof of knowledge does not verify`, [p.id]);
  return phi;
}

const evaluate = (coeffs: readonly bigint[], x: number): bigint => { let v = 0n; for (let i = coeffs.length - 1; i >= 0; i--) v = mod(v * BigInt(x) + coeffs[i]!); return v; };

/** Part 2: checks the others' part-1 packages and makes f_i(l) for each other participant l. */
export function dkgPart2(secret: DkgSecret, others: readonly DkgRound1Package[]): { packages: DkgRound2Package[] } {
  const ids = others.map((o) => o.id);
  if (others.length !== secret.max - 1 || new Set(ids).size !== ids.length || ids.includes(secret.id)) {
    throw new FrostError("bad_parameters", `part 2 needs the part-1 packages of the ${secret.max - 1} other participants, each once`);
  }
  for (const o of others) checkProof(o, secret.min, secret.max);
  const coeffs = secret.coefficients.map(deserializeScalar);
  try {
    return { packages: others.map((o) => ({ from: secret.id, to: o.id, share: serializeScalar(evaluate(coeffs, o.id)) })) };
  } finally { coeffs.fill(0n); }
}

/** Part 3: checks what was received, and returns this participant's key share (with the group info every one derives). */
export function dkgPart3(secret: DkgSecret, round1: readonly DkgRound1Package[], received: readonly DkgRound2Package[], labels?: readonly string[]): KeyShare {
  const ids = round1.map((p) => p.id).sort((a, b) => a - b);
  if (round1.length !== secret.max || ids.some((id, i) => id !== i + 1)) throw new FrostError("bad_parameters", `part 3 needs the part-1 packages of all ${secret.max} participants, each once`);
  const phis = new Map(round1.map((p) => [p.id, checkProof(p, secret.min, secret.max)]));
  const from = received.map((r) => r.from);
  if (received.length !== secret.max - 1 || new Set(from).size !== from.length || received.some((r) => r.to !== secret.id || r.from === secret.id || !phis.has(r.from))) {
    throw new FrostError("bad_parameters", `part 3 needs one value from each of the ${secret.max - 1} other participants, addressed to ${secret.id}`);
  }
  const coeffs = secret.coefficients.map(deserializeScalar);
  let s = evaluate(coeffs, secret.id);
  coeffs.fill(0n);
  for (const r of received) {
    let v: bigint;
    try { v = deserializeScalar(r.share); } catch { throw new FrostError("bad_share", `participant ${r.from}'s value is not a scalar`, [r.from]); }
    let expected = Point.ZERO, pow = 1n;
    for (const c of phis.get(r.from)!) { expected = expected.add(mul(c, pow)); pow = mod(pow * BigInt(secret.id)); }
    if (!mul(Point.BASE, v).equals(expected)) throw new FrostError("bad_share", `participant ${r.from}'s value does not match their commitment`, [r.from]);
    s = mod(s + v);
  }
  // The group's Feldman commitment is the sum of everyone's, coefficient by coefficient.
  const sum = Array.from({ length: secret.min }, (_, j) => serializeElement([...phis.values()].reduce((acc, phi) => acc.add(phi[j]!), Point.ZERO)));
  const group = deriveGroupInfo(secret.min, secret.max, sum, labels);
  const share: KeyShare = { id: secret.id, label: group.participants[secret.id - 1]!.label, secret: serializeScalar(s), group };
  for (const c of secret.coefficients) c.fill(0);
  verifyKeyShare(share);
  return share;
}
