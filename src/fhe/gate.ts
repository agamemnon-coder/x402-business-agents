// The FHE prototype's gate (docs/security/fhe.md): every client and evaluator entry asks it before it touches a key,
// a ciphertext or the WebAssembly module. Two locks, both must open:
//   1. the crypto-agility switch lists the scheme (src/config/cryptoAgility.ts, kind "fhe-scheme"): removing it there,
//      or PURSER_CRYPTO_DISABLE=fhe-scheme:<id>, refuses it everywhere, naming the switch;
//   2. the prototype's own opt-in, PURSER_FHE_PROTOTYPE=1: off by default.
// The prototype never approves or pays: its answer is advice to a person or a rule, never a payment's authority.

import { cryptoRefusal, FHE_PROTOTYPE_ENV } from "../config/cryptoAgility.js";
import { FHE_SCHEME } from "./params.js";

export type GateEnv = Readonly<Record<string, string | undefined>>;

/** Why the prototype may not run now (the switch's reason first), or null when it may. Never throws. */
export function fheRefusal(env: GateEnv = process.env, scheme: string = FHE_SCHEME): string | null {
  const off = cryptoRefusal("fhe-scheme", scheme);
  if (off) return off;
  if (env[FHE_PROTOTYPE_ENV] !== "1") return `the FHE prototype is off (set ${FHE_PROTOTYPE_ENV}=1 to run it; docs/security/fhe.md): refused`;
  return null;
}

/** Throws the refusal, when there is one. */
export function assertFheAllowed(env: GateEnv = process.env, scheme: string = FHE_SCHEME): void {
  const why = fheRefusal(env, scheme);
  if (why) throw new FheRefusedError(why);
}

export class FheRefusedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "FheRefusedError";
  }
}
