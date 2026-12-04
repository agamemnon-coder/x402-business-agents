// The homomorphic circuit the evaluator runs (docs/security/fhe.md, "The circuit"). It holds no secret key: it adds,
// multiplies and rotates ciphertexts under the client's public evaluation keys, and multiplies them by plaintexts made
// from its own limit. It cannot read any value, its own result included.
//
// A value is 64 bits in a block of 64 slots, least significant first (bit i in slot i). For a limit L the evaluator
// holds in the clear, let K = 2^64 - 1 - L (the bitwise complement of L). Then
//
//   amount <= L                 iff  amount + K < 2^64           (no carry out of the 64-bit sum)
//   total + amount <= L         iff  total + amount + K < 2^64
//
// The carry out of X + Y is a parallel-prefix tree over (generate, propagate) pairs, g_i = x_i y_i and p_i = x_i XOR y_i:
// at step k (1, 2, 4, ..., 32) slot i takes the pair 2^(k) slots above it (one rotation) and combines
//   G <- G_hi + P_hi * G_lo,   P <- P_hi * P_lo
// so after six steps slot 0 holds the carry out of all 64 bits: six multiplications deep. Bits are 0 or 1 in Z_t, and
// G_hi and P_hi * G_lo are never both 1, so the sum is the OR. A three-operand sum first goes through one carry-save
// step (s = a XOR b XOR K, c = majority(a, b, K), then X = s, Y = c shifted up one bit): one more multiplication.
//
// The result is 1 - carry in slot 0 and zero in every other slot (a final mask, so no partial sum of the limit's bits
// reaches the client), switched down to the last modulus level (236 KB instead of 1.6 MB; measured, the client keeps
// about 25 bits of noise budget there: docs/evidence/fhe-cost-2026-12-04.json).

import type { Ciphertext, Evaluator, GaloisKeys, Plaintext, RelinKeys } from "node-seal";
import { VALUE_BITS, type FheCheck } from "./params.js";
import { Arena, bitsOf, encodeSlots, type FheContext } from "./seal.js";

export interface EvalKeys {
  relin: RelinKeys;
  galois: GaloisKeys;
}

const MASK64 = (1n << BigInt(VALUE_BITS)) - 1n;

/** Runs one check on ciphertexts already loaded and checked; returns the result ciphertext (the caller frees it). */
export function runCheck(f: FheContext, ev: Evaluator, keys: EvalKeys, check: FheCheck, inputs: readonly Ciphertext[], limitCents: bigint, arena: Arena): Ciphertext {
  const { seal } = f;
  const ct = (): Ciphertext => arena.track(new seal.Ciphertext());
  const pt = (vals: readonly (number | bigint)[]): Plaintext => arena.track(encodeSlots(f, vals));
  const mul = (a: Ciphertext, b: Ciphertext): Ciphertext => { const c = ct(); ev.multiply(a, b, c); ev.relinearizeInplace(c, keys.relin); return c; };
  const mulP = (a: Ciphertext, p: Plaintext): Ciphertext => { const c = ct(); ev.multiplyPlain(a, p, c); return c; };
  const add = (a: Ciphertext, b: Ciphertext): Ciphertext => { const c = ct(); ev.add(a, b, c); return c; };
  const sub = (a: Ciphertext, b: Ciphertext): Ciphertext => { const c = ct(); ev.sub(a, b, c); return c; };
  const addP = (a: Ciphertext, p: Plaintext): Ciphertext => { const c = ct(); ev.addPlain(a, p, c); return c; };
  const rot = (a: Ciphertext, k: number): Ciphertext => { const c = ct(); ev.rotateRows(a, k, keys.galois, c); return c; };

  if (limitCents < 0n || limitCents > MASK64) throw new Error("a limit is 0 to 2^64 - 1 cents");
  const k = bitsOf(MASK64 - limitCents);
  const K = pt(k);
  const oneMinus2K = pt(k.map((b) => 1 - 2 * b));
  const notK = pt(k.map((b) => 1 - b));

  let G: Ciphertext, P: Ciphertext;
  if (check === "amount_le_limit") {
    const [x] = inputs;
    if (!x || inputs.length !== 1) throw new Error("amount_le_limit takes one ciphertext");
    G = mulP(x, K); //                        x AND K
    P = addP(mulP(x, oneMinus2K), K); //      x XOR K
  } else {
    const [a, b] = inputs;
    if (!a || !b || inputs.length !== 2) throw new Error("total_plus_amount_le_limit takes two ciphertexts");
    const ab = mul(a, b);
    const aXorB = sub(add(a, b), add(ab, ab));
    const s = addP(mulP(aXorB, oneMinus2K), K); //                    a XOR b XOR K
    const aOrB = sub(add(a, b), ab);
    const c = add(mulP(aOrB, K), mulP(ab, notK)); //                  majority(a, b, K)
    // c shifted up one bit: slot i takes slot i - 1. Slot 0 takes the row's last slot, which is zero: a, b and K are
    // zero outside the block, and c's top bit is zero because a, b < 2^53.
    const y = rot(c, -1);
    G = mul(s, y);
    P = sub(add(s, y), add(G, G));
  }
  for (let step = 1; step < VALUE_BITS; step *= 2) {
    const Gh = rot(G, step), Ph = rot(P, step);
    const nextG = add(Gh, mul(Ph, G));
    P = mul(Ph, P);
    G = nextG;
  }
  // within = (1 - carry) in slot 0, zero elsewhere.
  const neg = ct();
  ev.negate(G, neg);
  const within = mulP(addP(neg, pt([1])), pt([1]));
  const out = new seal.Ciphertext();
  ev.cipherModSwitchTo(within, f.context.lastParmsId(), out);
  return out;
}
