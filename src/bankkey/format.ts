// The bank key's formats without its cryptography (docs/security/bank-key-quorum.md): the document version, canonical
// JSON, SHA-256 and wiping, apart from ./wire.ts so that the execution guard's question (./vault.ts bankKeyRefusal, read by
// src/policy/approvals.ts) never loads X-Wing: the passkey code and Purser Cloud's engine load @noble/post-quantum only
// by a dynamic import (test/passkey-pq.test.ts).
import { createHash } from "node:crypto";
import { canonicalJson as sharedCanonicalJson } from "../lib/canonicalJson.js";

export const BANK_KEY_FORMAT = "purser.bank-key/v1";

export const sha256Hex = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");

/** Zeroes every buffer given: the share and credential copies Purser holds, once used. */
export function wipe(...bufs: (Uint8Array | null | undefined)[]): void {
  for (const b of bufs) b?.fill(0);
}

/** Canonical JSON of strings, arrays and plain objects (RFC 8785 for JSON without numbers), as the notary's canonical.ts. */
export function canonicalJson(v: unknown): string {
  return sharedCanonicalJson(v, "no-numbers");
}
