// A lost-laptop report's shape and hashes (./revocation.ts has the whole story): the parts Purser Cloud's Worker and the
// link attestation need, with no passkey verifier or notary guard behind them, so the Worker's eager bundle stays free
// of the engine's code (test/cloud-engine-bundle.test.ts). ./revocation.ts re-exports them.
import { createHash } from "node:crypto";
import { z } from "zod";

export const LOST_TAG = "purser/device-lost/v1";
const keyId = z.string().regex(/^[0-9a-f]{16,64}$/);
export const LostReport = z.object({
  schema: z.literal(LOST_TAG),
  company: z.string().min(1).max(80),
  device: z.string().regex(/^[a-z0-9-]{1,64}$/),
  reported_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/),
  revoke: z.object({ notary_key_ids: z.array(keyId).max(4), vault_key_ids: z.array(keyId).max(16) }).strict(),
  wipe: z.boolean(),
}).strict();
export type LostReport = z.infer<typeof LostReport>;

/**
 * One revocation of a lost-laptop report: a notary key, a vault key, or (kind "device", key_id "device:<device>") the
 * device itself, which Purser Cloud records for every report, whatever keys it names (refusedDevice reads the device).
 */
export interface Revocation { key_id: string; kind: "notary" | "vault" | "device"; device: string; company: string; revoked_at: string; report_sha256: string }

/** JCS (RFC 8785) for the plain strings, booleans and arrays a report holds. */
function jcs(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
/** The one-time nonce a report is signed with: 32 bytes, base64url. */
export const LostNonce = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** What the owner's passkey signs for a report (its own domain: 0x01 after the tag, the report's hash, the nonce). */
export function lostChallengeOf(reportSha256: string, nonceB64u: string): string {
  if (!/^[0-9a-f]{64}$/.test(reportSha256) || !LostNonce.safeParse(nonceB64u).success) throw new Error("a report hash is 64 hex and a nonce 32 bytes of base64url");
  return createHash("sha256").update(LOST_TAG, "utf8").update(Buffer.from([1])).update(Buffer.from(reportSha256, "hex")).update(Buffer.from(nonceB64u, "base64url")).digest("base64url");
}
export const lostReportHash = (r: LostReport) => createHash("sha256").update(LOST_TAG, "utf8").update(Buffer.from([0])).update(jcs(LostReport.parse(r)), "utf8").digest("hex");

/** Attestation from a laptop reported lost is refused, whatever its quote says. */
export const refusedDevice = (device: string, log: readonly Revocation[]) => log.some((x) => x.device === device);
