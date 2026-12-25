// The company's last CFO erased (24 Dec 2026): from then on its owners approve (./auth.ts scopesOf), and an owner's
// approval key made before the CFO came never cools off, so one owner could erase the CFO and approve any amount alone at
// once. Now the erasure itself writes when it left the company without a CFO, in its own transaction, and an owner's
// approval counts only 72 hours after that, or once a second owner confirmed it with their own passkey. A CFO made in
// those hours waits as long (money-path review): that owner could hold the new CFO's device, and a company's first
// approval key does not cool off. A company that never had a CFO, or has another one, approves as before.
//
// The second owner is somebody else than whoever erased the CFO, and was already one of the company's owners with that
// sign-in passkey 72 hours before the erasure: an owner made for the purpose confirms nothing. When it is not known who
// was behind the erasure (a key with no person on record), nobody can confirm and the 72 hours run. Two accounts under one
// name are one person, here as for everything else a second person starts sooner (./deciders.ts noSecond).
import type { AlertProviders } from "./alerts.js";
import { maskTarget } from "./alerts.js";
import type { Caller } from "./auth.js";
import { noSecond } from "./deciders.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

export const CFO_GONE_WAIT_MS = 72 * 60 * 60_000;
export const CFO_GONE = "cfo.none_left";
export const CFO_GONE_CONFIRMED = "cfo.none_left_confirmed";

/** Refused: why, and the status it answers. */
export class CfoGoneRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, message: string) { super(message); this.name = "CfoGoneRefused"; }
}

/**
 * The erasure's own statement, put before the person's passkeys are deleted in the same batch: writes the event only
 * when this person counts as a CFO (as ./auth.ts companyHasCfo counts one) and nobody else does.
 */
export function cfoGoneStmt(tenantId: string, a: { person: string; by: string; byUser: string | null; at: string }): { sql: string; params: (string | null)[] } {
  const counts = "SELECT 1 FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = ? AND u.role = 'cfo'";
  return {
    sql: `INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT ?, ?, ?, ?, ?, ?
      WHERE EXISTS (${counts} AND u.id = ?) AND NOT EXISTS (${counts} AND u.erased_at IS NULL AND u.id <> ?)`,
    params: [tenantId, `se_cfo_gone_${crypto.randomUUID().replace(/-/g, "")}`, a.at, CFO_GONE, a.by, JSON.stringify({ person: a.person, by_user: a.byUser }), tenantId, a.person, tenantId, a.person],
  };
}

interface Gone { id: string; at: string; until: string; byUser: string | null }

/** The wait that runs now for the owners' approval and a new CFO's, or null: the last CFO erased less than 72 hours ago, not confirmed since. */
export async function ownersWait(sql: Sql, tenantId: string, now: Date): Promise<Gone | null> {
  const r = await sql.first<{ id: string; at: string; detail_json: string }>("SELECT id, at, detail_json FROM security_events WHERE tenant_id = ? AND kind = ? ORDER BY at DESC, id DESC LIMIT 1", [tenantId, CFO_GONE]);
  if (!r) return null;
  const until = Date.parse(r.at) + CFO_GONE_WAIT_MS;
  // A time that does not parse never ends the wait by itself.
  if (Number.isFinite(until) && now.getTime() >= until) return null;
  if (await sql.first("SELECT 1 AS x FROM security_events WHERE tenant_id = ? AND id = ? AND kind = ?", [tenantId, `${r.id}_ok`, CFO_GONE_CONFIRMED])) return null;
  let byUser: string | null = null;
  try { const d = JSON.parse(r.detail_json) as { by_user?: unknown }; byUser = typeof d.by_user === "string" ? d.by_user : null; } catch { /* unknown: nobody confirms */ }
  return { id: r.id, at: r.at, until: Number.isFinite(until) ? new Date(until).toISOString() : r.at, byUser };
}

/** A second owner confirms that the company has no CFO now: the owners approve from here. `passkey`: the one of the fresh assertion, checked by the route. */
export async function confirmCfoGone(sql: Sql, c: Caller, passkey: string, now: Date): Promise<{ confirmed: true; owners_approve: "now" }> {
  if (c.kind !== "session" || c.role !== "owner" || c.via || !c.user) throw new CfoGoneRefused(403, "only a signed-in owner confirms this, with their own passkey");
  const w = await ownersWait(sql, c.tenantId, now);
  if (!w) throw new CfoGoneRefused(404, "nothing waits: the owners' approval is not held for an erased CFO");
  if (!w.byUser) throw new CfoGoneRefused(409, `who erased the CFO is not on record, so nobody can confirm it: an owner's approval counts from ${w.until}`);
  if (w.byUser === c.user) throw new CfoGoneRefused(409, `you erased the CFO: another owner confirms it, or an owner's approval counts from ${w.until}`);
  const before = new Date(Date.parse(w.at) - CFO_GONE_WAIT_MS).toISOString();
  const db = new TenantDb(sql, c.tenantId);
  const newer = await sql.first(`SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM credentials WHERE tenant_id = ? AND user_id = ? AND created_at > ?)
    OR EXISTS (SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'person.role_changed' AND at > ? AND json_extract(detail_json, '$.person') = ?)`, [c.tenantId, c.user, before, c.tenantId, before, c.user]);
  const no = newer ? "too_new" : await noSecond(sql, c.tenantId, { person: c.user, passkey: { id: passkey }, asker: w.byUser, then: [], asked: new Date(w.at) });
  if (no) throw new CfoGoneRefused(409, `${{
    own_change: "the account that erased the CFO has the same name as yours, so you count as one person: another owner confirms it",
    too_new: "only someone who was an owner with this passkey 72 hours before the CFO was erased, under the same name, confirms it",
    asker_renamed: "whoever erased the CFO got another name just before or since, so nobody can confirm it",
    asker_new: "whoever erased the CFO, or a passkey of theirs, was new here, so nobody can confirm it",
  }[no]}; an owner's approval counts from ${w.until}`);
  const iso = now.toISOString();
  try {
    await db.apply([db.callerGuard(c, iso), db.insert("security_events", { id: `${w.id}_ok`, at: iso, kind: CFO_GONE_CONFIRMED, actor: c.principal, detail_json: JSON.stringify({ event: w.id, erased_by: w.byUser }) })]);
  } catch (e) {
    if (e instanceof WriteConflict) throw new CfoGoneRefused(409, "it was confirmed already, or your sign-in ended: read /v1/me again");
    throw e;
  }
  return { confirmed: true, owners_approve: "now" };
}

/**
 * The erased CFO is told at their own address, which the erasure blanks: the caller read it before and sends this after,
 * so nobody is told of an erasure that was refused. No link and no code; a failure is logged and never fails the erasure.
 */
export async function tellErasedCfo(email: string | null, alerts: AlertProviders | undefined, a: { tenantId: string; person: string; now: Date }): Promise<"sent" | "failed" | "no_address" | "no_provider"> {
  if (!email) return "no_address";
  if (!alerts?.email) return "no_provider";
  const text = `An owner removed you as CFO from your company on Purser Cloud, at ${a.now.toISOString().slice(0, 16).replace("T", " ")} UTC. Your passkeys, approval keys and personal data there are gone, and what you signed that had not run goes back for a new signature.\n\nIf you did not expect this, call another owner of the company at once: without a CFO an owner can approve payments 72 hours after this moment.\nThis notice approves nothing and carries no link. It is the last e-mail to this address about it.`;
  let ok: boolean;
  try { ok = (await alerts.email.send({ to: email, subject: "[Purser] You were removed as CFO", text, idempotencyKey: `cfo_erased:${a.tenantId}:${a.person}` })).ok; } catch { ok = false; }
  logEvent(ok ? "info" : "warn", "security_notice_email", { kind: CFO_GONE, person: a.person, to: maskTarget("email", email), status: ok ? "sent" : "failed" }, a.now);
  return ok ? "sent" : "failed";
}
