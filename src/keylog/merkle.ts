// The Merkle tree of a company's approver-key log (docs/security/key-transparency.md), exactly as RFC 9162 (Certificate
// Transparency 2.0, section 2.1) defines it, so any CT-style verifier reads it:
//   the empty tree   MTH({})      = SHA-256()
//   a leaf           MTH({d(0)})  = SHA-256(0x00 || d(0))
//   a node           MTH(D[n])    = SHA-256(0x01 || MTH(D[0:k]) || MTH(D[k:n])), k the largest power of two below n
// The 0x00 and 0x01 prefixes keep a leaf from ever passing for a node (second-preimage resistance). Unlike the payment
// anchor's tree (src/anchor/merkle.ts), an odd node is not carried up: the split at k is what makes consistency proofs
// possible, so a verifier holding an old tree head can check that a new one only appended to it.
//
//   inclusionProof / verifyInclusion      RFC 9162 2.1.3.1 (PATH) and 2.1.3.2
//   consistencyProof / verifyConsistency  RFC 9162 2.1.4.1 (PROOF, SUBPROOF) and 2.1.4.2
//
// Hashes are 64 lowercase hex characters throughout. sdk/typescript/src/keylog.ts carries the same few functions (the
// SDK has no dependencies), and test/keylog-merkle.test.ts holds the two to the same answers.

import { createHash } from "node:crypto";

const HEX64 = /^[0-9a-f]{64}$/;

const sha = (...parts: Uint8Array[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};
const hx = (h: string): Buffer => Buffer.from(h, "hex");

/** MTH of the empty tree: SHA-256 of nothing. */
export const EMPTY_ROOT = sha();

/** The leaf hash of an entry's bytes: SHA-256(0x00 || bytes). */
export function leafHashOf(bytes: Uint8Array): string {
  return sha(Uint8Array.of(0), bytes);
}

/** An interior node: SHA-256(0x01 || left || right). */
export function nodeHash(left: string, right: string): string {
  return sha(Uint8Array.of(1), hx(left), hx(right));
}

/** The largest power of two strictly below n (n >= 2). */
function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

function checkLeaves(leaves: readonly string[]): void {
  for (const l of leaves) if (!HEX64.test(l)) throw new Error("a leaf hash is 64 lowercase hex characters");
}

function mth(leaves: readonly string[], lo: number, hi: number): string {
  const n = hi - lo;
  if (n === 0) return EMPTY_ROOT;
  if (n === 1) return leaves[lo]!;
  const k = split(n);
  return nodeHash(mth(leaves, lo, lo + k), mth(leaves, lo + k, hi));
}

/** The Merkle Tree Hash over these leaf hashes (in log order). */
export function rootOf(leaves: readonly string[]): string {
  checkLeaves(leaves);
  return mth(leaves, 0, leaves.length);
}

/** PATH(m, D[n]): the audit path of leaf m in the tree of the first `size` leaves (default: all of them). */
export function inclusionProof(leaves: readonly string[], m: number, size = leaves.length): string[] {
  checkLeaves(leaves);
  if (!Number.isSafeInteger(size) || size < 1 || size > leaves.length) throw new Error(`no tree of ${size} leaves here`);
  if (!Number.isSafeInteger(m) || m < 0 || m >= size) throw new Error(`leaf ${m} is not in a tree of ${size}`);
  const path = (mm: number, lo: number, hi: number): string[] => {
    const n = hi - lo;
    if (n === 1) return [];
    const k = split(n);
    return mm < k ? [...path(mm, lo, lo + k), mth(leaves, lo + k, hi)] : [...path(mm - k, lo + k, hi), mth(leaves, lo, lo + k)];
  };
  return path(m, 0, size);
}

/** PROOF(m, D[n]): that the tree of the first m leaves is a prefix of the tree of the first n (default: all). */
export function consistencyProof(leaves: readonly string[], m: number, n = leaves.length): string[] {
  checkLeaves(leaves);
  if (!Number.isSafeInteger(n) || n < 0 || n > leaves.length) throw new Error(`no tree of ${n} leaves here`);
  if (!Number.isSafeInteger(m) || m < 0 || m > n) throw new Error(`a tree of ${m} leaves is not a prefix of one of ${n}`);
  if (m === 0 || m === n) return [];
  const sub = (mm: number, lo: number, hi: number, whole: boolean): string[] => {
    const nn = hi - lo;
    if (mm === nn) return whole ? [] : [mth(leaves, lo, hi)];
    const k = split(nn);
    return mm <= k ? [...sub(mm, lo, lo + k, whole), mth(leaves, lo + k, hi)] : [...sub(mm - k, lo + k, hi, false), mth(leaves, lo, lo + k)];
  };
  return sub(m, 0, n, true);
}

const odd = (x: number) => x % 2 === 1;
const half = (x: number) => Math.floor(x / 2);

/** RFC 9162 2.1.3.2: whether `leafHash` is leaf `index` of the tree of `size` leaves whose root is `root`. */
export function verifyInclusion(index: number, size: number, leafHash: string, proof: readonly string[], root: string): boolean {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return false;
  if (!HEX64.test(leafHash) || !HEX64.test(root) || !Array.isArray(proof) || !proof.every((p) => typeof p === "string" && HEX64.test(p))) return false;
  let fn = index, sn = size - 1, r = leafHash;
  for (const p of proof) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      r = nodeHash(p, r);
      if (!odd(fn)) while (!odd(fn) && fn !== 0) { fn = half(fn); sn = half(sn); }
    } else {
      r = nodeHash(r, p);
    }
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && r === root;
}

/**
 * RFC 9162 2.1.4.2: whether the tree of `newSize` leaves with root `newRoot` only appended to the tree of `oldSize`
 * leaves with root `oldRoot`. Equal sizes: the same root and an empty proof. An old empty tree is a prefix of any.
 */
export function verifyConsistency(oldSize: number, newSize: number, oldRoot: string, newRoot: string, proof: readonly string[]): boolean {
  if (!Number.isSafeInteger(oldSize) || !Number.isSafeInteger(newSize) || oldSize < 0 || oldSize > newSize) return false;
  if (!HEX64.test(oldRoot) || !HEX64.test(newRoot) || !Array.isArray(proof) || !proof.every((p) => typeof p === "string" && HEX64.test(p))) return false;
  if (oldSize === newSize) return proof.length === 0 && oldRoot === newRoot;
  if (oldSize === 0) return proof.length === 0 && oldRoot === EMPTY_ROOT;
  const path = (oldSize & (oldSize - 1)) === 0 ? [oldRoot, ...proof] : [...proof];
  if (path.length === 0) return false;
  let fn = oldSize - 1, sn = newSize - 1;
  while (odd(fn)) { fn = half(fn); sn = half(sn); }
  let fr = path[0]!, sr = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (odd(fn) || fn === sn) {
      fr = nodeHash(c, fr);
      sr = nodeHash(c, sr);
      if (!odd(fn)) while (!odd(fn) && fn !== 0) { fn = half(fn); sn = half(sn); }
    } else {
      sr = nodeHash(sr, c);
    }
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && fr === oldRoot && sr === newRoot;
}
