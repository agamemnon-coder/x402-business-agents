// On its own (24 Dec 2026), so that the Worker's own start, which marks what is pushed (./accountMarks.ts), loads nothing of the engine.
import { createHash, hkdfSync } from "node:crypto";

/** The key a company's accounts are marked with, of its engine's file key: the same in its ledger and in the cloud's database (./accountMarks.ts). */
export function accountKeyOf(raw: Uint8Array, tenantId: string): { kid: string; key: Buffer } {
  const key = Buffer.from(hkdfSync("sha256", raw, Buffer.alloc(0), `purser-account/v1|${tenantId}`, 32));
  return { key, kid: createHash("sha256").update("purser-account-kid|").update(key).digest("hex").slice(0, 8) };
}
