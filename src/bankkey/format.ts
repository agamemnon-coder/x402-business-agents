// The bank key's formats without its cryptography (docs/security/bank-key-quorum.md): the document version, canonical
// JSON, SHA-256 and wiping, apart from ./wire.ts so that the execution guard's question (./vault.ts bankKeyRefusal, read by
// src/policy/approvals.ts) never loads X-Wing: the passkey code and Purser Cloud's engine load @noble/post-quantum only
// by a dynamic import (test/passkey-pq.test.ts).
import { createHash } from "node:crypto";

export const BANK_KEY_FORMAT = "purser.bank-key/v1";

export const sha256Hex = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");

/** Zeroes every buffer given: the share and credential copies Purser holds, once used. */
export function wipe(...bufs: (Uint8Array | null | undefined)[]): void {
  for (const b of bufs) b?.fill(0);
}

/** Canonical JSON of strings, arrays and plain objects (RFC 8785 for JSON without numbers), as the notary's canonical.ts. */
export function canonicalJson(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new Error("no numbers or other values in a bank-key document");
}
