// A lost or stolen Purser OS laptop (docs/security/purser-os-hardening.md, 10). The owner reports it from Purser Cloud
// or the phone; the report is signed with the owner's passkey (so no model, agent or API can report or un-report a
// device), over
//
//   hash      = SHA-256("purser/device-lost/v1" || 0x00 || JCS(report))
//   challenge = base64url(SHA-256("purser/device-lost/v1" || 0x01 || hash || nonce))
//
// with its OWN outer tag, never the approval's ("purser/approve/v1"): a lost-report signature is never an approval of
// anything, and no approval signature is a lost report (both refusals tested). The 32-byte nonce is the one-time
// challenge Purser Cloud issued (cloud/src/deviceLost.ts): a recorded report cannot be replayed there; N1, N3 and the
// laptop receive it with the report and check the same signature.
// N1, N3 and Purser Cloud each verify it themselves and append the revocations to their key log: notary N2's key and
// the vault's approval keys on that laptop. From then on:
//   - the quorum refuses N2's co-signatures (countedWithRevocations), whatever they say;
//   - the laptop's attestation is refused (refusedDevice, used with mayCoSign in src/attest/deviceAttestation.ts);
//   - the laptop, if it boots online again and receives the report over its N2 link, verifies the same signature with
//     the owner's pinned passkey and wipes its sealed vault keys (appliance/hardening, purser-hardening lost-check).
// Revocation only ever removes trust; nothing here can add a key.
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { PasskeyRow } from "../passkey/ledger.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { verifyApprovalSignature } from "../passkey/webauthn.js";
import { countedNotaries, type NotarySetting } from "./guard.js";
import type { QuorumTier } from "./policyChain.js";
import { LostNonce, LostReport, lostChallengeOf, lostReportHash, type Revocation } from "./lostReport.js";

// The report's shape and hashes live in ./lostReport.ts (light enough for the Worker); here, as before, too.
export { LostReport, lostChallengeOf, lostReportHash, refusedDevice, type Revocation } from "./lostReport.js";

export type LostVerdict = { ok: true; revocations: Revocation[]; report_sha256: string } | { ok: false; reason: string };

const revocationsOf = (r: LostReport, sha: string): Revocation[] => [
  ...r.revoke.notary_key_ids.map((k) => ({ key_id: k, kind: "notary" as const, device: r.device, company: r.company, revoked_at: r.reported_at, report_sha256: sha })),
  ...r.revoke.vault_key_ids.map((k) => ({ key_id: k, kind: "vault" as const, device: r.device, company: r.company, revoked_at: r.reported_at, report_sha256: sha })),
];

/**
 * N1's, N3's and Purser Cloud's check of a report: a well-formed report, signed by one of the company's ACTIVE owner
 * passkeys (user verification required, not in a cross-origin frame). Then the revocations for the key log.
 */
export async function acceptLostReport(raw: unknown, assertion: AuthenticationResponseJSON, ownerPasskeys: readonly PasskeyRow[], nonce: string): Promise<LostVerdict> {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, reason: "not a device-lost report" };
  if (!LostNonce.safeParse(nonce).success) return { ok: false, reason: "the report's nonce is not 32 bytes of base64url" };
  const pk = ownerPasskeys.find((p) => p.credential_id === assertion.id && p.status === "ACTIVE");
  if (!pk) return { ok: false, reason: "the report is not signed by an enrolled owner passkey" };
  const sha = lostReportHash(r.data);
  const v = await verifyApprovalSignature(assertion, sha, pk, 0, { exact: lostChallengeOf(sha, nonce) });
  if (!v.ok) return { ok: false, reason: `the owner's passkey signature does not verify: ${v.reason}` };
  return { ok: true, revocations: revocationsOf(r.data, sha), report_sha256: sha };
}

/** The laptop's own check of a report it received (synchronous, offline: its pinned copy of the owner's passkeys). */
export function verifyLostNotice(raw: unknown, assertion: AuthenticationResponseJSON, ownerPasskeys: readonly PasskeyRow[], device: string, nonce: unknown): LostVerdict {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, reason: "not a device-lost report" };
  const n = LostNonce.safeParse(nonce);
  if (!n.success) return { ok: false, reason: "the report's nonce is not 32 bytes of base64url" };
  if (r.data.device !== device) return { ok: false, reason: "the report is about another device" };
  const pk = ownerPasskeys.find((p) => p.credential_id === assertion.id && p.status === "ACTIVE");
  if (!pk) return { ok: false, reason: "not signed by a pinned owner passkey" };
  const sha = lostReportHash(r.data);
  const v = verifyStoredSignature(assertion, sha, pk, { exact: lostChallengeOf(sha, n.data) });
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

