// A person's lifecycle in a company (12 Dec 2026; docs/pilot/admin-guide.md "People", docs/cloud.md): a signed-in
// owner deactivates a person, reactivates them, changes their role, and exports an access review. Each change needs the
// owner's fresh passkey assertion (cloud/src/stepUp.ts ASSERTION_ROUTES, CONTROL_ROUTES) and is written in one batch
// with its security event (security_events, the company's own audit of access; the request's own row goes to the
// security log, ./securityAudit.ts). Guarded at commit: the company always keeps an owner who can sign in (not erased,
// not deactivated, with a passkey), so no owner ever takes away the last owner, themselves included.
//
// Deactivated: every session of the person ends at once (session_gen, and their listed sessions), every API key behind
// them is revoked (the keys they made and the keys those made), their open invites are cancelled, and they cannot sign
// in (./auth.ts passkeyLogin, oidcSession and fromSession read people_access) or enrol a passkey. Their passkeys stay,
// so a reactivation lets them sign in again; their keys do not come back, nor does their own address among the alert
// targets (24 Dec 2026). A role change ends their sessions too (a
// session names its role), and revokes the keys behind them: a key made by an owner keeps an owner's scope.
// Every query names the company's id (TenantDb, or a bound tenant_id).

import type { Sql } from "./store.js";
import { randomToken } from "./crypto.js";
import { ensureSessionsTable } from "./sessions.js";
import { TenantDb, WriteConflict, type Stmt } from "./tenant.js";

/** The roles a person may hold (./auth.ts ROLES; repeated as a type to keep this module free of ./auth.ts). */
type Role = "owner" | "cfo" | "accountant" | "viewer" | "clerk";

export class PersonRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string, readonly code?: string) { super(message); }
}

/** Whether a person is deactivated (a row with deactivated_at). */
export async function isDeactivated(sql: Sql, tenantId: string, userId: string): Promise<boolean> {
  const r = await sql.first<{ deactivated_at: string | null }>("SELECT deactivated_at FROM people_access WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]);
  return !!r?.deactivated_at;
}

/** A sign-in that worked: the person's last sign-in, for the access review. */
export async function noteSignIn(sql: Sql, tenantId: string, userId: string, now: Date): Promise<void> {
  const iso = now.toISOString();
  await sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET last_sign_in_at = excluded.last_sign_in_at, updated_at = excluded.updated_at",
    [tenantId, userId, iso, iso]);
}

interface Person { id: string; role: Role; erased_at: string | null; display_name: string }

const eventId = () => `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;

/** The upsert of a person's access row, setting the given columns (people_access has no row before a sign-in). */
function accessRow(tenantId: string, userId: string, set: { deactivated_at: string | null; deactivated_by: string | null }, iso: string): Stmt {
  return {
    sql: "INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = excluded.deactivated_at, deactivated_by = excluded.deactivated_by, updated_at = excluded.updated_at",
    params: [tenantId, userId, set.deactivated_at, set.deactivated_by, iso],
  };
}

/** The agents' asks this person signed first and nobody signed second wait for their first signature again (./agentPassRoutes.ts). */
export const unsignAsks = (db: TenantDb, userId: string): Stmt =>
  db.update("agent_spend_asks", { first_by: userId, status: "first_approved" }, { status: "waiting", first_by: null, first_at: null });

/** Everything a person's access holds besides their passkeys: their sessions, the keys behind them and open invites. */
function endAccess(db: TenantDb, userId: string, iso: string): Stmt[] {
  return [
    // Incremented in SQL at commit (as a passkey's removal does): a session signed in between a read and this write ends too.
    { sql: "UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", params: [db.tenantId, userId] },
    { sql: "UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL", params: [iso, db.tenantId, userId] },
    db.update("api_keys", { created_by_user: userId, revoked_at: null }, { revoked_at: iso }),
    db.update("api_keys", { created_by: userId, revoked_at: null }, { revoked_at: iso }),
    db.update("enrolments", { user_id: userId, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
    db.update("enrolments", { created_by_user: userId, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
    // The auditor's links they made (24 Dec 2026): each still opened the approvals record after its maker had left.
    db.update("headless_auditor_links", { created_by: userId, revoked_at: null }, { revoked_at: iso }),
    unsignAsks(db, userId),
  ];
}

async function personOf(db: TenantDb, userId: string): Promise<Person> {
  const p = await db.one<Person>("users", { id: userId });
  if (!p || p.erased_at) throw new PersonRefused(404, `no person ${userId} in this company`);
  return p;
}

async function keysBehind(db: TenantDb, userId: string): Promise<number> {
  return (await db.count("api_keys", { created_by_user: userId, revoked_at: null })) + (await db.count("api_keys", { created_by: userId, created_by_user: { op: "<>", v: userId }, revoked_at: null }));
}

const LAST_OWNER = "the company must keep an owner who can sign in: add or reactivate another owner (with a passkey) first";
/** The company's last CFO (as ./auth.ts companyHasCfo counts one) keeps the role (money-path review, 12 Dec 2026). */
const LAST_CFO = "this is the company's last CFO: a role change would let an owner approve at once; erase them, or add another CFO who signs in first";
export const lastCfo = (): PersonRefused => new PersonRefused(409, LAST_CFO, "last_cfo");

/** Whether a person counts as a CFO for ./auth.ts companyHasCfo (role cfo, not erased, a passkey: deactivated or not). */
async function countsAsCfo(sql: Sql, tenantId: string, userId: string): Promise<boolean> {
  return !!(await sql.first("SELECT 1 AS x FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'cfo' AND u.erased_at IS NULL LIMIT 1", [tenantId, userId]));
}
/** CFOs as ./auth.ts companyHasCfo counts them, `userId` left out. */
export async function cfosBesides(sql: Sql, tenantId: string, userId: string): Promise<number> {
  const r = await sql.first<{ n: number }>("SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL AND u.id <> ?", [tenantId, userId]);
  return Number(r?.n ?? 0);
}

/** Owners who can sign in (not erased, not deactivated, with a passkey), `userId` left out. */
async function activeOwnersBesides(sql: Sql, tenantId: string, userId: string): Promise<number> {
  const r = await sql.first<{ n: number }>(`SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id
    WHERE u.tenant_id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND u.id <> ?
    AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = u.tenant_id AND pa.user_id = u.id AND pa.deactivated_at IS NOT NULL)`, [tenantId, userId]);
  return Number(r?.n ?? 0);
}

/**
 * The checks a deactivation or a role change must pass, read before anything changes (the route revokes the person's
 * approval keys in the engine before it commits, so a change that would be refused never revokes them): the person
 * exists, is not already deactivated (a deactivation), the role is another (a role change), an owner who can sign in
 * remains, and the company's last CFO keeps the role (409 last_cfo). The same guards run again at commit
 * (activeOwnerRemainsGuard, cfoRemainsGuard).
 */
export async function precheckPersonChange(sql: Sql, a: { tenantId: string; userId: string; change: "deactivate" | { role: Role } }): Promise<void> {
  const p = await personOf(new TenantDb(sql, a.tenantId), a.userId);
  if (a.change === "deactivate" && (await isDeactivated(sql, a.tenantId, a.userId))) throw new PersonRefused(409, `${a.userId} is already deactivated`);
  if (a.change !== "deactivate" && p.role === a.change.role) throw new PersonRefused(409, `${a.userId} already has the role ${a.change.role}`);
  const takesOwner = a.change === "deactivate" || (p.role === "owner" && a.change.role !== "owner");
  if (takesOwner && (await activeOwnersBesides(sql, a.tenantId, a.userId)) === 0) throw new PersonRefused(409, LAST_OWNER);
  // The company's last CFO leaves the role only by erasure (every owner told) or once another CFO signs in: otherwise
  // companyHasCfo turns false and an owner approves at once on a key enrolled before the company had a CFO.
  if (a.change !== "deactivate" && p.role === "cfo" && (await countsAsCfo(sql, a.tenantId, a.userId)) && (await cfosBesides(sql, a.tenantId, a.userId)) === 0) throw lastCfo();
}

/**
 * Deactivates a person: their sessions and keys stop at once, and they cannot sign in until an owner reactivates them.
 * `alerts`: their own addresses among the company's alert targets (./alerts.ts targetsOfPerson), gone in the same write.
 */
export async function deactivatePerson(sql: Sql, a: { tenantId: string; userId: string; by: string; caller: { kind: "key" | "session"; principal: string }; now: Date; alerts?: readonly { id: string; channel: string; to: string }[] }): Promise<{ deactivated: string; keys_revoked: number; sessions_ended: true; alert_targets_removed: number }> {
  const db = new TenantDb(sql, a.tenantId);
  const p = await personOf(db, a.userId);
  if (await isDeactivated(sql, a.tenantId, a.userId)) throw new PersonRefused(409, `${a.userId} is already deactivated`);
  const iso = a.now.toISOString();
  const keys = await keysBehind(db, a.userId);
  await ensureSessionsTable(sql);
  try {
    await db.apply([db.callerGuard(a.caller, iso), accessRow(a.tenantId, a.userId, { deactivated_at: iso, deactivated_by: a.by }, iso), ...endAccess(db, a.userId, iso),
      ...(a.alerts ?? []).flatMap((t) => [db.delete("alert_targets", { id: t.id }), { sql: "DELETE FROM target_activations WHERE tenant_id = ? AND id = ?", params: [a.tenantId, `alert.${t.id}`] },
        db.insert("security_events", { id: eventId(), at: iso, kind: "alert.target_removed", actor: a.by, detail_json: JSON.stringify({ target: t.id, channel: t.channel, to: t.to, person: a.userId }) })]),
      db.insert("security_events", { id: eventId(), at: iso, kind: "person.deactivated", actor: a.by, detail_json: JSON.stringify({ person: a.userId, role: p.role, keys_revoked: keys, self: a.userId === a.by }) }),
      db.activeOwnerRemainsGuard(iso)]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new PersonRefused(409, LAST_OWNER);
    throw e;
  }
  return { deactivated: a.userId, keys_revoked: keys, sessions_ended: true, alert_targets_removed: a.alerts?.length ?? 0 };
}

/** Reactivates a person: they may sign in again with their passkeys; the keys revoked at their deactivation stay revoked. */
export async function reactivatePerson(sql: Sql, a: { tenantId: string; userId: string; by: string; caller: { kind: "key" | "session"; principal: string }; now: Date }): Promise<{ reactivated: string }> {
  const db = new TenantDb(sql, a.tenantId);
  await personOf(db, a.userId);
  if (!(await isDeactivated(sql, a.tenantId, a.userId))) throw new PersonRefused(409, `${a.userId} is not deactivated`);
  const iso = a.now.toISOString();
  await db.apply([db.callerGuard(a.caller, iso), accessRow(a.tenantId, a.userId, { deactivated_at: null, deactivated_by: null }, iso),
    // An auditor's link of theirs that outlasted the deactivation (one from before 24 Dec 2026) does not open again.
    db.update("headless_auditor_links", { created_by: a.userId, revoked_at: null }, { revoked_at: iso }),
    db.insert("security_events", { id: eventId(), at: iso, kind: "person.reactivated", actor: a.by, detail_json: JSON.stringify({ person: a.userId }) })]);
  return { reactivated: a.userId };
}

/**
 * Changes a person's role: their sessions end (a session names its role) and the keys behind them are revoked. Taking
 * the owner role away keeps an owner who can sign in (the guard), the caller's own role included.
 */
export async function changeRole(sql: Sql, a: { tenantId: string; userId: string; role: Role; by: string; caller: { kind: "key" | "session"; principal: string }; now: Date }): Promise<{ person: string; from: Role; to: Role; keys_revoked: number; sessions_ended: true }> {
  const db = new TenantDb(sql, a.tenantId);
  const p = await personOf(db, a.userId);
  if (p.role === a.role) throw new PersonRefused(409, `${a.userId} already has the role ${a.role}`);
  const iso = a.now.toISOString();
  const keys = await keysBehind(db, a.userId);
  // A CFO who counts for companyHasCfo leaves the role only while another does (checked again at commit).
  const cfoLeaves = p.role === "cfo" && a.role !== "cfo" && (await countsAsCfo(sql, a.tenantId, a.userId));
  if (cfoLeaves && (await cfosBesides(sql, a.tenantId, a.userId)) === 0) throw lastCfo();
  await ensureSessionsTable(sql);
  try {
    // The role is written only if it is still the one read (two changes at once: the second finds nothing to change).
    await db.apply([db.callerGuard(a.caller, iso), db.update("users", { id: a.userId, role: p.role, erased_at: null }, { role: a.role }), ...endAccess(db, a.userId, iso),
      db.insert("security_events", { id: eventId(), at: iso, kind: "person.role_changed", actor: a.by, detail_json: JSON.stringify({ person: a.userId, from: p.role, to: a.role, keys_revoked: keys }) }),
      ...(p.role === "owner" ? [db.activeOwnerRemainsGuard(iso)] : []), ...(cfoLeaves ? [db.cfoRemainsGuard(iso)] : [])]);
  } catch (e) {
    if (e instanceof WriteConflict) throw cfoLeaves ? lastCfo() : new PersonRefused(409, LAST_OWNER);
    throw e;
  }
  const now = await db.one<{ role: Role }>("users", { id: a.userId });
  if (now?.role !== a.role) throw new PersonRefused(409, "the person's role changed meanwhile; nothing of this request was written: look again");
  return { person: a.userId, from: p.role, to: a.role, keys_revoked: keys, sessions_ended: true };
}

/** One person in the access review. */
export interface AccessRow { id: string; person: string; role: Role; created: string; last_sign_in: string | null; passkeys: number; linked_accounts: string[]; status: "active" | "deactivated" | "invited" | "erased" }

/** The company's people as an access review: each person's role, when they were added, last sign-in, passkeys and status. */
export async function accessReview(sql: Sql, tenantId: string): Promise<AccessRow[]> {
  const rows = await sql.all<{ id: string; display_name: string; role: Role; created_at: string; erased_at: string | null; deactivated_at: string | null; last_sign_in_at: string | null; passkeys: number; linked: string | null }>(
    `SELECT u.id, u.display_name, u.role, u.created_at, u.erased_at, pa.deactivated_at, pa.last_sign_in_at,
       (SELECT COUNT(*) FROM credentials c WHERE c.tenant_id = u.tenant_id AND c.user_id = u.id) AS passkeys,
       (SELECT GROUP_CONCAT(l.provider, ' ') FROM identity_links l WHERE l.tenant_id = u.tenant_id AND l.user_id = u.id) AS linked
     FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? ORDER BY u.created_at, u.id LIMIT 1000`, [tenantId]);
  return rows.map((r) => ({
    id: r.id, person: r.erased_at ? "[erased]" : r.display_name, role: r.role, created: r.created_at, last_sign_in: r.last_sign_in_at, passkeys: Number(r.passkeys), linked_accounts: (r.linked ?? "").split(" ").filter(Boolean).sort(),
    // Someone who accepted with an account reads the books already, with a passkey or not.
    status: r.erased_at ? "erased" : r.deactivated_at ? "deactivated" : Number(r.passkeys) === 0 && !r.linked ? "invited" : "active",
  }));
}

/** A CSV cell: quoted, and a leading = + - @ (a spreadsheet formula) made text, so a name never runs as one. */
const cell = (v: string | number | null): string => {
  const s = v === null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** The access review as CSV (person, role, created, last sign-in, passkeys, status, linked accounts), one person a line. */
export function accessReviewCsv(rows: AccessRow[]): string {
  const head = ["person", "role", "created", "last_sign_in", "passkeys", "status", "linked_accounts"].join(",");
  return [head, ...rows.map((r) => [r.person, r.role, r.created, r.last_sign_in, r.passkeys, r.status, r.linked_accounts.join(" ")].map(cell).join(","))].join("\r\n") + "\r\n";
}

/** The people a GET /v1/users page lists, with their last sign-in, passkeys, linked accounts and whether they are deactivated. */
export async function withAccess(sql: Sql, tenantId: string, items: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  const ids = items.map((i) => String(i.id));
  if (!ids.length) return items;
  const marks = ids.map(() => "?").join(", ");
  const acc = await sql.all<{ user_id: string; deactivated_at: string | null; last_sign_in_at: string | null }>(`SELECT user_id, deactivated_at, last_sign_in_at FROM people_access WHERE tenant_id = ? AND user_id IN (${marks})`, [tenantId, ...ids]);
  const pks = await sql.all<{ user_id: string; n: number }>(`SELECT user_id, COUNT(*) AS n FROM credentials WHERE tenant_id = ? AND user_id IN (${marks}) GROUP BY user_id`, [tenantId, ...ids]);
  const links = await sql.all<{ user_id: string; provider: string }>(`SELECT user_id, provider FROM identity_links WHERE tenant_id = ? AND user_id IN (${marks}) ORDER BY provider`, [tenantId, ...ids]);
  const a = new Map(acc.map((r) => [r.user_id, r])), k = new Map(pks.map((r) => [r.user_id, Number(r.n)]));
  return items.map((i) => ({ ...i, deactivated_at: a.get(String(i.id))?.deactivated_at ?? null, last_sign_in_at: a.get(String(i.id))?.last_sign_in_at ?? null, passkeys: k.get(String(i.id)) ?? 0, linked_accounts: links.filter((l) => l.user_id === String(i.id)).map((l) => l.provider) }));
}
