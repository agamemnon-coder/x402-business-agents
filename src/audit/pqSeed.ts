// The runner's own ML-DSA key file (25 Dec 2026; docs/security/post-quantum.md, docs/security/key-custody.md). Before,
// the ML-DSA half of a checkpoint was derived from the Ed25519 key's seed: one secret behind both signatures, so one
// stolen file gave both. A new key is two secrets made apart: the Ed25519 PEM, and this file with 32 random bytes, which
// can sit in another place (another disk, another person's keeping, another mount).
//
// The file is one line, "purser-ml-dsa-seed/v1:" and the 32 bytes in base64url; mode 0600, as the PEM's. A seed that is
// the Ed25519 key's own is refused: that would be one secret in two files. Errors name the setting, never a value.

import { timingSafeEqual, type KeyObject } from "node:crypto";
import { secureRandomBytes } from "../crypto/random.js";
import { ed25519Seed } from "./pq.js";

const PREFIX = "purser-ml-dsa-seed/v1:";

/** A new seed as its file holds it. */
export const newPqSeedText = (): string => `${PREFIX}${Buffer.from(secureRandomBytes(32)).toString("base64url")}\n`;

/** The seed a file or a setting holds, checked against the Ed25519 key it signs beside; throws with `name`, never the value. */
export function parsePqSeed(text: string, name: string, beside: KeyObject | null): Uint8Array {
  const m = new RegExp(`^${PREFIX}([A-Za-z0-9_-]{43})$`).exec(text.trim());
  const seed = m ? new Uint8Array(Buffer.from(m[1]!, "base64url")) : null;
  if (!seed || seed.length !== 32) throw new Error(`${name} is not an ML-DSA seed file (npm run verify-audit -- keygen makes one)`);
  if (seed.every((b) => b === seed[0])) throw new Error(`${name} is no random seed: every byte is the same`);
  if (beside && timingSafeEqual(seed, ed25519Seed(beside))) throw new Error(`${name} holds the Ed25519 key's own seed: the two keys must be made apart`);
  return seed;
}
