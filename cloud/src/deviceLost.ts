// A lost or stolen Purser OS laptop, in Purser Cloud's key log (docs/security/purser-os-hardening.md, 10): the owner
// signs a purser/device-lost/v1 report (src/notary/revocation.ts) with their own device-bound passkey, here, and the
// Cloud records the revocations it names (N2's notary key ids and the vault's approval key ids) for this company only,
// and hands them to the company's engine, whose notary guard then does not count a revoked key's co-signature
// (src/notary/guard.ts countedQuorum), and records them again each time it opens, from these rows (./keylog/revocations.ts).
//
//   POST /v1/security/devices/lost/challenge   { report }                                           -> { challenge_id, report_sha256, nonce }
//   POST /v1/security/devices/lost             { challenge_id, report, credential_id, assertion }  -> { revocations, report_sha256 }
//   GET  /v1/security/devices/revocations                                                          -> { revocations }
//
// One time: the challenge is a row in `challenges` (id "l…", this company's), bound to the person who asked and the
// report's hash, valid for LOST_CHALLENGE_TTL_MS and consumed in the same batch as the revocations are written; a
// replay finds it used. The passkey signs lostChallengeOf(report_sha256, nonce), the report's OWN domain, never the
// approval's; the page derives it (the API does not hand out the bytes to sign). A report dated more than
// LOST_REPORT_MAX_AGE_MS ago, or in the future, is refused. A session only, an owner only, the report's company must be
// the caller's, and every query carries the tenant id (invariant 4). The report is data, parsed with zod (invariant 6).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { LostNonce, LostReport, lostChallengeOf, lostReportHash, type Revocation } from "../../src/notary/lostReport.js";
import { verifyAssertion, type AssertionB64 } from "../../worker/src/webauthn.js";
import { DEVICE_ATTEST_PREFIX, DEVICE_READ_PREFIX } from "./auth.js";
import type { Sql } from "./store.js";

export const DEVICE_REVOCATIONS = "CREATE TABLE IF NOT EXISTS device_revocations (tenant_id TEXT NOT NULL, key_id TEXT NOT NULL, kind TEXT NOT NULL, device TEXT NOT NULL, revoked_at TEXT NOT NULL, report_sha256 TEXT NOT NULL, by_user TEXT NOT NULL, PRIMARY KEY (tenant_id, key_id))";
export const LOST_CHALLENGE_TTL_MS = 5 * 60_000;
/** How old a report may be when it reaches the Cloud (and how far ahead of its clock). */
export const LOST_REPORT_MAX_AGE_MS = 24 * 3_600_000;
const FUTURE_SKEW_MS = 5 * 60_000;
const MAX_OPEN = 8;

const Assertion = z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict();
export const LostChallengeBody = z.object({ report: z.unknown() }).strict();
export const LostBody = z.object({ challenge_id: z.string().regex(/^l[A-Za-z0-9_-]{16,64}$/), report: z.unknown(), credential_id: z.string().min(16).max(512).regex(/^[A-Za-z0-9_-]+$/), assertion: Assertion }).strict();

/** The signer's sign-in passkey and person, as the company's own tables hold them (looked up by the caller's tenant). */
export interface OwnerCredential { user_id: string; x: string; y: string; counter: number; role: string; erased_at: string | null }

/** `code`, when set, is the stable code a program reads instead of the status's own (cloud/src/app.ts err). */
type Refusal = { ok: false; status: 400 | 403 | 429; reason: string; code?: "device_bound_passkey_required" };

/**
 * The refusal of a synced (backup-eligible) passkey, saying how to add a device-bound one. The report stays
 * device-bound only (a copy of the owner's passkey in a cloud account must not be able to revoke, or be used to
 * revoke, the company's notary and vault keys); an owner who has no device-bound passkey is told how to add one.
 */
function deviceBoundRequired(user: string): Refusal {
  return {
    ok: false, status: 403, code: "device_bound_passkey_required",
    reason: "This passkey is synced (backup eligible: kept in iCloud Keychain, Google Password Manager or another synced "
      + "password manager), and a lost-laptop report is signed only with a device-bound passkey. Sign with a device-bound "
      + "passkey; if you have none, add one: start your own passkey enrolment (POST /v1/users/" + user + "/enrolment, the "
      + "invite link it returns), and enrol a security key (a FIDO2 key such as a YubiKey) or a passkey kept on this device "
      + "only, not saved to a synced password manager. Then report the laptop again (docs/security/purser-os-hardening.md, 10).",
  };
}
export type LostOutcome = { ok: true; report_sha256: string; device: string; revoked_at: string; revocations: Revocation[] } | Refusal;

function checkReport(raw: unknown, tenantId: string, now: Date): { ok: true; report: LostReport; sha: string } | Refusal {
  const r = LostReport.safeParse(raw);
  if (!r.success) return { ok: false, status: 400, reason: "not a purser/device-lost/v1 report" };
  if (r.data.company !== tenantId) return { ok: false, status: 403, reason: "the report names another company" };
  const at = Date.parse(r.data.reported_at);
  if (!(at <= now.getTime() + FUTURE_SKEW_MS)) return { ok: false, status: 403, reason: "the report is dated in the future" };
  if (!(now.getTime() - at <= LOST_REPORT_MAX_AGE_MS)) return { ok: false, status: 403, reason: "the report is too old: report the laptop again" };
  return { ok: true, report: r.data, sha: lostReportHash(r.data) };
}

/** A one-time challenge for this person and this report: the page signs lostChallengeOf(report_sha256, nonce). */
export async function startLostReport(sql: Sql, o: { tenantId: string; user: string; report: unknown; now: Date }): Promise<{ ok: true; challenge_id: string; report_sha256: string; nonce: string } | Refusal> {
  const c = checkReport(o.report, o.tenantId, o.now);
  if (!c.ok) return c;
  const iso = o.now.toISOString();
  await sql.run("DELETE FROM challenges WHERE tenant_id = ? AND id LIKE 'l%' AND expires_at <= ?", [o.tenantId, iso]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM challenges WHERE tenant_id = ? AND id LIKE 'l%' AND used_at IS NULL", [o.tenantId]))?.n ?? 0;
  if (open >= MAX_OPEN) return { ok: false, status: 429, reason: "too many lost-laptop reports are open for this company; try again in a few minutes" };
  const id = `l${randomBytes(18).toString("base64url")}`, nonce = randomBytes(32).toString("base64url");
  await sql.run("INSERT INTO challenges (id, tenant_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [id, o.tenantId, JSON.stringify({ user: o.user, report_sha256: c.sha, nonce }), new Date(o.now.getTime() + LOST_CHALLENGE_TTL_MS).toISOString()]);
  return { ok: true, challenge_id: id, report_sha256: c.sha, nonce };
}

const Bound = z.object({ user: z.string(), report_sha256: z.string().regex(/^[0-9a-f]{64}$/), nonce: LostNonce }).strict();

/**
 * Verify the owner's device-bound passkey over the report's challenge and record its revocations, for this company
 * only, consuming the challenge in the same batch. Refused: an unknown, used, expired or another person's or report's
 * challenge; another company's report; a stale or future report; a signer who is not the signed-in owner, or erased;
 * a synced (backup-eligible) passkey; a signature that does not verify over this exact report and nonce.
 */
export async function recordLostReport(sql: Sql, o: { tenantId: string; user: string; challengeId: string; report: unknown; assertion: AssertionB64; credential: OwnerCredential | null; bump: (counter: number) => Promise<boolean>; origin: string; rpId: string; now: Date }): Promise<LostOutcome> {
  const c = checkReport(o.report, o.tenantId, o.now);
  if (!c.ok) return c;
  const iso = o.now.toISOString();
  const used = "the lost-laptop challenge is unknown, used or expired";
  if (!o.challengeId.startsWith("l")) return { ok: false, status: 403, reason: used };
  const row = await sql.first<{ challenge: string }>("SELECT challenge FROM challenges WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", [o.challengeId, o.tenantId, iso]);
  const bound = ((): z.infer<typeof Bound> | null => { try { return row ? Bound.parse(JSON.parse(row.challenge)) : null; } catch { return null; } })();
  if (!bound) return { ok: false, status: 403, reason: used };
  if (bound.user !== o.user || bound.report_sha256 !== c.sha) return { ok: false, status: 403, reason: "the challenge was issued for another person or another report" };
  const cr = o.credential;
  if (!cr || cr.user_id !== o.user || cr.erased_at || cr.role !== "owner") return { ok: false, status: 403, reason: "a lost-laptop report is signed by the signed-in owner, with their own passkey" };
  const v = await verifyAssertion(o.assertion, { x: cr.x, y: cr.y }, { challenge: lostChallengeOf(c.sha, bound.nonce), origin: o.origin, rpId: o.rpId, lastCounter: cr.counter, deviceBound: true });
  if (!v.ok && v.why === "backup eligible") return deviceBoundRequired(o.user);
  if (!v.ok) return { ok: false, status: 403, reason: `the owner's passkey does not verify over this report (${v.why}; a synced passkey is not taken here)` };
  if (!(await o.bump(v.counter))) return { ok: false, status: 403, reason: "the owner's passkey does not verify over this report (counter)" };
  const revocations: Revocation[] = [
    ...c.report.revoke.notary_key_ids.map((key_id) => ({ key_id, kind: "notary" as const })),
    ...c.report.revoke.vault_key_ids.map((key_id) => ({ key_id, kind: "vault" as const })),
  ].map((r) => ({ ...r, device: c.report.device, company: o.tenantId, revoked_at: iso, report_sha256: c.sha }));
  await sql.exec(DEVICE_REVOCATIONS);
  // The challenge is taken (a marker only this request writes) and the rows are written in one batch; each insert
  // runs only if this request's marker took the challenge, so a replay or a concurrent twin writes nothing.
  const marker = `${iso} ${randomBytes(16).toString("base64url")}`;
  await sql.batch([
    { sql: "UPDATE challenges SET used_at = ? WHERE id = ? AND tenant_id = ? AND used_at IS NULL AND expires_at > ?", params: [marker, o.challengeId, o.tenantId, iso] },
    // The laptop's device-attest and reading keys (./auth.ts DEVICE_ATTEST_PREFIX, DEVICE_READ_PREFIX), whatever keys the report names: revoked with it.
    { sql: "UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND purpose IN (?, ?) AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM challenges WHERE id = ? AND tenant_id = ? AND used_at = ?)", params: [iso, o.tenantId, `${DEVICE_ATTEST_PREFIX}${c.report.device}`, `${DEVICE_READ_PREFIX}${c.report.device}`, o.challengeId, o.tenantId, marker] },
    // The device itself, for every report, whatever keys it names (one naming none still revokes the laptop: N1's
    // revocation file and the device-attest key check read this row). Its key_id is the device's own, "device:<name>".
    { sql: "INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) SELECT ?, ?, 'device', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM challenges WHERE id = ? AND tenant_id = ? AND used_at = ?) ON CONFLICT (tenant_id, key_id) DO NOTHING", params: [o.tenantId, `device:${c.report.device}`, c.report.device, iso, c.sha, o.user, o.challengeId, o.tenantId, marker] },
    // A key revoked once stays revoked: a later report never un-revokes or re-dates it.
    ...revocations.map((r) => ({ sql: "INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM challenges WHERE id = ? AND tenant_id = ? AND used_at = ?) ON CONFLICT (tenant_id, key_id) DO NOTHING", params: [o.tenantId, r.key_id, r.kind, r.device, r.revoked_at, r.report_sha256, o.user, o.challengeId, o.tenantId, marker] })),
  ]);
  const took = await sql.first<{ used_at: string | null }>("SELECT used_at FROM challenges WHERE id = ? AND tenant_id = ?", [o.challengeId, o.tenantId]);
  if (took?.used_at !== marker) return { ok: false, status: 403, reason: used };
  return { ok: true, report_sha256: c.sha, device: c.report.device, revoked_at: iso, revocations };
}

/** The company's revocations (its own only), oldest first: what the engine's guard and N1 read. */
export async function deviceRevocations(sql: Sql, tenantId: string): Promise<Revocation[]> {
  await sql.exec(DEVICE_REVOCATIONS);
  const rows = await sql.all<{ key_id: string; kind: string; device: string; revoked_at: string; report_sha256: string }>("SELECT key_id, kind, device, revoked_at, report_sha256 FROM device_revocations WHERE tenant_id = ? ORDER BY revoked_at, key_id", [tenantId]);
  return rows.map((r) => ({ key_id: r.key_id, kind: r.kind === "vault" ? "vault" : r.kind === "device" ? "device" : "notary", device: r.device, company: tenantId, revoked_at: r.revoked_at, report_sha256: r.report_sha256 }));
}
