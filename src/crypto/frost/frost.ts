// FROST(Ed25519, SHA-512), RFC 9591 (docs/security/key-custody.md): a t-of-n threshold Schnorr signature whose output
// is an ordinary Ed25519 signature (RFC 8032), verifiable by any Ed25519 verifier, while the signing key never exists
// whole after key generation. Each participant holds a Shamir share sk_i of the group key s; any t of them sign in two
// rounds (commit, then sign), and a coordinator, trusted with nothing secret, aggregates their shares.
//
// What this file adds to the RFC, never changing its bytes (test/frost.test.ts holds Appendix E.1 byte for byte):
// - nonces are bound to the message at round one (SigningNonces keeps H4(msg)) and refused for any other message;
//   they live in byte arrays that are zeroed when used, and a second use is refused (nonce_reused), as is a nonce whose
//   commitment a spent-list already holds (the CLI keeps one per share, so a restored copy of a nonce file is refused);
// - the signing package (message and commitment list) has a digest that every signature share carries, so a
//   coordinator who shows different lists to different signers is caught by name (commitment_list_mismatch);
// - aggregation checks every share against its signer's public key (RFC 9591 section 5.3, verify_signature_share)
//   before it adds them, and names a signer whose share does not verify (bad_share), then verifies the result with
//   noble's Ed25519 (cofactored, as section 6.1 requires) before returning it;
// - fewer than t participants, an identifier out of range or given twice, an unsorted list, an element that is the
//   identity, outside the prime-order subgroup or not canonically encoded, and a scalar not below the group order are
//   refused with a code (FrostError).
//
// The group arithmetic is @noble/curves' edwards25519 (pinned exactly in package.json: MIT, audited, pure JavaScript).
// Its point multiplication is written to be constant-time; the scalar arithmetic here is JavaScript BigInt, which is
// not, and a BigInt cannot be wiped from memory: the residual risks are written down in docs/security/key-custody.md.
// FROST is not post-quantum (RFC 9591 section 7): a quantum computer that breaks Ed25519 breaks it alike.

import { createHash, timingSafeEqual } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";

export const CONTEXT_STRING = "FROST-ED25519-SHA512-v1";
export const SUITE = "FROST(Ed25519, SHA-512)" as const;

const Point = ed25519.Point;
type Point = InstanceType<typeof Point>;
/** The order of the prime-order subgroup, 2^252 + 27742317777372353535851937790883648493 (RFC 9591 section 6.1). */
export const ORDER: bigint = Point.Fn.ORDER;

export type FrostErrorCode =
  | "bad_parameters" | "bad_scalar" | "bad_element" | "too_few_participants" | "bad_commitment_list" | "unknown_participant"
  | "message_mismatch" | "commitment_missing" | "nonce_reused" | "commitment_list_mismatch" | "bad_share" | "bad_signature" | "bad_proof";

export class FrostError extends Error {
  /** The participants (identifiers) a refusal is about, when it names some: who sent a bad share, a bad proof. */
  constructor(readonly code: FrostErrorCode, message: string, readonly participants: readonly number[] = []) {
    super(message);
    this.name = "FrostError";
  }
}

// --- The group: edwards25519 (RFC 9591 section 6.1) ------------------------------------------------------------------

const mod = (a: bigint): bigint => { const r = a % ORDER; return r < 0n ? r + ORDER : r; };
const enc = new TextEncoder();

/** a^-1 mod ORDER (Fermat); only ever for public values (identifiers and their differences). */
function invert(a: bigint): bigint {
  if (mod(a) === 0n) throw new FrostError("bad_parameters", "0 has no inverse");
  let r = 1n, b = mod(a), e = ORDER - 2n;
  while (e > 0n) { if (e & 1n) r = (r * b) % ORDER; b = (b * b) % ORDER; e >>= 1n; }
  return r;
}

/** k·P, with 0 allowed (noble refuses a zero multiplier). */
const mul = (p: Point, k: bigint): Point => (mod(k) === 0n ? Point.ZERO : p.multiply(mod(k)));
const baseMul = (k: bigint): Point => mul(Point.BASE, k);

/** SerializeScalar: 32 bytes, little-endian. */
export function serializeScalar(s: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = mod(s);
  for (let i = 0; i < 32; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

const le = (b: Uint8Array): bigint => { let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!); return v; };

/** DeserializeScalar: 32 bytes, little-endian, below the order (so the top three bits are zero); else bad_scalar. */
export function deserializeScalar(b: Uint8Array): bigint {
  if (b.length !== 32) throw new FrostError("bad_scalar", `a scalar is 32 bytes, not ${b.length}`);
  const v = le(b);
  if (v >= ORDER) throw new FrostError("bad_scalar", "a scalar must be below the group order");
  return v;
}

/** SerializeElement (RFC 8032 section 5.1.2), refusing the identity. */
export function serializeElement(p: Point): Uint8Array {
  if (p.is0()) throw new FrostError("bad_element", "the identity element is never serialized");
  return p.toBytes();
}

/** DeserializeElement: canonical RFC 8032 encoding, not the identity, in the prime-order subgroup; else bad_element. */
export function deserializeElement(b: Uint8Array): Point {
  if (b.length !== 32) throw new FrostError("bad_element", `an element is 32 bytes, not ${b.length}`);
  let p: Point;
  try { p = Point.fromBytes(b, false); } catch { throw new FrostError("bad_element", "not a point of edwards25519"); }
  if (!bytesEqual(p.toBytes(), b)) throw new FrostError("bad_element", "not the canonical encoding of its point");
  if (p.is0()) throw new FrostError("bad_element", "the identity element");
  if (!p.isTorsionFree()) throw new FrostError("bad_element", "not in the prime-order subgroup");
  return p;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const sha512 = (...parts: Uint8Array[]): Uint8Array => {
  const h = createHash("sha512");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};
const ctx = (label: string) => enc.encode(CONTEXT_STRING + label);

/** H1: SHA-512(contextString || "rho" || m) mod L. */
export const H1 = (m: Uint8Array): bigint => mod(le(sha512(ctx("rho"), m)));
/** H2: SHA-512(m) mod L, without a domain separator, for compatibility with RFC 8032. */
export const H2 = (m: Uint8Array): bigint => mod(le(sha512(m)));
/** H3: SHA-512(contextString || "nonce" || m) mod L. */
export const H3 = (m: Uint8Array): bigint => mod(le(sha512(ctx("nonce"), m)));
/** H4: SHA-512(contextString || "msg" || m). */
export const H4 = (m: Uint8Array): Uint8Array => sha512(ctx("msg"), m);
/** H5: SHA-512(contextString || "com" || m). */
export const H5 = (m: Uint8Array): Uint8Array => sha512(ctx("com"), m);

/** Constant-time equality for byte strings of equal length (false for different lengths). */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
export function fromHex(h: string, bytes?: number): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(h) || (bytes !== undefined && h.length !== bytes * 2)) throw new FrostError("bad_parameters", `not ${bytes ?? "some"} bytes of lowercase hex`);
  return new Uint8Array(Buffer.from(h, "hex"));
}

/** RandomScalar (RFC 9591 Appendix D.2, wide reduction): 64 random bytes reduced mod L. */
export function randomScalar(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(64));
  const s = mod(le(b));
  b.fill(0);
  return s;
}

// --- Polynomials, Shamir and Feldman (RFC 9591 section 4.2, Appendix C) ----------------------------------------------

function checkIdentifier(id: number, max: number): void {
  if (!Number.isSafeInteger(id) || id < 1 || id > max) throw new FrostError("unknown_participant", `participant identifier ${id} is not in 1..${max}`);
}

/** derive_interpolating_value(L, x_i): the Lagrange coefficient of x_i at 0. */
export function deriveInterpolatingValue(list: readonly number[], xi: number): bigint {
  if (!list.includes(xi)) throw new FrostError("bad_parameters", `participant ${xi} is not in the list`);
  if (new Set(list).size !== list.length) throw new FrostError("bad_parameters", "a participant appears twice in the list");
  let num = 1n, den = 1n;
  for (const xj of list) {
    if (xj === xi) continue;
    num = mod(num * BigInt(xj));
    den = mod(den * (BigInt(xj) - BigInt(xi)));
  }
  return mod(num * invert(den));
}

function polynomialEvaluate(x: bigint, coeffs: readonly bigint[]): bigint {
  let v = 0n;
  for (let i = coeffs.length - 1; i >= 0; i--) v = mod(v * x + coeffs[i]!);
  return v;
}

/** vss_verify: S_i = sum_j C_j · i^j. */
function vssExpected(id: number, vss: readonly Point[]): Point {
  let acc = Point.ZERO, pow = 1n;
  for (const c of vss) { acc = acc.add(mul(c, pow)); pow = mod(pow * BigInt(id)); }
  return acc;
}

export interface Participant {
  id: number;
  /** A name for people (the custodian), never used by the protocol. */
  label: string;
  /** PK_i = G·sk_i, serialized. */
  publicKey: Uint8Array;
}

/** What the coordinator and every participant agree on: the "group info" of RFC 9591 section 5. Public. */
export interface GroupInfo {
  suite: typeof SUITE;
  minParticipants: number;
  maxParticipants: number;
  groupPublicKey: Uint8Array;
  participants: Participant[];
  /** The VSS commitment to the dealer's polynomial (absent after a DKG: the sum of every participant's is implied). */
  vssCommitment?: Uint8Array[];
}

/** One participant's secret: its share of the group key. Secret: kept by its custodian only, zeroed when done. */
export interface KeyShare {
  id: number;
  label: string;
  /** sk_i, serialized (32 bytes). */
  secret: Uint8Array;
  group: GroupInfo;
}

export interface DealerOptions {
  min: number;
  max: number;
  labels?: readonly string[];
  /** The group secret, serialized; default a fresh random scalar. Zeroed here once shared. */
  secret?: Uint8Array;
  /** The polynomial's coefficients 1..min-1, serialized (the RFC's test vectors fix them); default random. */
  coefficients?: readonly Uint8Array[];
}

function checkThreshold(min: number, max: number): void {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 2 || max < min || max > 255) {
    throw new FrostError("bad_parameters", `t of n needs 2 <= t <= n <= 255 (got ${min} of ${max})`);
  }
}

/** derive_group_info (RFC 9591 Appendix C.2) from a VSS commitment. */
export function deriveGroupInfo(min: number, max: number, vss: readonly Uint8Array[], labels?: readonly string[]): GroupInfo {
  checkThreshold(min, max);
  if (vss.length !== min) throw new FrostError("bad_parameters", `a VSS commitment for ${min} of ${max} has ${min} elements, not ${vss.length}`);
  const pts = vss.map(deserializeElement);
  const participants: Participant[] = [];
  for (let i = 1; i <= max; i++) participants.push({ id: i, label: labels?.[i - 1] ?? `participant-${i}`, publicKey: serializeElement(vssExpected(i, pts)) });
  return { suite: SUITE, minParticipants: min, maxParticipants: max, groupPublicKey: serializeElement(pts[0]!), participants, vssCommitment: vss.map((v) => new Uint8Array(v)) };
}

/**
 * trusted_dealer_keygen (RFC 9591 Appendix C): splits the group secret into max shares, any min of which sign. The
 * dealer is trusted to use good randomness and to forget everything it made: the secret and the coefficients passed in
 * are zeroed here, and each share is checked against the VSS commitment before it is returned.
 */
export function trustedDealerKeygen(o: DealerOptions): { shares: KeyShare[]; group: GroupInfo } {
  checkThreshold(o.min, o.max);
  if (o.labels && o.labels.length !== o.max) throw new FrostError("bad_parameters", `${o.labels.length} labels for ${o.max} participants`);
  if (o.coefficients && o.coefficients.length !== o.min - 1) throw new FrostError("bad_parameters", `${o.min - 1} coefficients are needed, not ${o.coefficients.length}`);
  const s = o.secret ? deserializeScalar(o.secret) : randomScalar();
  if (s === 0n) throw new FrostError("bad_scalar", "the group secret is zero");
  const coeffs = [s, ...(o.coefficients ? o.coefficients.map(deserializeScalar) : Array.from({ length: o.min - 1 }, randomScalar))];
  try {
    const vss = coeffs.map((c) => serializeElement(baseMul(c)));
    const group = deriveGroupInfo(o.min, o.max, vss, o.labels);
    const shares: KeyShare[] = group.participants.map((p) => ({ id: p.id, label: p.label, secret: serializeScalar(polynomialEvaluate(BigInt(p.id), coeffs)), group }));
    for (const sh of shares) verifyKeyShare(sh);
    return { shares, group };
  } finally {
    o.secret?.fill(0);
    for (const c of o.coefficients ?? []) c.fill(0);
    coeffs.fill(0n);
  }
}

/** vss_verify plus the share's own public key: a share that is not the group's is refused (bad_share). */
export function verifyKeyShare(share: KeyShare): void {
  const g = share.group;
  checkIdentifier(share.id, g.maxParticipants);
  const sk = deserializeScalar(share.secret);
  const mine = baseMul(sk);
  const listed = g.participants.find((p) => p.id === share.id);
  if (!listed || !bytesEqual(serializeElement(mine), listed.publicKey)) {
    throw new FrostError("bad_share", `the key share of participant ${share.id} is not the one the group lists`, [share.id]);
  }
  if (g.vssCommitment && !mine.equals(vssExpected(share.id, g.vssCommitment.map(deserializeElement)))) {
    throw new FrostError("bad_share", `the key share of participant ${share.id} does not match the VSS commitment`, [share.id]);
  }
}

/**
 * The Ed25519 secret scalar of an RFC 8032 seed (SHA-512 of the seed, first half, clamped), reduced mod L: what a
 * dealer splits to keep an existing Ed25519 public key (the group key then equals it, so verifiers change nothing).
 */
export function ed25519SeedScalar(seed: Uint8Array): Uint8Array {
  if (seed.length !== 32) throw new FrostError("bad_parameters", "an Ed25519 seed is 32 bytes");
  const h = sha512(seed);
  const a = h.slice(0, 32);
  a[0]! &= 248; a[31]! &= 127; a[31]! |= 64;
  const s = serializeScalar(le(a));
  h.fill(0); a.fill(0);
  return s;
}

/** secret_share_combine (Appendix C.1): only for tests and a recovery drill, never on a signing path. */
export function combineShares(shares: readonly { id: number; secret: Uint8Array }[], min: number): Uint8Array {
  if (shares.length < min) throw new FrostError("too_few_participants", `${shares.length} shares, at least ${min} needed`);
  const ids = shares.map((s) => s.id);
  let f0 = 0n;
  for (const s of shares) f0 = mod(f0 + deserializeScalar(s.secret) * deriveInterpolatingValue(ids, s.id));
  return serializeScalar(f0);
}

// --- Round one: commitments (RFC 9591 sections 4.1, 5.1) -------------------------------------------------------------

export interface Commitment {
  id: number;
  hiding: Uint8Array;
  binding: Uint8Array;
}

/** A commitment's id: SHA-256 of both elements, hex (what a spent-list holds). Public. */
export function commitmentId(c: Pick<Commitment, "hiding" | "binding">): string {
  return createHash("sha256").update(c.hiding).update(c.binding).digest("hex");
}

/**
 * One participant's round-one nonces: secret, for one message, for one use. The scalars are held as bytes and zeroed by
 * consume(); a second consume() is refused (nonce_reused). Never serialized except by the CLI's nonce file (mode 0600,
 * deleted when used).
 */
export class SigningNonces {
  readonly #hiding: Uint8Array;
  readonly #binding: Uint8Array;
  #used = false;
  /** H4(msg) of the one message these nonces may sign. */
  readonly messageHash: Uint8Array;
  readonly commitment: Commitment;

  constructor(id: number, hiding: Uint8Array, binding: Uint8Array, messageHash: Uint8Array, used = false) {
    const h = deserializeScalar(hiding), b = deserializeScalar(binding);
    if (h === 0n || b === 0n) throw new FrostError("bad_scalar", "a nonce is zero");
    this.#hiding = new Uint8Array(hiding);
    this.#binding = new Uint8Array(binding);
    this.messageHash = new Uint8Array(messageHash);
    this.commitment = { id, hiding: serializeElement(baseMul(h)), binding: serializeElement(baseMul(b)) };
    this.#used = used;
    if (used) this.#wipe();
  }

  get used(): boolean { return this.#used; }

  /** The nonces, once: zeroed here, and refused after (nonce_reused). */
  consume(): [bigint, bigint] {
    if (this.#used) throw new FrostError("nonce_reused", `participant ${this.commitment.id}'s nonces were already used; a nonce signs once, or the key share leaks`, [this.commitment.id]);
    this.#used = true;
    const out: [bigint, bigint] = [deserializeScalar(this.#hiding), deserializeScalar(this.#binding)];
    this.#wipe();
    return out;
  }

  /** The nonces' bytes, for the CLI's nonce file only (secret). Refused once used. */
  exportSecret(): { hiding: Uint8Array; binding: Uint8Array } {
    if (this.#used) throw new FrostError("nonce_reused", "these nonces were used and wiped", [this.commitment.id]);
    return { hiding: new Uint8Array(this.#hiding), binding: new Uint8Array(this.#binding) };
  }

  #wipe(): void { this.#hiding.fill(0); this.#binding.fill(0); }
}

/** nonce_generate(secret): H3(random_bytes(32) || SerializeScalar(secret)). `random` only for the RFC's test vectors. */
export function nonceGenerate(secret: Uint8Array, random?: Uint8Array): Uint8Array {
  const r = random ?? crypto.getRandomValues(new Uint8Array(32));
  if (r.length !== 32) throw new FrostError("bad_parameters", "nonce randomness is 32 bytes");
  const n = serializeScalar(H3(concat(r, secret)));
  if (!random) r.fill(0);
  return n;
}

/**
 * commit (section 5.1), bound to the message to be signed: the nonces will sign that message only. `randomness` is the
 * pair of 32-byte strings the RFC's test vectors fix; never pass it otherwise.
 */
export function commit(share: KeyShare, message: Uint8Array, randomness?: [Uint8Array, Uint8Array]): SigningNonces {
  verifyKeyShare(share);
  const hiding = nonceGenerate(share.secret, randomness?.[0]);
  const binding = nonceGenerate(share.secret, randomness?.[1]);
  try { return new SigningNonces(share.id, hiding, binding, H4(message)); } finally { hiding.fill(0); binding.fill(0); }
}

// --- The signing package and round two (sections 4.3-4.6, 5.2) ------------------------------------------------------

/** What the coordinator sends every chosen signer: the message and the commitment list. Public. */
export interface SigningPackage {
  groupPublicKey: Uint8Array;
  message: Uint8Array;
  commitments: Commitment[];
}

/** encode_group_commitment_list (section 4.3). */
export function encodeGroupCommitmentList(list: readonly Commitment[]): Uint8Array {
  return concat(...list.flatMap((c) => [serializeScalar(BigInt(c.id)), c.hiding, c.binding]));
}

/**
 * The package's digest: SHA-512 under its own prefix (RFC 9591 section 7.6 asks a different prefix from H4's), first 32
 * bytes, over the group key, H4(msg) and the encoded list. Every share carries it, so signers who saw different lists
 * are told apart.
 */
export function packageDigest(p: SigningPackage): string {
  return toHex(sha512(enc.encode(`${CONTEXT_STRING}purser-signing-package`), p.groupPublicKey, H4(p.message), encodeGroupCommitmentList(p.commitments)).slice(0, 32));
}

/** The checks every signer and the coordinator make on a package against the group info; returns the parsed points. */
export function checkPackage(group: GroupInfo, p: SigningPackage): { hiding: Point; binding: Point; id: number }[] {
  if (!bytesEqual(p.groupPublicKey, group.groupPublicKey)) throw new FrostError("bad_commitment_list", "the package is for another group key");
  if (p.commitments.length < group.minParticipants) {
    throw new FrostError("too_few_participants", `${p.commitments.length} participant(s) in the package; ${group.minParticipants} of ${group.maxParticipants} must sign`);
  }
  if (p.commitments.length > group.maxParticipants) throw new FrostError("bad_commitment_list", "more commitments than participants");
  let prev = 0;
  return p.commitments.map((c) => {
    checkIdentifier(c.id, group.maxParticipants);
    if (c.id <= prev) throw new FrostError("bad_commitment_list", "the commitment list must be sorted by identifier, each once");
    prev = c.id;
    return { id: c.id, hiding: deserializeElement(c.hiding), binding: deserializeElement(c.binding) };
  });
}

/** compute_binding_factors (section 4.4). */
export function computeBindingFactors(groupPublicKey: Uint8Array, list: readonly Commitment[], message: Uint8Array): Map<number, bigint> {
  const prefix = concat(groupPublicKey, H4(message), H5(encodeGroupCommitmentList(list)));
  return new Map(list.map((c) => [c.id, H1(concat(prefix, serializeScalar(BigInt(c.id))))]));
}

/** The input to H1 for one participant (the RFC's vectors list it). */
export function bindingFactorInput(groupPublicKey: Uint8Array, list: readonly Commitment[], message: Uint8Array, id: number): Uint8Array {
  return concat(groupPublicKey, H4(message), H5(encodeGroupCommitmentList(list)), serializeScalar(BigInt(id)));
}

/** compute_group_commitment (section 4.5). */
function groupCommitment(points: readonly { id: number; hiding: Point; binding: Point }[], rho: Map<number, bigint>): Point {
  let R = Point.ZERO;
  for (const c of points) R = R.add(c.hiding).add(mul(c.binding, rho.get(c.id)!));
  return R;
}

/** compute_challenge (section 4.6). */
const challenge = (R: Point, groupPublicKey: Uint8Array, message: Uint8Array): bigint => H2(concat(serializeElement(R), groupPublicKey, message));

/** A signer's round-two output. Public. */
export interface SignatureShare {
  id: number;
  share: Uint8Array;
  /** packageDigest of the package this share signs. */
  packageDigest: string;
}

export interface SignOptions {
  /** Commitment ids already used by this participant (a spent-list): their nonces are refused. */
  spent?: { has(id: string): boolean };
}

/**
 * Every check sign() makes before it touches the nonces (the CLI runs it, then destroys the nonce file, then signs):
 * the package is the group's, has at least t sorted, valid commitments, carries this participant's own commitment
 * unchanged, is for the message the nonces were made for, and the commitment is not on the spent-list.
 */
export function checkSignable(share: KeyShare, nonces: SigningNonces, p: SigningPackage, o: SignOptions = {}): ReturnType<typeof checkPackage> {
  verifyKeyShare(share);
  const points = checkPackage(share.group, p);
  const mine = p.commitments.find((c) => c.id === share.id);
  if (!mine) throw new FrostError("commitment_missing", `participant ${share.id} is not in the package`, [share.id]);
  if (nonces.commitment.id !== share.id || !bytesEqual(mine.hiding, nonces.commitment.hiding) || !bytesEqual(mine.binding, nonces.commitment.binding)) {
    throw new FrostError("commitment_missing", `the package does not carry participant ${share.id}'s own commitment`, [share.id]);
  }
  if (!bytesEqual(H4(p.message), nonces.messageHash)) throw new FrostError("message_mismatch", `participant ${share.id}'s nonces were committed to another message`, [share.id]);
  if (nonces.used) throw new FrostError("nonce_reused", `participant ${share.id}'s nonces were already used`, [share.id]);
  if (o.spent?.has(commitmentId(mine))) throw new FrostError("nonce_reused", `participant ${share.id} has already signed with this commitment`, [share.id]);
  return points;
}

/**
 * sign (section 5.2), with the checks a signer owes: the package is the group's, has at least t sorted, valid
 * commitments, carries this participant's own commitment unchanged, and is for the message the nonces were made for.
 * The nonces are consumed (zeroed) before the share is computed, so a failure after that point still spends them.
 */
export function sign(share: KeyShare, nonces: SigningNonces, p: SigningPackage, o: SignOptions = {}): SignatureShare {
  const points = checkSignable(share, nonces, p, o);
  const [d, e] = nonces.consume();
  const rho = computeBindingFactors(p.groupPublicKey, p.commitments, p.message);
  const R = groupCommitment(points, rho);
  const lambda = deriveInterpolatingValue(points.map((c) => c.id), share.id);
  const c = challenge(R, p.groupPublicKey, p.message);
  const z = mod(d + e * rho.get(share.id)! + lambda * deserializeScalar(share.secret) * c);
  return { id: share.id, share: serializeScalar(z), packageDigest: packageDigest(p) };
}

// --- Aggregation (sections 5.3, 5.4) ---------------------------------------------------------------------------------

type Parsed = ReturnType<typeof checkPackage>;

/** What every share's check needs, computed once per package: its points, binding factors, R and the challenge. */
function packageContext(p: SigningPackage, points: Parsed): { rho: Map<number, bigint>; R: Point; c: bigint } {
  const rho = computeBindingFactors(p.groupPublicKey, p.commitments, p.message);
  const R = groupCommitment(points, rho);
  return { rho, R, c: challenge(R, p.groupPublicKey, p.message) };
}

function shareVerifies(group: GroupInfo, points: Parsed, ctx: { rho: Map<number, bigint>; c: bigint }, s: SignatureShare): boolean {
  const c_i = points.find((c) => c.id === s.id);
  const pk = group.participants.find((x) => x.id === s.id);
  if (!c_i || !pk) return false;
  let z: bigint;
  try { z = deserializeScalar(s.share); } catch { return false; }
  const lambda = deriveInterpolatingValue(points.map((x) => x.id), s.id);
  const right = c_i.hiding.add(mul(c_i.binding, ctx.rho.get(s.id)!)).add(mul(deserializeElement(pk.publicKey), mod(ctx.c * lambda)));
  return baseMul(z).equals(right);
}

/** verify_signature_share (section 5.3): G·z_i == (D_i + E_i·rho_i) + PK_i·(c·lambda_i). */
export function verifySignatureShare(group: GroupInfo, p: SigningPackage, s: SignatureShare): boolean {
  const points = checkPackage(group, p);
  return shareVerifies(group, points, packageContext(p, points), s);
}

const labelOf = (group: GroupInfo, id: number) => group.participants.find((p) => p.id === id)?.label ?? `participant-${id}`;

/**
 * aggregate (section 5.3) with identifiable abort (section 5.4): refuses fewer than t shares, a share from outside the
 * package or given twice, a share over another package (commitment_list_mismatch), and a share that does not verify
 * (bad_share), each naming the participants; then checks the Ed25519 signature (R || z) under the group key.
 */
export function aggregate(group: GroupInfo, p: SigningPackage, shares: readonly SignatureShare[]): Uint8Array {
  const points = checkPackage(group, p);
  const ids = points.map((c) => c.id);
  const got = shares.map((s) => s.id);
  if (new Set(got).size !== got.length) throw new FrostError("bad_share", "a participant's share is given twice", got.filter((id, i) => got.indexOf(id) !== i));
  const outside = got.filter((id) => !ids.includes(id));
  if (outside.length) throw new FrostError("unknown_participant", `share(s) from ${outside.map((id) => labelOf(group, id)).join(", ")}, who are not in the package`, outside);
  const missing = ids.filter((id) => !got.includes(id));
  if (missing.length) throw new FrostError("too_few_participants", `no share yet from ${missing.map((id) => labelOf(group, id)).join(", ")}: every participant in the package must sign`, missing);
  const digest = packageDigest(p);
  const other = shares.filter((s) => s.packageDigest !== digest).map((s) => s.id);
  if (other.length) {
    throw new FrostError("commitment_list_mismatch", `${other.map((id) => labelOf(group, id)).join(", ")} signed a different message or commitment list than the coordinator's`, other);
  }
  const ctx = packageContext(p, points);
  const bad = shares.filter((s) => !shareVerifies(group, points, ctx, s)).map((s) => s.id);
  if (bad.length) throw new FrostError("bad_share", `the signature share of ${bad.map((id) => labelOf(group, id)).join(", ")} does not verify under their public key`, bad);
  const { R } = ctx;
  let z = 0n;
  for (const s of shares) z = mod(z + deserializeScalar(s.share));
  const sig = concat(serializeElement(R), serializeScalar(z));
  if (!verifyEd25519(sig, p.message, group.groupPublicKey)) throw new FrostError("bad_signature", "the aggregate signature does not verify under the group key");
  return sig;
}

/** An Ed25519 signature check (noble, cofactored: [8][z]B = [8]R + [8][c]PK, as RFC 9591 section 6.1 requires). */
export function verifyEd25519(sig: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  try { return ed25519.verify(sig, message, publicKey, { zip215: true }); } catch { return false; }
}

/** Zeroes a key share's secret (the BigInts derived from it cannot be: docs/security/key-custody.md). */
export function wipeKeyShare(share: KeyShare): void { share.secret.fill(0); }
