// RFC 9497 (Oblivious Pseudorandom Functions Using Prime-Order Groups), VOPRF mode (0x01), ciphersuite
// ristretto255-SHA512 (section 4.1): the oblivious PRF under shared fraud intelligence (docs/security/fraud-intel.md).
// A client blinds its input (an account or a supplier's VAT id, normalised by ./identifiers.ts), the evaluator multiplies
// the blinded element by its key and proves with a batched DLEQ proof (section 2.2) that it used the key it published,
// and the client unblinds and hashes: y = SHA-512(len || input || len || k*H(input) || "Finalize"). The evaluator learns
// nothing about the input, even with unbounded computation (section 7.1, "Unconditional input secrecy"); the client
// learns y and nothing about k.
//
// CLASSICAL: the PRF's pseudorandomness, and so the privacy of every list built from it, rests on the One-More Gap
// Computational Diffie-Hellman assumption in ristretto255 (section 7.2.1). Shor's algorithm breaks it: whoever records
// a tag (or an evaluator's answer) and later solves discrete logarithms in ristretto255 recovers k, and with k can test
// any guessed account against a recorded tag. The transport around it (./transport.ts, X-Wing HPKE) keeps a recorded
// transcript post-quantum confidential in transit; it does not make this PRF post-quantum.
//
// Built here on @noble/curves 1.9.7's ristretto255 point and its RFC 9380 hash_to_ristretto255 (expand_message_xmd with
// SHA-512): that version ships no OPRF of its own (its ristretto255_oprf is commented out). Held byte for byte to the
// RFC's appendix A.1.2 test vectors (test/fraudintel-voprf.test.ts): key derivation, blinded and evaluated elements, the
// proof with the vectors' fixed randomness, and the output, batch sizes 1 and 2.
//
// Constant time: @noble/curves' multiply is the library's constant-time ladder for secret scalars (the key, a blind,
// the proof's nonce); multiplyUnsafe is used only on public values (proof verification). Scalar arithmetic modulo the
// group order is JavaScript BigInt, which is not constant time (RFC 9497 section 7.4): a residual side channel, noted.

import { createHash } from "node:crypto";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";

type Point = InstanceType<typeof ristretto255.Point>;
const Point = ristretto255.Point;

/** The ristretto255 group order (RFC 9496): 2^252 + 27742317777372353535851937790883648493. */
export const ORDER = (1n << 252n) + 27742317777372353535851937790883648493n;
/** Serialized element and scalar lengths (Ne, Ns) and the hash's output length (Nh). */
export const NE = 32;
export const NS = 32;
export const NH = 64;
export const IDENTIFIER = "ristretto255-SHA512";
export const MODE_VOPRF = 0x01;
/** RFC 9497 section 5.1: inputs are smaller than 2^16 - 1 bytes. */
const MAX_INPUT = 0xfffe;

export class VoprfError extends Error {
  constructor(readonly code: "deserialize" | "invalid_input" | "verify" | "derive_key" | "bad_scalar", message: string) { super(`${code}: ${message}`); }
}

const enc = new TextEncoder();
const ascii = (s: string) => enc.encode(s);
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function i2osp(n: number, len: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n >= 256 ** len) throw new RangeError(`${n} does not fit in ${len} bytes`);
  const out = new Uint8Array(len);
  for (let i = len - 1, v = n; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v & 0xff;
  return out;
}
/** I2OSP(len(x), 2) || x. */
const lp = (b: Uint8Array) => concat(i2osp(b.length, 2), b);

/** CreateContextString(modeVOPRF, "ristretto255-SHA512") = "OPRFV1-" || 0x01 || "-ristretto255-SHA512". */
export const CONTEXT = concat(ascii("OPRFV1-"), i2osp(MODE_VOPRF, 1), ascii(`-${IDENTIFIER}`));
const DST_HASH_TO_GROUP = concat(ascii("HashToGroup-"), CONTEXT);
const DST_HASH_TO_SCALAR = concat(ascii("HashToScalar-"), CONTEXT);
const DST_DERIVE = concat(ascii("DeriveKeyPair"), CONTEXT);
const SEED_DST = concat(ascii("Seed-"), CONTEXT);

const sha512 = (b: Uint8Array) => new Uint8Array(createHash("sha512").update(b).digest());
const mod = (a: bigint) => ((a % ORDER) + ORDER) % ORDER;

function pow(base: bigint, exp: bigint): bigint {
  let r = 1n, b = mod(base), e = exp;
  while (e > 0n) { if (e & 1n) r = (r * b) % ORDER; b = (b * b) % ORDER; e >>= 1n; }
  return r;
}
/** ScalarInverse: s^(L-2) mod L (L is prime). */
const inverse = (s: bigint) => pow(s, ORDER - 2n);

/** SerializeScalar: 32 bytes, little-endian. */
export function serializeScalar(s: bigint): Uint8Array {
  const out = new Uint8Array(NS);
  let v = mod(s);
  for (let i = 0; i < NS; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}
/** DeserializeScalar: 32 little-endian bytes, refused unless the value is below the group order. */
export function deserializeScalar(b: Uint8Array): bigint {
  if (!(b instanceof Uint8Array) || b.length !== NS) throw new VoprfError("deserialize", `a scalar is ${NS} bytes`);
  let v = 0n;
  for (let i = NS - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!);
  if (v >= ORDER) throw new VoprfError("deserialize", "the scalar is not below the group order");
  return v;
}

export const serializeElement = (p: Point): Uint8Array => p.toBytes();
/** DeserializeElement: RFC 9496 decode (canonical encodings only), and never the identity (RFC 9497 section 4.1). */
export function deserializeElement(b: Uint8Array): Point {
  if (!(b instanceof Uint8Array) || b.length !== NE) throw new VoprfError("deserialize", `an element is ${NE} bytes`);
  let p: Point;
  try { p = Point.fromBytes(b); } catch { throw new VoprfError("deserialize", "not a canonical ristretto255 encoding"); }
  if (p.is0()) throw new VoprfError("deserialize", "the identity element is refused");
  return p;
}

const hashToGroup = (input: Uint8Array): Point => ristretto255_hasher.hashToCurve(input, { DST: DST_HASH_TO_GROUP }) as Point;
const hashToScalar = (input: Uint8Array, dst: Uint8Array = DST_HASH_TO_SCALAR): bigint => ristretto255_hasher.hashToScalar(input, { DST: dst });

/** RandomScalar (section 4.7.2): 64 bytes of the caller's randomness reduced modulo the order; zero is refused. */
export function scalarFromRandom(bytes64: Uint8Array): bigint {
  if (!(bytes64 instanceof Uint8Array) || bytes64.length !== 64) throw new VoprfError("bad_scalar", "a random scalar comes from 64 random bytes");
  let v = 0n;
  for (let i = 63; i >= 0; i--) v = (v << 8n) | BigInt(bytes64[i]!);
  const s = mod(v);
  if (s === 0n) throw new VoprfError("bad_scalar", "the random scalar is zero");
  return s;
}

export interface KeyPair { skS: bigint; pkS: Uint8Array }

/** DeriveKeyPair(seed, info) (section 3.2.1). */
export function deriveKeyPair(seed: Uint8Array, info: Uint8Array): KeyPair {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new VoprfError("derive_key", "the seed is 32 bytes");
  const deriveInput = concat(seed, lp(info));
  for (let counter = 0; counter <= 255; counter++) {
    const skS = hashToScalar(concat(deriveInput, i2osp(counter, 1)), DST_DERIVE);
    if (skS !== 0n) return { skS, pkS: serializeElement(Point.BASE.multiply(skS)) };
  }
  throw new VoprfError("derive_key", "no non-zero key in 256 tries");
}

export interface Blinded { blind: bigint; blindedElement: Uint8Array }

/** Blind(input) (section 3.3.1) with the given blind (a fresh random scalar; fixed only by the RFC's vectors). */
export function blind(input: Uint8Array, blindScalar: bigint): Blinded {
  if (!(input instanceof Uint8Array) || input.length > MAX_INPUT) throw new VoprfError("invalid_input", "the input is not bytes, or is 2^16 - 1 bytes or more");
  if (blindScalar <= 0n || blindScalar >= ORDER) throw new VoprfError("bad_scalar", "the blind is not a non-zero scalar");
  const inputElement = hashToGroup(input);
  if (inputElement.is0()) throw new VoprfError("invalid_input", "the input maps to the identity element");
  return { blind: blindScalar, blindedElement: serializeElement(inputElement.multiply(blindScalar)) };
}

function seedOf(B: Uint8Array): Uint8Array {
  return sha512(concat(lp(B), lp(SEED_DST)));
}
function compositeScalar(seed: Uint8Array, i: number, Ci: Uint8Array, Di: Uint8Array): bigint {
  return hashToScalar(concat(lp(seed), i2osp(i, 2), lp(Ci), lp(Di), ascii("Composite")));
}
function challenge(B: Uint8Array, M: Point, Z: Point, t2: Point, t3: Point): bigint {
  return hashToScalar(concat(lp(B), lp(serializeElement(M)), lp(serializeElement(Z)), lp(serializeElement(t2)), lp(serializeElement(t3)), ascii("Challenge")));
}
const sum = (ps: Point[]) => ps.reduce((a, p) => a.add(p), Point.ZERO);

/**
 * BlindEvaluate(skS, pkS, blindedElements) (section 3.3.2, batched): the evaluated elements and one DLEQ proof that
 * each is skS times its blinded element, as pkS is skS times the generator. `proofNonce`: GenerateProof's r.
 */
export function blindEvaluate(skS: bigint, blindedElements: Uint8Array[], proofNonce: bigint): { evaluated: Uint8Array[]; proof: Uint8Array } {
  if (skS <= 0n || skS >= ORDER) throw new VoprfError("bad_scalar", "the key is not a non-zero scalar");
  if (proofNonce <= 0n || proofNonce >= ORDER) throw new VoprfError("bad_scalar", "the proof nonce is not a non-zero scalar");
  if (blindedElements.length < 1 || blindedElements.length > 0xffff) throw new VoprfError("invalid_input", "one blinded element at least");
  const C = blindedElements.map(deserializeElement);
  const D = C.map((c) => c.multiply(skS));
  const Cb = C.map(serializeElement), Db = D.map(serializeElement);
  // GenerateProof(skS, G, pkS, C, D) with ComputeCompositesFast (section 2.2.1).
  const B = serializeElement(Point.BASE.multiply(skS));
  const seed = seedOf(B);
  const M = sum(C.map((c, i) => c.multiply(compositeScalar(seed, i, Cb[i]!, Db[i]!))));
  const Z = M.multiply(skS);
  const t2 = Point.BASE.multiply(proofNonce);
  const t3 = M.multiply(proofNonce);
  const c = challenge(B, M, Z, t2, t3);
  const s = mod(proofNonce - c * skS);
  return { evaluated: Db, proof: concat(serializeScalar(c), serializeScalar(s)) };
}

/** VerifyProof(G, pkS, C, D, proof) with ComputeComposites (section 2.2.2). Public values only. */
export function verifyProof(pkS: Uint8Array, blindedElements: Uint8Array[], evaluated: Uint8Array[], proof: Uint8Array): boolean {
  if (blindedElements.length < 1 || blindedElements.length !== evaluated.length) return false;
  if (!(proof instanceof Uint8Array) || proof.length !== 2 * NS) return false;
  let B: Point, C: Point[], D: Point[], c: bigint, s: bigint;
  try {
    B = deserializeElement(pkS);
    C = blindedElements.map(deserializeElement);
    D = evaluated.map(deserializeElement);
    c = deserializeScalar(proof.subarray(0, NS));
    s = deserializeScalar(proof.subarray(NS));
  } catch { return false; }
  const Bm = serializeElement(B);
  const seed = seedOf(Bm);
  const d = C.map((ci, i) => compositeScalar(seed, i, serializeElement(ci), serializeElement(D[i]!)));
  const M = sum(C.map((ci, i) => ci.multiplyUnsafe(d[i]!)));
  const Z = sum(D.map((di, i) => di.multiplyUnsafe(d[i]!)));
  const t2 = Point.BASE.multiplyUnsafe(s).add(B.multiplyUnsafe(c));
  const t3 = M.multiplyUnsafe(s).add(Z.multiplyUnsafe(c));
  return challenge(Bm, M, Z, t2, t3) === c;
}

function finalHash(input: Uint8Array, unblinded: Uint8Array): Uint8Array {
  return sha512(concat(lp(input), lp(unblinded), ascii("Finalize")));
}

/**
 * Finalize (section 3.3.2, batched): verifies the proof first (a VerifyError refuses every output), then unblinds and
 * hashes each. inputs[i], blinds[i] and blindedElements[i] are one client evaluation; evaluated[i] is the answer to it.
 */
export function finalize(pkS: Uint8Array, inputs: Uint8Array[], blinds: bigint[], blindedElements: Uint8Array[], evaluated: Uint8Array[], proof: Uint8Array): Uint8Array[] {
  if (inputs.length !== blinds.length || inputs.length !== blindedElements.length || inputs.length !== evaluated.length) throw new VoprfError("verify", "the answer does not cover exactly the elements sent");
  if (!verifyProof(pkS, blindedElements, evaluated, proof)) throw new VoprfError("verify", "the evaluator's proof does not verify against its published key: refused");
  return inputs.map((input, i) => {
    const N = deserializeElement(evaluated[i]!).multiply(inverse(blinds[i]!));
    return finalHash(input, serializeElement(N));
  });
}

/** Evaluate(skS, input) (section 3.3.1): the PRF output by whoever holds the key and the input (tests only). */
export function evaluate(skS: bigint, input: Uint8Array): Uint8Array {
  const P = hashToGroup(input);
  if (P.is0()) throw new VoprfError("invalid_input", "the input maps to the identity element");
  return finalHash(input, serializeElement(P.multiply(skS)));
}
