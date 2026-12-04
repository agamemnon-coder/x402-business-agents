// Threshold secret sharing for key backup and recovery (docs/security/key-management.md, "Splitting the root keys"):
// Shamir's Secret Sharing over GF(2^8), k of n (2 of 3 by default). A long-term secret (the runner's checkpoint key
// file, from whose Ed25519 seed the hybrid ML-DSA-65 key is derived; Purser Cloud's Worker master secret) is split into
// n shares, one per custodian (the CFO, a second director, an offline safe); any k of them recover it, and k-1 reveal
// nothing about it beyond its length (information-theoretically: a quantum computer does not change that). Used offline
// for key backup (npm run key-split, src/cli/keySplit.ts), and since 4 December by the bank-key quorum
// (src/bankkey/wire.ts, docs/security/bank-key-quorum.md): the split at the owner's ceremony, and the field arithmetic
// and commitment when the executor rebuilds the bank key from the notaries' released shares.
//
// No dependency in the repository implements it (@noble/* has no secret sharing), so it is here, small and byte-wise:
// - each byte of the secret is the constant term of its own random polynomial of degree k-1 over GF(2^8) (the AES
//   field, x^8 + x^4 + x^3 + x + 1); share x holds every polynomial's value at x, for x = 1..n (never 0: that is the
//   secret);
// - the coefficients come from WebCrypto's getRandomValues, uniform over all 256 values (a zero top coefficient
//   included: that is what makes k-1 shares independent of the secret), and are wiped after use;
// - multiplication is shift-and-add with masks, the same steps whatever the values (no table indexed by a secret byte);
//   inversion, by a^254, is applied only to the x-coordinates, which are public.
//
// Each share carries the format version, k, n, its x, the share set's random id, the secret's length and a SHA-256
// commitment to the secret (domain-separated and salted with the set id; never the secret itself), so a wrong
// reconstruction (too few shares, a tampered or a foreign share) is detected, not returned. The commitment is the one
// thing about the secret that k-1 shares do tell: a SHA-256 hash of a high-entropy key, which only a preimage search
// would open (Grover's search leaves about 128 bits for a 256-bit seed). Each share also carries a short check over its
// own fields, which catches a damaged copy (a typo from paper) and names it; a custodian who alters a share on purpose
// can recompute that check, so the commitment is what refuses them.
//
// Share files are data from outside (another person, a safe, paper): parsed with zod, strictly, before use.

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const SHARE_FORMAT = "purser.shamir-share/v1";
/** The largest secret split here: a key file or a seed, not a document. */
export const MAX_SECRET_BYTES = 4096;
/** x runs from 1 to n inside GF(2^8): at most 255 shares. */
export const MAX_SHARES = 255;
const COMMITMENT_DOMAIN = "purser.shamir/v1/commitment";
const CHECK_DOMAIN = "purser.shamir/v1/share-check";

export type ShamirErrorCode =
  | "bad_parameters" | "bad_secret" | "bad_share" | "too_few_shares" | "mixed_sets" | "duplicate_x" | "inconsistent_shares" | "commitment_mismatch";

export class ShamirError extends Error {
  constructor(readonly code: ShamirErrorCode, message: string) { super(message); this.name = "ShamirError"; }
}

// ---------------------------------------------------------------------------------------------------------------------
// GF(2^8), the AES field.

/** a·b in GF(2^8) (reduction polynomial 0x11b): eight rounds of shift-and-add with masks, the same steps for any a, b. */
export function gfMul(a: number, b: number): number {
  let p = 0;
  let x = a & 0xff;
  let y = b & 0xff;
  for (let i = 0; i < 8; i++) {
    p ^= -(y & 1) & x;
    const carry = -((x >> 7) & 1);
    x = ((x << 1) ^ (carry & 0x1b)) & 0xff;
    y >>= 1;
  }
  return p & 0xff;
}

/** 1/a in GF(2^8), as a^254. Only ever applied to x-coordinates (public). */
export function gfInv(a: number): number {
  if ((a & 0xff) === 0 || a !== (a & 0xff)) throw new ShamirError("bad_parameters", "0 has no inverse in GF(2^8)");
  let r = 1;
  let base = a;
  for (let e = 254; e > 0; e >>= 1) {
    if (e & 1) r = gfMul(r, base);
    base = gfMul(base, base);
  }
  return r;
}

/** The Lagrange weights that take the values at xs to the value at x0 (all public). */
function lagrangeWeights(xs: readonly number[], x0: number): number[] {
  return xs.map((xi, i) => {
    let w = 1;
    for (let j = 0; j < xs.length; j++) {
      if (j === i) continue;
      const xj = xs[j]!;
      w = gfMul(w, gfMul(x0 ^ xj, gfInv(xi ^ xj)));
    }
    return w;
  });
}

/** The value at x0 of the polynomials through (xs[i], ys[i][b]), byte by byte. */
function interpolate(xs: readonly number[], ys: readonly Uint8Array[], x0: number): Uint8Array {
  const w = lagrangeWeights(xs, x0);
  const len = ys[0]!.length;
  const out = new Uint8Array(len);
  for (let b = 0; b < len; b++) {
    let acc = 0;
    for (let i = 0; i < xs.length; i++) acc ^= gfMul(ys[i]![b]!, w[i]!);
    out[b] = acc;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Encoding.

const toHex = (b: Uint8Array): string => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

const sha256 = (...parts: (string | Uint8Array)[]): Uint8Array => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

/** SHA-256("purser.shamir/v1/commitment" || 0 || set id || secret): binds the secret to its share set, never shows it. */
export function commitmentOf(setId: Uint8Array, secret: Uint8Array): string {
  return toHex(sha256(COMMITMENT_DOMAIN, new Uint8Array([0]), setId, secret));
}

const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const hex = (chars: number) => z.string().regex(new RegExp(`^[0-9a-f]{${chars}}$`));

const ShareSchema = z.strictObject({
  format: z.literal(SHARE_FORMAT),
  version: z.literal(1),
  set_id: hex(32),
  k: z.number().int().min(2).max(MAX_SHARES),
  n: z.number().int().min(2).max(MAX_SHARES),
  x: z.number().int().min(1).max(MAX_SHARES),
  label: z.string().regex(LABEL),
  secret_bytes: z.number().int().min(1).max(MAX_SECRET_BYTES),
  commitment: hex(64),
  y: z.string().regex(/^(?:[0-9a-f]{2})+$/),
  note: z.string().max(400),
  check: hex(16),
})
  .refine((s) => s.k <= s.n, { message: "k is more than n" })
  .refine((s) => s.x <= s.n, { message: "x is more than n" })
  .refine((s) => s.y.length === 2 * s.secret_bytes, { message: "y is not secret_bytes long" });

export type Share = z.infer<typeof ShareSchema>;

/** The share's own fields in a fixed order: what its check covers (everything but the check). */
function body(s: Omit<Share, "check">): Omit<Share, "check"> {
  return { format: s.format, version: s.version, set_id: s.set_id, k: s.k, n: s.n, x: s.x, label: s.label, secret_bytes: s.secret_bytes, commitment: s.commitment, y: s.y, note: s.note };
}

/**
 * A share's check: the first 8 bytes of a SHA-256 over its other fields. It catches a damaged copy and names it; anyone
 * can compute it, so it is no protection against a share altered on purpose (the commitment is).
 */
export const shareCheck = (s: Omit<Share, "check">): string => toHex(sha256(CHECK_DOMAIN, new Uint8Array([0]), JSON.stringify(body(s)))).slice(0, 16);

const noteFor = (k: number, n: number, x: number, label: string) =>
  `Share ${x} of ${n} (${label}) of a Purser key. Any ${k} of the ${n} shares recover the key; fewer reveal nothing about it. Keep it apart from the other shares, and never with the key.`;

/** A share file's text: one JSON object, its fields in a fixed order. */
export function encodeShare(s: Share): string {
  return `${JSON.stringify({ ...body(s), check: s.check }, null, 2)}\n`;
}

/** A share from a file's text: strictly what encodeShare writes, its check intact. Throws ShamirError("bad_share"). */
export function parseShare(text: string, where = "the share"): Share {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new ShamirError("bad_share", `${where} is not a share file (not JSON)`); }
  const r = ShareSchema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new ShamirError("bad_share", `${where} is not a ${SHARE_FORMAT} share (${first ? `${first.path.join(".") || "share"}: ${first.message}` : "invalid"})`);
  }
  const s = r.data;
  const expected = Buffer.from(shareCheck(s));
  if (!timingSafeEqual(expected, Buffer.from(s.check))) {
    throw new ShamirError("bad_share", `${where} (share ${s.x} of ${s.n}, ${s.label}) is damaged: its check does not match its contents`);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------------
// Split and combine.

export interface SplitOptions { k: number; n: number; labels?: readonly string[] }
export interface SplitResult { setId: string; commitment: string; shares: Share[] }

/** WebCrypto's generator, in the 65,536-byte pieces it allows per call. */
function fillRandom(buf: Uint8Array<ArrayBuffer>): void {
  for (let i = 0; i < buf.length; i += 65_536) globalThis.crypto.getRandomValues(buf.subarray(i, Math.min(buf.length, i + 65_536)));
}

function checkParameters(k: number, n: number): void {
  if (!Number.isInteger(k) || !Number.isInteger(n)) throw new ShamirError("bad_parameters", "k and n are whole numbers");
  if (k < 2) throw new ShamirError("bad_parameters", `k is ${k}: at least 2 (with k = 1 every share is the secret itself)`);
  if (n > MAX_SHARES) throw new ShamirError("bad_parameters", `n is ${n}: at most ${MAX_SHARES} shares over GF(2^8)`);
  if (k > n) throw new ShamirError("bad_parameters", `k is ${k} and n ${n}: k cannot be more than n`);
}

/** Splits a secret into n shares, any k of which recover it. The secret is not kept, and the coefficients are wiped. */
export function splitSecret(secret: Uint8Array, opts: SplitOptions): SplitResult {
  const { k, n } = opts;
  checkParameters(k, n);
  if (secret.length === 0) throw new ShamirError("bad_secret", "the secret is empty");
  if (secret.length > MAX_SECRET_BYTES) throw new ShamirError("bad_secret", `the secret is ${secret.length} bytes: at most ${MAX_SECRET_BYTES} (a key or a seed)`);
  const labels = opts.labels ?? Array.from({ length: n }, (_, i) => `share-${i + 1}`);
  if (labels.length !== n) throw new ShamirError("bad_parameters", `${labels.length} labels for ${n} shares`);
  for (const l of labels) if (!LABEL.test(l)) throw new ShamirError("bad_parameters", `label ${JSON.stringify(l)}: letters, digits, space, '.', '_' or '-', at most 40, starting with a letter or digit`);
  if (new Set(labels).size !== labels.length) throw new ShamirError("bad_parameters", "two shares have the same label");

  const setIdBytes = new Uint8Array(16);
  fillRandom(setIdBytes);
  const setId = toHex(setIdBytes);
  const commitment = commitmentOf(setIdBytes, secret);
  const len = secret.length;
  // coeffs[b * (k-1) + j] is the coefficient of x^(j+1) in byte b's polynomial.
  const coeffs = new Uint8Array(len * (k - 1));
  fillRandom(coeffs);
  const ys = Array.from({ length: n }, () => new Uint8Array(len));
  try {
    for (let b = 0; b < len; b++) {
      const c = coeffs.subarray(b * (k - 1), (b + 1) * (k - 1));
      for (let x = 1; x <= n; x++) {
        // Horner: ((c[k-2]·x + c[k-3])·x + ... + c[0])·x + secret[b].
        let acc = 0;
        for (let j = k - 2; j >= 0; j--) acc = gfMul(acc, x) ^ c[j]!;
        ys[x - 1]![b] = gfMul(acc, x) ^ secret[b]!;
      }
    }
  } finally {
    coeffs.fill(0);
  }
  const shares = ys.map((y, i) => {
    const x = i + 1;
    const label = labels[i]!;
    const s: Omit<Share, "check"> = { format: SHARE_FORMAT, version: 1, set_id: setId, k, n, x, label, secret_bytes: len, commitment, y: toHex(y), note: noteFor(k, n, x, label) };
    y.fill(0);
    return { ...s, check: shareCheck(s) };
  });
  return { setId, commitment, shares };
}

/** Equal hex strings, compared in constant time. */
const sameHex = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The secret of a k-subset whose reconstruction matches the commitment, or null. */
function reconstruct(subset: readonly Share[], setIdBytes: Uint8Array, commitment: string): Uint8Array | null {
  const secret = interpolate(subset.map((s) => s.x), subset.map((s) => fromHex(s.y)), 0);
  if (sameHex(commitmentOf(setIdBytes, secret), commitment)) return secret;
  secret.fill(0);
  return null;
}

function* subsets<T>(items: readonly T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) { yield [...acc]; return; }
  for (let i = start; i <= items.length - (k - acc.length); i++) {
    acc.push(items[i]!);
    yield* subsets(items, k, i + 1, acc);
    acc.pop();
  }
}

/**
 * The secret from at least k shares of one set, checked against the set's commitment. Refuses (ShamirError) fewer than
 * k shares, shares of different sets, the same x twice, shares that do not lie on one polynomial (naming those that
 * disagree with the commitment when it can tell), and a reconstruction that does not match the commitment.
 */
export function combineShares(shares: readonly Share[]): Uint8Array {
  if (shares.length === 0) throw new ShamirError("too_few_shares", "no shares given");
  const first = shares[0]!;
  for (const s of shares) {
    if (s.format !== first.format || s.set_id !== first.set_id || s.k !== first.k || s.n !== first.n || s.secret_bytes !== first.secret_bytes || s.commitment !== first.commitment) {
      throw new ShamirError("mixed_sets", `share ${s.x} (${s.label}) is from another share set than share ${first.x} (${first.label}): set ${s.set_id.slice(0, 8)} against ${first.set_id.slice(0, 8)}, or another k, n, length or commitment`);
    }
  }
  const seen = new Set<number>();
  for (const s of shares) {
    if (s.x < 1 || s.x > first.n) throw new ShamirError("bad_share", `share x = ${s.x} is outside 1..${first.n}`);
    if (seen.has(s.x)) throw new ShamirError("duplicate_x", `share ${s.x} is given twice: each share counts once`);
    seen.add(s.x);
  }
  const { k } = first;
  if (shares.length < k) throw new ShamirError("too_few_shares", `${shares.length} share${shares.length === 1 ? "" : "s"} given; any ${k} of the ${first.n} are needed`);
  const setIdBytes = fromHex(first.set_id);

  const ordered = [...shares].sort((a, b) => a.x - b.x);
  const base = ordered.slice(0, k);
  const secret = interpolate(base.map((s) => s.x), base.map((s) => fromHex(s.y)), 0);
  const extras = ordered.slice(k);
  const consistent = extras.every((s) => {
    const at = interpolate(base.map((t) => t.x), base.map((t) => fromHex(t.y)), s.x);
    return sameHex(toHex(at), s.y);
  });
  if (consistent && sameHex(commitmentOf(setIdBytes, secret), first.commitment)) return secret;
  secret.fill(0);

  if (!consistent) {
    // Name the odd ones out: the shares off the polynomial of a k-subset that the commitment vouches for.
    let tried = 0;
    for (const subset of subsets(ordered, k)) {
      if (++tried > 4096) break;
      const good = reconstruct(subset, setIdBytes, first.commitment);
      if (!good) continue;
      good.fill(0);
      const xs = subset.map((s) => s.x);
      const ys = subset.map((s) => fromHex(s.y));
      const bad = ordered.filter((s) => !sameHex(toHex(interpolate(xs, ys, s.x)), s.y));
      throw new ShamirError("inconsistent_shares", `the shares do not agree: ${bad.map((s) => `share ${s.x} (${s.label})`).join(", ")} ${bad.length === 1 ? "does" : "do"} not match the others; nothing recovered. Leave ${bad.length === 1 ? "it" : "them"} out and ask ${bad.length === 1 ? "its custodian" : "their custodians"} why`);
    }
    throw new ShamirError("inconsistent_shares", "the shares do not lie on one polynomial and no k of them match the commitment: one or more is altered; nothing recovered");
  }
  throw new ShamirError("commitment_mismatch", `the ${shares.length} shares combine to something that does not match the set's commitment: a share is altered; nothing recovered`);
}
