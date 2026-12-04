// The one source of secret random bytes in Purser: the operating system's CSPRNG, through WebCrypto's
// crypto.getRandomValues, the same call in Node, Cloudflare Workers and the browser. WebAuthn challenges, session
// tokens, API keys, AES-GCM nonces, signed-request nonces and every other secret draw from it
// (docs/security/post-quantum.md, "Randomness"; test/randomness.test.ts holds the call sites to it).
//
// A quantum RNG would add nothing here: the OS CSPRNG is already unpredictable to any attacker, classical or quantum,
// once it is seeded. What goes wrong in practice is the use (Math.random, a time stamp as a nonce, a reused IV, a
// stubbed source), and that is what this module and its guard test are for.
//
// Before the first bytes leave it, the source is checked once (selfTestRandom): two draws of 32 bytes that are all
// zero, one byte repeated, or equal to each other mean a broken or stubbed generator, and nothing is issued from it.
// Not at import: a Worker may not draw random values in its global scope, so the check runs on the first draw.

/** Fills the array with random bytes, in place. */
export type RandomSource = (into: Uint8Array<ArrayBuffer>) => void;

export class RandomnessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RandomnessError";
  }
}

/** WebCrypto's limit for one getRandomValues call. */
export const MAX_RANDOM_BYTES = 65_536;

const SELF_TEST_BYTES = 32;

/**
 * A failed health check of the source, for Sentinel Guard (src/guard/, kind csprng.health_failed): a code, never a byte
 * of what was drawn. Heard by onRandomnessFailure; the refusal (RandomnessError) stands whatever a listener does.
 */
export interface RandomnessFailure { event: "csprng.health_failed"; code: "no_webcrypto" | "all_zero" | "repeated_byte" | "equal_draws"; at: string }
const failureListeners = new Set<(e: RandomnessFailure) => void>();

/** Hears every failed health check (the runner's audit log, src/guard/runner.ts wireGuardSignals). Returns the unsubscribe. */
export function onRandomnessFailure(listener: (e: RandomnessFailure) => void): () => void {
  failureListeners.add(listener);
  return () => failureListeners.delete(listener);
}

function failed(code: RandomnessFailure["code"], message: string): RandomnessError {
  const e: RandomnessFailure = { event: "csprng.health_failed", code, at: new Date().toISOString() };
  for (const l of failureListeners) {
    try { l(e); } catch { /* a listener cannot stop the refusal */ }
  }
  return new RandomnessError(message);
}

const osSource: RandomSource = (into) => {
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") throw failed("no_webcrypto", "no WebCrypto here: crypto.getRandomValues is missing, so no secret can be made");
  crypto.getRandomValues(into);
};

/**
 * Refuses an obviously broken source: either of two 32-byte draws all zero or one byte repeated, or the two draws
 * equal. The chance a working generator fails it is below 2^-240. Not a statistical test of quality: it catches a
 * stub, a zeroed buffer, a stuck or replayed generator, which are how randomness fails in real code.
 */
export function selfTestRandom(source: RandomSource = osSource): void {
  const a = new Uint8Array(SELF_TEST_BYTES), b = new Uint8Array(SELF_TEST_BYTES);
  source(a);
  source(b);
  for (const [name, d] of [["first", a], ["second", b]] as const) {
    if (d.every((x) => x === 0)) throw failed("all_zero", `the random source is broken: its ${name} draw is all zero`);
    if (d.every((x) => x === d[0])) throw failed("repeated_byte", `the random source is broken: its ${name} draw is one byte repeated`);
  }
  if (a.every((x, i) => x === b[i])) throw failed("equal_draws", "the random source is broken: two draws gave the same bytes");
}

let tested = false;

/** `n` bytes from the OS CSPRNG (1 to 65,536), after the source has passed its self-test once. */
export function secureRandomBytes(n: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(n) || n < 1 || n > MAX_RANDOM_BYTES) throw new RangeError(`secure random bytes come 1 to ${MAX_RANDOM_BYTES} at a time, not ${n}`);
  if (!tested) {
    selfTestRandom();
    tested = true;
  }
  const out = new Uint8Array(n);
  osSource(out);
  return out;
}

/** `n` random bytes as lower-case hex (2n characters). */
export function secureRandomHex(n: number): string {
  let s = "";
  for (const b of secureRandomBytes(n)) s += b.toString(16).padStart(2, "0");
  return s;
}

/** `n` random bytes as unpadded base64url (as Node's Buffer#toString("base64url") writes it). */
export function secureRandomB64u(n: number): string {
  let s = "";
  for (const b of secureRandomBytes(n)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
