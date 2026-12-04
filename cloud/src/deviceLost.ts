// A lost or stolen Purser OS laptop, in Purser Cloud's key log (docs/security/purser-os-hardening.md, 10): the owner
// signs a purser/device-lost/v1 report (src/notary/revocation.ts) with their own passkey, here, and the Cloud records
// the revocations it names (N2's notary key ids and the vault's approval key ids) for this company only. From then on
// the device's attestation is refused (src/attest/linkAttestation.ts) and a revoked key's co-signature is not counted
// (countedWithRevocations).
//
//   POST /v1/security/devices/lost/challenge   { report }                              -> { report_sha256, challenge }
//   POST /v1/security/devices/lost             { report, credential_id, assertion }   -> { revocations, report_sha256 }
//   GET  /v1/security/devices/revocations                                             -> { revocations }
//
// The challenge is SHA-256("purser/approve/v1" || SHA-256("purser/device-lost/v1" || 0 || JCS(report))), as every
// approval's is (CLAUDE.md invariant 1): no model, agent or key approves a revocation, only an owner's passkey. A
// session only, an owner only, the report's company must be the caller's company, and every query carries the tenant
// id (invariant 4). The report is data: parsed with zod before anything reads it (invariant 6).
import { z } from "zod";
import { approvalChallengeOf } from "../../src/lib/challengeDomain.js";
import { LostReport, lostReportHash, type Revocation } from "../../src/notary/revocation.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import type { Sql } from "./store.js";

export const DEVICE_REVOCATIONS = "CREATE TABLE IF NOT EXISTS device_revocations (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, kind TEXT NOT NULL, device TEXT NOT NULL, revoked_at TEXT NOT NULL, report_sha256 TEXT NOT NULL, by_user TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id))";

const Assertion = z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict();
export const LostChallengeBody = z.object({ report: z.unknown() }).strict();
export const LostBody = z.object({ report: z.unknown(), credential_id: z.string().min(16).max(512).regex(/^[A-Za-z0-9_-]+$/), assertion: Assertion }).strict();

/** The signer's sign-in passkey and person, as the company's own tables hold them (looked up by the caller's tenant). */
export interface OwnerCredential { user_id: string; x: string; y: string; counter: number; role: string; erased_at: string | null }

export type LostOutcome = { ok: true; report_sha256: string; revocations: Revocation[] } | { ok: false; status: 400 | 403; reason: string };

/** The report, checked, and what the owner's passkey must sign. */
export async function lostChallenge(raw: unknown, tenantId: string): Promise<{ ok: true; report_sha256: string; challenge: string } | { ok: false; status: 400 | 403; reason: string }> {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, status: 400, reason: "not a purser/device-lost/v1 report" };
  if (r.data.company !== tenantId) return { ok: false, status: 403, reason: "the report names another company" };
  const sha = lostReportHash(r.data);
  return { ok: true, report_sha256: sha, challenge: await approvalChallengeOf(sha) };
}

/**
 * Verify the owner's passkey over the report and record its revocations, for this company only. `credential` is the
 * signer's passkey looked up in this company; `bump` moves its counter. Refused: another company's report, a person who
 * is not the signed-in owner, an erased owner, a signature that does not verify over this exact report.
 */
export async function recordLostReport(sql: Sql, o: { tenantId: string; user: string; report: unknown; assertion: AssertionB64; credential: OwnerCredential | null; bump: (counter: number) => Promise<void>; origin: string; rpId: string; now: Date }): Promise<LostOutcome> {
  const ch = await lostChallenge(o.report, o.tenantId);
  if (!ch.ok) return ch;
  const c = o.credential;
  if (!c || c.user_id !== o.user || c.erased_at || c.role !== "owner") return { ok: false, status: 403, reason: "a lost-laptop report is signed by the signed-in owner, with their own passkey" };
  const v = await verifyAssertion(o.assertion, { x: c.x, y: c.y }, { challenge: ch.challenge, origin: o.origin, rpId: o.rpId, lastCounter: c.counter });
  if (!v.ok) return { ok: false, status: 403, reason: `the owner's passkey does not verify over this report (${v.why})` };
  await o.bump(v.counter);
  const report = LostReport.parse(o.report);
  const at = o.now.toISOString();
  const revocations: Revocation[] = [
    ...report.revoke.notary_key_ids.map((key_id) => ({ key_id, kind: "notary" as const })),
    ...report.revoke.vault_key_ids.map((key_id) => ({ key_id, kind: "vault" as const })),
  ].map((r) => ({ ...r, device: report.device, company: o.tenantId, revoked_at: at, report_sha256: ch.report_sha256 }));
  await sql.exec(DEVICE_REVOCATIONS);
  // A key revoked once stays revoked: a later report never un-revokes or re-dates it.
  await sql.batch(revocations.map((r) => ({ sql: "INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, key_id) DO NOTHING", params: [o.tenantId, r.key_id, r.kind, r.device, r.revoked_at, r.report_sha256, o.user] })));
  return { ok: true, report_sha256: ch.report_sha256, revocations };
}

/** The company's revocations (its own only), oldest first: what N1 and the attestation verifier read. */
export async function deviceRevocations(sql: Sql, tenantId: string): Promise<Revocation[]> {
  await sql.exec(DEVICE_REVOCATIONS);
  const rows = await sql.all<{ key_id: string; kind: string; device: string; revoked_at: string; report_sha256: string }>("SELECT key_id, kind, device, revoked_at, report_sha256 FROM device_revocations WHERE tenant_id = ? ORDER BY revoked_at, key_id", [tenantId]);
  return rows.map((r) => ({ key_id: r.key_id, kind: r.kind === "vault" ? "vault" : "notary", device: r.device, company: tenantId, revoked_at: r.revoked_at, report_sha256: r.report_sha256 }));
}
