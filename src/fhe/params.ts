// The FHE prototype's one parameter set (docs/security/fhe.md, "Scheme and parameters"). A prototype: it never
// approves or pays, it is not on the money path, and it runs only when PURSER_FHE_PROTOTYPE=1 and the crypto-agility
// switch lists its scheme (src/fhe/gate.ts).
//
// BFV (Brakerski/Fan-Vercauteren) in Microsoft SEAL 4.1.2, through node-seal 7.0.0 (WebAssembly; both MIT):
//   N = 16384           the ring dimension (polynomial modulus degree x^N + 1)
//   log2 q = 410        seven 50-bit primes and one 60-bit special prime (key switching)
//   t = 65537           the plaintext modulus: a prime = 1 mod 2N, so N slots of integers mod t (batching)
//   secret: ternary, error: SEAL's centered binomial, standard deviation 3.2
// The HomomorphicEncryption.org Security Standard (v1.1, 21 Nov 2018), Table 2 (cost model BKZ.qsieve, a quantum
// computer's sieve; secret in (-1, 1)), allows log2 q up to 411 at N = 16384 for 128-bit post-quantum security; its
// Table 1 (BKZ.sieve, classical) allows 438, which is what SEAL's BFVDefault(16384) uses. We take the post-quantum
// row: 410 <= 411. SEAL itself enforces the classical row (SecLevelType.tc128) when the context is made.
//
// A new parameter set is a new scheme id on the switch; an id never changes meaning.

/** The scheme id, as the crypto-agility switch names it (kind "fhe-scheme"). */
export const FHE_SCHEME = "purser.fhe/bfv-n16384-q410-t65537/v1" as const;

export const POLY_DEGREE = 16384;
/** The coefficient modulus primes' bit sizes: 7 x 50 + 60 = 410. */
export const COEFF_BITS: readonly number[] = [50, 50, 50, 50, 50, 50, 50, 60];
/** The plaintext modulus's bit size; SEAL picks the prime (65537 for N = 16384). */
export const PLAIN_BITS = 17;
export const PLAIN_MODULUS = 65537n;
/** The HE standard's bound for this N at 128-bit post-quantum security (Table 2, BKZ.qsieve, ternary secret). */
export const HE_STANDARD_PQ_MAX_LOG_Q = 411;

/** Each value is 64 bits, least significant first, in a block of 64 slots; the circuit reads slot 0 of the block. */
export const VALUE_BITS = 64;
/** The rotations the circuit needs: the carry tree's 1, 2, 4, ..., 32, and -1 to shift the carries of a three-operand sum. */
export const GALOIS_STEPS: readonly number[] = [1, 2, 4, 8, 16, 32, -1];

/** Amounts, running totals and limits are integer cents, 0 to 2^53 - 1 (a JavaScript safe integer). Never floats. */
export const MAX_CENTS = Number.MAX_SAFE_INTEGER;

/** What the evaluator computes, on ciphertexts, against a limit it holds in the clear. */
export type FheCheck = "amount_le_limit" | "total_plus_amount_le_limit";
export const FHE_CHECKS: readonly FheCheck[] = ["amount_le_limit", "total_plus_amount_le_limit"];
/** The encrypted inputs of each check, in order. */
export const CHECK_INPUTS: Readonly<Record<FheCheck, readonly ("amount" | "total")[]>> = {
  amount_le_limit: ["amount"],
  total_plus_amount_le_limit: ["total", "amount"],
};

/**
 * Size caps on what a party accepts before anything is parsed (measured, zstd: a seeded input ciphertext 0.83 MB, a
 * result 0.24 MB at the last modulus level (1.6 MB at the top), the seeded relinearization keys 6.7 MB, the seeded
 * Galois keys 46.9 MB; docs/evidence/fhe-cost-2026-12-04.json). At least twice the measured size.
 */
export const MAX_BLOB_BYTES = {
  ciphertext: 4 * 1024 * 1024,
  relin: 16 * 1024 * 1024,
  galois: 128 * 1024 * 1024,
} as const;
