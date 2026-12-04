// A lost or stolen Purser OS laptop (docs/security/purser-os-hardening.md, 10). The owner reports it from Purser Cloud
// or the phone; the report is signed with the owner's passkey (the same ceremony as an approval: the WebAuthn
// challenge is SHA-256("purser/approve/v1" || hash), so no model, agent or API can report or un-report a device), over
//
//   hash = SHA-256("purser/device-lost/v1" || 0x00 || JCS(report))
//
// which can never equal a payment's terms hash (a terms hash is SHA-256 of JCS(terms), which starts with "{").
// N1, N3 and Purser Cloud each verify it themselves and append the revocations to their key log: notary N2's key and
// the vault's approval keys on that laptop. From then on:
//   - the quorum refuses N2's co-signatures (countedWithRevocations), whatever they say;
//   - the laptop's attestation is refused (refusedDevice, used with mayCoSign in src/attest/deviceAttestation.ts);
//   - the laptop, if it boots online again and receives the report over its N2 link, verifies the same signature with
//     the owner's pinned passkey and wipes its sealed vault keys (appliance/hardening, purser-hardening lost-check).
// Revocation only ever removes trust; nothing here can add a key.
import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import type { PasskeyRow } from "../passkey/ledger.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { verifyApprovalSignature } from "../passkey/webauthn.js";
import { countedNotaries, type NotarySetting } from "./guard.js";
import type { QuorumTier } from "./policyChain.js";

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

export interface Revocation { key_id: string; kind: "notary" | "vault"; device: string; company: string; revoked_at: string; report_sha256: string }

/** JCS (RFC 8785) for the plain strings, booleans and arrays a report holds. */
function jcs(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${jcs((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const lostReportHash = (r: LostReport) => createHash("sha256").update(LOST_TAG, "utf8").update(Buffer.from([0])).update(jcs(LostReport.parse(r)), "utf8").digest("hex");

export type LostVerdict = { ok: true; revocations: Revocation[]; report_sha256: string } | { ok: false; reason: string };

const revocationsOf = (r: LostReport, sha: string): Revocation[] => [
  ...r.revoke.notary_key_ids.map((k) => ({ key_id: k, kind: "notary" as const, device: r.device, company: r.company, revoked_at: r.reported_at, report_sha256: sha })),
  ...r.revoke.vault_key_ids.map((k) => ({ key_id: k, kind: "vault" as const, device: r.device, company: r.company, revoked_at: r.reported_at, report_sha256: sha })),
];

/**
 * N1's, N3's and Purser Cloud's check of a report: a well-formed report, signed by one of the company's ACTIVE owner
 * passkeys (user verification required, not in a cross-origin frame). Then the revocations for the key log.
 */
export async function acceptLostReport(raw: unknown, assertion: AuthenticationResponseJSON, ownerPasskeys: readonly PasskeyRow[]): Promise<LostVerdict> {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, reason: "not a device-lost report" };
  const pk = ownerPasskeys.find((p) => p.credential_id === assertion.id && p.status === "ACTIVE");
  if (!pk) return { ok: false, reason: "the report is not signed by an enrolled owner passkey" };
  const sha = lostReportHash(r.data);
  const v = await verifyApprovalSignature(assertion, sha, pk, 0);
  if (!v.ok) return { ok: false, reason: `the owner's passkey signature does not verify: ${v.reason}` };
  return { ok: true, revocations: revocationsOf(r.data, sha), report_sha256: sha };
}

/** The laptop's own check of a report it received (synchronous, offline: its pinned copy of the owner's passkeys). */
export function verifyLostNotice(raw: unknown, assertion: AuthenticationResponseJSON, ownerPasskeys: readonly PasskeyRow[], device: string): LostVerdict {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, reason: "not a device-lost report" };
  if (r.data.device !== device) return { ok: false, reason: "the report is about another device" };
  const pk = ownerPasskeys.find((p) => p.credential_id === assertion.id && p.status === "ACTIVE");
  if (!pk) return { ok: false, reason: "not signed by a pinned owner passkey" };
  const sha = lostReportHash(r.data);
  const v = verifyStoredSignature(assertion, sha, pk);
  return v.ok ? { ok: true, revocations: revocationsOf(r.data, sha), report_sha256: sha } : { ok: false, reason: v.reason };
}

/** The key log's view: every revoked key id, and every device reported lost. */
export function revokedSets(log: readonly Revocation[]): { keys: Set<string>; devices: Set<string> } {
  return { keys: new Set(log.map((x) => x.key_id)), devices: new Set(log.map((x) => x.device)) };
}

/**
 * The quorum with the key log applied: a co-signature by a revoked notary key is not counted (and is named as the
 * problem), before src/notary/guard.ts's own count runs on the rest.
 */
export function countedWithRevocations(s: NotarySetting, stored: string[], tier: QuorumTier, expected: { terms_sha256: string; request_id: string; expires_at: string }, now: Date, revoked: ReadonlySet<string>): { names: Set<string>; problem: string | null } {
  let problem: string | null = null;
  const kept = stored.filter((json) => {
    let id = "";
    try { id = String((JSON.parse(json) as { key_id?: unknown }).key_id ?? ""); } catch { return true; }
    if (!revoked.has(id)) return true;
    const n = s.doc.quorum.notaries.find((x) => x.key_id === id);
    problem ??= `${n?.name ?? "a notary"}'s key ${id.slice(0, 16)} was revoked (device reported lost): its co-signature does not count`;
    return false;
  });
  const r = countedNotaries(s, kept, tier, expected, now);
  return { names: r.names, problem: problem ?? r.problem };
}

/** Attestation from a laptop reported lost is refused, whatever its quote says. */
export const refusedDevice = (device: string, log: readonly Revocation[]) => log.some((x) => x.device === device);
