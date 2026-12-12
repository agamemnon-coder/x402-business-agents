// Owner recovery takes two platform admins (review finding 2, 20 Nov 2026). Before, one admin bearer issued a recovery
// key for any owner, with `checked_by` as free text: the operator alone could reach an owner's session, then a new
// approval key, then approvals. Now one named admin key asks (POST /v1/admin/tenants/{id}/recovery, saying how the owner
// was checked, from a fixed list), and a second, different named admin key approves it (POST .../recovery/{request}/
// approve); only then is the recovery key issued (cloud/src/app.ts). The legacy single token takes no part. A request
// lives a day; one is open per owner at a time. What the recovered owner can then do is limited too: a new approval
// key cools off before it approves (cloud/src/engine/routes.ts, src/engine/host.ts).
//
// The table is made on first use (IF NOT EXISTS), as export_links_used is; cloud/migrations/0010_recovery_requests.sql
// holds the same statement for D1 (test/cloud-recovery-two-admins.test.ts holds the two equal).
import { randomToken } from "./crypto.js";
import type { Sql } from "./store.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { TenantDb } from "./tenant.js";

export const RECOVERY_REQUESTS_SCHEMA = "CREATE TABLE IF NOT EXISTS recovery_requests (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, owner_id TEXT NOT NULL, check_method TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT, recovery_key TEXT)";
/** How the admin who asks checked, out of band, that the owner is who they say: one of these, never free text. */
export const RECOVERY_CHECKS = ["video_call", "in_person", "phone_callback"] as const;
export type RecoveryCheck = (typeof RECOVERY_CHECKS)[number];
/** How long a request waits for its second admin. */
export const RECOVERY_REQUEST_TTL_MS = 24 * 3_600_000;

export class RecoveryRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string) { super(message); }
}

const ready = new WeakMap<Sql, Promise<void>>();
function table(sql: Sql): Promise<void> {
  let p = ready.get(sql);
  if (!p) { p = sql.run(RECOVERY_REQUESTS_SCHEMA).then(() => undefined).catch((e: unknown) => { ready.delete(sql); throw e; }); ready.set(sql, p); }
  return p;
}
/** Makes the table where it is not there yet (an offboarding deletes a company's rows from it in one batch). */
export const ensureRecoveryTable = (sql: Sql): Promise<void> => table(sql);

/** An approved request is the record of two admins' act: kept as long as the security log keeps its events, a year. */
export const RECOVERY_APPROVED_KEEP_DAYS = 365;

/**
 * The daily job (docs/privacy/retention.md): a request that expired unapproved goes a day after its expiry; an approved
 * one after RECOVERY_APPROVED_KEEP_DAYS. Returns how many went.
 */
export async function pruneRecoveryRequests(sql: Sql, now: Date): Promise<number> {
  await table(sql);
  const day = new Date(now.getTime() - 86_400_000).toISOString();
  const year = new Date(now.getTime() - RECOVERY_APPROVED_KEEP_DAYS * 86_400_000).toISOString();
  const a = await sql.run("DELETE FROM recovery_requests WHERE approved_at IS NULL AND expires_at < ?", [day]);
  const b = await sql.run("DELETE FROM recovery_requests WHERE approved_at IS NOT NULL AND approved_at < ?", [year]);
  return a.changes + b.changes;
}

/**
 * 2 Dec (approver continuity, docs/security/approver-continuity.md): a recovery is stopped from inside the company. An
 * owner, or an approver whose own approval key is past its cooling-off, with a fresh passkey assertion (the route
 * checks both, cloud/src/continuity.ts vetoRefusal), cancels a request still waiting for its second admin, or one
 * approved whose recovery key was not redeemed yet (the key is revoked, and any invite it started with it). A
 * cancelled request is marked in place (approved_by "cancelled by <person>", expired now), so it is kept and pruned as
 * an expired one, and the second admin's approval is refused with the reason. Once redeemed, a recovery is not undone
 * here: its new approval key cools off, and the veto stops that key (cloud/src/engine/routes.ts).
 */
const CANCELLED_BY = "cancelled by ";
export type RecoveryState = "awaiting_second_admin" | "issued_not_redeemed";
export interface CompanyRecovery { id: string; owner_id: string; check: RecoveryCheck; requested_by: string; requested_at: string; expires_at: string; approved_by: string | null; status: RecoveryState }

/** The company's recoveries that can still be stopped: waiting for their second admin, or issued and not redeemed. */
export async function companyRecoveries(sql: Sql, tenantId: string, now: Date): Promise<CompanyRecovery[]> {
  await table(sql);
  const iso = now.toISOString();
  const rows = await sql.all<{ id: string; owner_id: string; check_method: RecoveryCheck; requested_by: string; requested_at: string; expires_at: string; approved_at: string | null; approved_by: string | null; recovery_key: string | null; revoked_at: string | null; key_expires: string | null }>(
    `SELECT r.id, r.owner_id, r.check_method, r.requested_by, r.requested_at, r.expires_at, r.approved_at, r.approved_by, r.recovery_key, k.revoked_at, k.expires_at AS key_expires
       FROM recovery_requests r LEFT JOIN api_keys k ON k.tenant_id = r.tenant_id AND k.id = r.recovery_key WHERE r.tenant_id = ? ORDER BY r.requested_at, r.id`, [tenantId]);
  const out: CompanyRecovery[] = [];
  for (const r of rows) {
    const open = !r.approved_at && r.expires_at > iso && !r.approved_by?.startsWith(CANCELLED_BY);
    const issued = !!r.approved_at && !!r.recovery_key && !r.revoked_at && (!r.key_expires || r.key_expires > iso);
    if (open || issued) out.push({ id: r.id, owner_id: r.owner_id, check: r.check_method, requested_by: r.requested_by, requested_at: r.requested_at, expires_at: issued ? r.key_expires ?? r.expires_at : r.expires_at, approved_by: r.approved_at ? r.approved_by : null, status: open ? "awaiting_second_admin" : "issued_not_redeemed" });
  }
  return out;
}

/** Cancels one of them (see above); `by` is the person who stops it. Refused (404, 409) when there is nothing to stop. */
export async function cancelRecovery(sql: Sql, a: { tenantId: string; id: string; by: string; now: Date }): Promise<{ owner_id: string; was: RecoveryState; recovery_key_revoked: boolean }> {
  const r = (await companyRecoveries(sql, a.tenantId, a.now)).find((x) => x.id === a.id);
  if (!r) {
    if (!(await sql.first("SELECT 1 AS x FROM recovery_requests WHERE id = ? AND tenant_id = ?", [a.id, a.tenantId]))) throw new RecoveryRefused(404, "no such recovery request for this company");
    throw new RecoveryRefused(409, "this recovery can no longer be stopped here: it expired, was cancelled, or was redeemed (a recovered approval key cools off: stop that key instead)");
  }
  const iso = a.now.toISOString();
  if (r.status === "awaiting_second_admin") {
    const done = await sql.run("UPDATE recovery_requests SET approved_by = ?, expires_at = ? WHERE id = ? AND tenant_id = ? AND approved_at IS NULL AND expires_at > ?", [`${CANCELLED_BY}${a.by}`.slice(0, 200), iso, a.id, a.tenantId, iso]);
    if (done.changes !== 1) throw new RecoveryRefused(409, "this recovery request was approved or expired meanwhile");
    return { owner_id: r.owner_id, was: r.status, recovery_key_revoked: false };
  }
  const key = (await sql.first<{ recovery_key: string }>("SELECT recovery_key FROM recovery_requests WHERE id = ? AND tenant_id = ?", [a.id, a.tenantId]))!.recovery_key;
  const done = await sql.run("UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL", [iso, a.tenantId, key]);
  if (done.changes !== 1) throw new RecoveryRefused(409, "this recovery key was redeemed or revoked meanwhile");
  // An invite the recovery key started goes with it.
  await sql.run("UPDATE enrolments SET cancelled_at = ? WHERE tenant_id = ? AND created_by = ? AND used_at IS NULL AND cancelled_at IS NULL", [iso, a.tenantId, key]);
  return { owner_id: r.owner_id, was: r.status, recovery_key_revoked: true };
}

/** Cancels every recovery of this owner that can still be stopped (the veto of a person's key stops their recovery too). */
export async function cancelRecoveriesOf(sql: Sql, a: { tenantId: string; ownerId: string; by: string; now: Date }): Promise<string[]> {
  const out: string[] = [];
  for (const r of (await companyRecoveries(sql, a.tenantId, a.now)).filter((x) => x.owner_id === a.ownerId)) {
    try { await cancelRecovery(sql, { tenantId: a.tenantId, id: r.id, by: a.by, now: a.now }); out.push(r.id); } catch (e) { if (!(e instanceof RecoveryRefused)) throw e; }
  }
  return out;
}

/** Each admin of a recovery is a named admin key: the legacy single token (shared, every scope) is refused. */
export function namedAdmin(id: string | null | undefined): string {
  if (!id || id === "legacy") throw new RecoveryRefused(403, "an owner recovery takes two named platform admin keys (ADMIN_KEYS); the legacy admin token takes no part");
  return id;
}

/** The first admin asks: a request for one owner, open a day. A second open request for the same owner is refused. */
export async function requestRecovery(sql: Sql, a: { tenantId: string; ownerId: string; check: RecoveryCheck; by: string; now: Date }): Promise<{ id: string; expires_at: string }> {
  await table(sql);
  const iso = a.now.toISOString();
  const open = await sql.first("SELECT id FROM recovery_requests WHERE tenant_id = ? AND owner_id = ? AND approved_at IS NULL AND expires_at > ?", [a.tenantId, a.ownerId, iso]);
  if (open) throw new RecoveryRefused(409, "a recovery request for this owner is already waiting for its second admin");
  const id = `rr_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  const expires_at = new Date(a.now.getTime() + RECOVERY_REQUEST_TTL_MS).toISOString();
  await sql.run("INSERT INTO recovery_requests (id, tenant_id, owner_id, check_method, requested_by, requested_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, a.tenantId, a.ownerId, a.check, a.by, iso, expires_at]);
  return { id, expires_at };
}

/**
 * The second admin approves: the request is taken once, atomically, and only by an admin key other than the one that
 * asked, while it is open. Answers the request; release() gives it back when the key cannot be issued after all.
 */
export async function approveRecovery(sql: Sql, a: { tenantId: string; id: string; by: string; now: Date }): Promise<{ owner_id: string; check: RecoveryCheck; requested_by: string; release(): Promise<void>; issued(keyId: string): Promise<void> }> {
  await table(sql);
  const iso = a.now.toISOString();
  const row = await sql.first<{ owner_id: string; check_method: RecoveryCheck; requested_by: string; expires_at: string; approved_at: string | null; approved_by: string | null }>(
    "SELECT owner_id, check_method, requested_by, expires_at, approved_at, approved_by FROM recovery_requests WHERE id = ? AND tenant_id = ?", [a.id, a.tenantId]);
  const r = row ? { ...row, cancelled_by: !row.approved_at && row.approved_by?.startsWith(CANCELLED_BY) ? row.approved_by.slice(CANCELLED_BY.length) : null } : null;
  if (!r) throw new RecoveryRefused(404, "no such recovery request for this company");
  if (r.requested_by === a.by) throw new RecoveryRefused(403, "the admin who asked for this recovery cannot approve it: a second, different admin key must");
  if (!r.approved_at && r.cancelled_by) throw new RecoveryRefused(409, `this recovery request was cancelled from inside the company (${r.cancelled_by}); it cannot be approved`);
  if (r.approved_at) throw new RecoveryRefused(409, "this recovery request was already approved");
  if (r.expires_at <= iso) throw new RecoveryRefused(409, "this recovery request expired unapproved; ask again");
  const taken = await sql.run("UPDATE recovery_requests SET approved_by = ?, approved_at = ? WHERE id = ? AND tenant_id = ? AND approved_at IS NULL AND expires_at > ? AND requested_by <> ?", [a.by, iso, a.id, a.tenantId, iso, a.by]);
  if (taken.changes !== 1) throw new RecoveryRefused(409, "this recovery request was approved or expired meanwhile");
  return {
    owner_id: r.owner_id, check: r.check_method, requested_by: r.requested_by,
    release: async () => { await sql.run("UPDATE recovery_requests SET approved_by = NULL, approved_at = NULL WHERE id = ? AND tenant_id = ? AND recovery_key IS NULL", [a.id, a.tenantId]); },
    issued: async (keyId) => { await sql.run("UPDATE recovery_requests SET recovery_key = ? WHERE id = ? AND tenant_id = ?", [keyId, a.id, a.tenantId]); },
  };
}

/** An engine able to revoke a recovered owner's earlier approval keys (cloud/src/engine/api.ts forgetPasskey). */
type RevokingEngine = (tenantId: string) => { forgetPasskey(person: string, o?: { why?: "erasure" | "recovery" | "deactivation"; enrolledBefore?: string }): Promise<{ revoked: number; voided?: string[] }> };

/**
 * P08-030: a completed owner recovery revokes the owner's approval keys from before it (cloud/src/app.ts, /v1/auth/enrol).
 * When the engine could not be reached then, approval_key.revoke_pending was recorded with the recovery's time; this
 * retries each one not yet done (no approval_key.removed for that recovery), revoking only keys enrolled at or before the
 * recovery, so a key the recovered owner enrolled since stays, and tells every owner once it lands. Run by the cloud's
 * cron (cloud/src/worker.ts, every five minutes). Answers how many it tried and how many landed.
 */
export async function retryRecoveryRevocations(env: OwnerNoticeEnv & { engine?: RevokingEngine | undefined }, now: Date): Promise<{ tried: number; revoked: number }> {
  if (!env.engine) return { tried: 0, revoked: 0 };
  let tried = 0, revoked = 0;
  const tenants = await env.sql.all<{ tenant_id: string }>("SELECT DISTINCT tenant_id FROM security_events WHERE kind = 'approval_key.revoke_pending'");
  for (const { tenant_id } of tenants) {
    const db = new TenantDb(env.sql, tenant_id);
    const pending = await db.select<{ detail_json: string }>("security_events", { kind: "approval_key.revoke_pending" }, { order: ["at"] });
    const done = (await db.select<{ detail_json: string }>("security_events", { kind: "approval_key.removed" })).map((r) => JSON.parse(r.detail_json) as { person?: string; recovered_at?: string });
    for (const p of pending) {
      const d = JSON.parse(p.detail_json) as { person?: string; recovered_at?: string };
      if (!d.person || !d.recovered_at || done.some((x) => x.person === d.person && x.recovered_at === d.recovered_at)) continue;
      tried++;
      let gone: { revoked: number; voided?: string[] };
      try { gone = await env.engine(tenant_id).forgetPasskey(d.person, { why: "recovery", enrolledBefore: d.recovered_at }); } catch { continue; }
      revoked++;
      await tellEveryOwner(env, tenant_id, { kind: "approval_key.removed", actor: d.person, hook: "security.approval_key_removed", detail: { person: d.person, reason: "owner recovery", revoked: String(gone.revoked), recovered_at: d.recovered_at } }, now);
      if (gone.voided?.length) await tellEveryOwner(env, tenant_id, { kind: "approval.voided", actor: d.person, hook: "security.approval_voided", detail: { person: d.person, reason: "owner recovery", proposals: gone.voided.join(" ") } }, now);
    }
  }
  return { tried, revoked };
}
