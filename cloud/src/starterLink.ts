// A new start link for a company whose first one ran out (22 Dec 2026, the runbook's gap: a starter key lasts 7 days, and
// the only way on was a second company at another address). The platform operator asks for it (POST
// /v1/admin/tenants/{id}/starter-link), with the same passkey step-up as making a company.
//
//   the same key as the first one   a starter key: good only for the first owner's passkey, seven days, shown once
//   one link at a time              the older starter key is revoked and its open invite cancelled in the same write
//   whoever used the older one      an account linked with it (Google, GitHub, ...), its sessions and any sign-in still open
//                                   at a provider end in the same write: the older link may have reached the wrong person,
//                                   who would go on reading as the owner. The operator and the owner are told which kind
//   refused                         once anyone at the company has, or ever had, a passkey. Then the owner has started,
//                                   and a new way in is an owner recovery: two platform admins, never one (./recovery.ts)
//   refused                         a closed or test company, or one that has no single owner to start it
//
// "No passkey yet" is asked again when the write commits (./tenant.ts notStartedGuard), so an owner who finishes their
// passkey at that very moment keeps it, and no second way in exists beside it.
import { firstApiKey, STARTER_KEY_DAYS } from "./auth.js";
import { isDeactivated } from "./people.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

export class StarterLinkRefused extends Error {
  constructor(readonly status: 404 | 409, readonly code: "not_found" | "already_started" | "no_single_owner", message: string) { super(message); this.name = "StarterLinkRefused"; }
}

export const ALREADY_STARTED = "this company has started: someone there has, or had, a passkey. A start link only makes the first owner's passkey, so none was made. An owner who lost their passkey is an owner recovery, which takes two platform admins (docs/security/roles.md)";

/** Whether anyone at the company has, or ever had, a passkey: then it has started, and no start link is made for it. */
export async function hasStarted(sql: Sql, tenantId: string): Promise<boolean> {
  return !!(await sql.first("SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM credentials WHERE tenant_id = ?) OR EXISTS (SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'passkey.enrolled')", [tenantId, tenantId]));
}

export interface NewStarter { slug: string; owner_id: string; key: string; key_id: string; expires_at: string; /** How many older start links stopped with this one. */ ended: number;
  /** The kinds of account that were linked to the owner through an older link, and are not any more (google, github, ...). */ unlinked: string[] }

export async function newStarterLink(sql: Sql, tenantId: string, now: Date): Promise<NewStarter> {
  const tenant = await sql.first<{ slug: string; closed_at: string | null }>("SELECT slug, closed_at FROM tenants WHERE id = ?", [tenantId]);
  if (!tenant || tenant.closed_at) throw new StarterLinkRefused(404, "not_found", "company not found");
  if (await hasStarted(sql, tenantId)) throw new StarterLinkRefused(409, "already_started", ALREADY_STARTED);
  const t = new TenantDb(sql, tenantId);
  const owners = await t.select<{ id: string }>("users", { role: "owner", erased_at: null });
  const owner = owners[0];
  if (!owner || owners.length > 1 || (await isDeactivated(sql, tenantId, owner.id))) throw new StarterLinkRefused(409, "no_single_owner", "this company has no single owner to start it: no start link was made");
  const iso = now.toISOString();
  const live = await t.count("api_keys", { purpose: "first-owner", revoked_at: null, expires_at: { op: ">", v: iso } });
  const unlinked = (await t.select<{ provider: string }>("identity_links", { user_id: owner.id }, { order: ["provider"] })).map((l) => l.provider);
  const guard = t.notStartedGuard(iso);
  try {
    const key = await firstApiKey(t, {
      name: "starter (first owner's passkey only)", scopes: ["read", "admin"], createdBy: owner.id, createdByUser: owner.id, expiresInDays: STARTER_KEY_DAYS, purpose: "first-owner", now,
      before: [guard.check, t.update("api_keys", { purpose: "first-owner", revoked_at: null }, { revoked_at: iso }),
        t.update("enrolments", { user_id: owner.id, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
        t.delete("identity_links", { user_id: owner.id }),
        { sql: "DELETE FROM oidc_states WHERE tenant_id = ? AND user_id = ?", params: [tenantId, owner.id] },
        // Raised in SQL at commit, as a recovery does (./auth.ts): a session signed in just before this ends too.
        { sql: "UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", params: [tenantId, owner.id] },
        { sql: "UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL", params: [iso, tenantId, owner.id] }],
      after: [guard.done],
    });
    return { slug: tenant.slug, owner_id: owner.id, key: key.key, key_id: key.id, expires_at: key.expires_at, ended: live, unlinked };
  } catch (e) {
    if (e instanceof WriteConflict) throw new StarterLinkRefused(409, "already_started", ALREADY_STARTED);
    throw e;
  }
}
