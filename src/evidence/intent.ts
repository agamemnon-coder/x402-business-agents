// Selective disclosure of an agent's intent (docs/evidence-for-disputes.md): each agent run commits to the first user
// turn exactly as sent to the model (src/agents/loop.ts sentPromptOf: redacted, then minimised) with a fresh 32-byte
// salt, and the commitment goes on the audit chain in the run's agent.run row:
//
//   commitment = SHA-256("purser/intent/v1" || salt (32 bytes) || prompt as sent (UTF-8)), lowercase hex
//
// The salt is sealed beside the chain with the run's own words (src/audit/seal.ts, intent_salt): erasable, never in a
// row. A dispute evidence pack carries the commitment alone, which says nothing of the prompt (the salt makes guessing
// it useless); when the company's owner chooses to reveal it, the salt and the prompt open it, and anyone can check
// them against the commitment the company signed. Isomorphic enough for a verifier: Node's crypto only.

import { createHash, randomBytes } from "node:crypto";

/** The tag of an intent commitment, hashed in front of the salt and the prompt. */
export const INTENT_TAG = "purser/intent/v1";

const HEX64 = /^[0-9a-f]{64}$/;
/** A commitment or a salt: 32 bytes as 64 lowercase hex characters. */
export const isHex32 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);

/** A new salt: 32 random bytes, hex. */
export const newIntentSalt = (): string => randomBytes(32).toString("hex");

/** SHA-256("purser/intent/v1" || salt || prompt as sent), hex. Throws on a salt that is not 32 bytes of hex. */
export function intentCommitment(saltHex: string, promptAsSent: string): string {
  if (!isHex32(saltHex)) throw new Error("an intent salt is 32 bytes as 64 lowercase hex characters");
  return createHash("sha256").update(INTENT_TAG, "utf8").update(Buffer.from(saltHex, "hex")).update(promptAsSent, "utf8").digest("hex");
}
