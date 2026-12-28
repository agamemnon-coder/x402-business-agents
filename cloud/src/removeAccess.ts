// A pilot key taken back, with every passkey made through it (27 Dec 2026, the owner: "we need to be able to remove keys and
// passkeys in the admin page"). POST /v1/admin/tenants/{id}/remove-access, with the admin's fresh passkey step-up always.
//
//   one test company at a time   its start key, API keys, open invites, sign-ins, passkeys and approval keys end; the
//                                account closes as when its own owner closes it (./privacy.ts closeTenant), and what it
//                                holds is deleted after the same 30 days. Every owner with an e-mail address is told.
//   it only closes               nobody gets in afterwards, Purser neither: a closed company takes no new start link
//                                (./starterLink.ts), so taking a passkey away is never a way into a company. Whoever is
//                                to start again gets a new key, and with it a new, empty company.
//   refused                      a company that is no sandbox (it works with its own bank), a pilot (it ends by its own
//                                closing, ./pilotEnd.ts), one under a legal hold, one that is closed, and the demos.
import { isDemoTenant } from "./guest/guest.js";
import { closeTenant, legalHold } from "./privacy.js";
import type { Sql } from "./store.js";
import { isTryTenant } from "./try/start.js";
import type { Deployment } from "./whoGets.js";

export class RemoveAccessRefused extends Error {
  constructor(readonly status: 404 | 409, readonly code: "not_found" | "not_a_test_company" | "legal_hold", message: string) { super(message); this.name = "RemoveAccessRefused"; }
}

export interface AccessRemoved { closed_at: string; purge_after: string; keys_ended: number; passkeys_removed: number }

export async function removeAccess(sql: Sql, tenantId: string, now: Date, engine: boolean, deployment: Deployment): Promise<AccessRemoved> {
  const t = isTryTenant(tenantId) || isDemoTenant(tenantId) ? null : await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
  if (!t || t.closed_at) throw new RemoveAccessRefused(404, "not_found", "company not found");
  const mode = await sql.first<{ sandbox: number; pilot: number }>("SELECT sandbox, pilot FROM company_modes WHERE tenant_id = ?", [tenantId]);
  if (mode?.sandbox !== 1 || mode.pilot !== 0) throw new RemoveAccessRefused(409, "not_a_test_company", "only a test company made with a pilot key is removed here. Nothing changed");
  if (await legalHold(sql, tenantId)) throw new RemoveAccessRefused(409, "legal_hold", "this company's records are under a legal hold: release it first. Nothing changed");
  const iso = now.toISOString(), n = async (q: string) => (await sql.first<{ n: number }>(q, [tenantId]))?.n ?? 0;
  const keys_ended = await n("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL");
  // Closed first: from here nobody signs in or makes a passkey, whatever comes after.
  const out = await closeTenant(sql, tenantId, now, engine, deployment);
  const passkeys_removed = await n("SELECT COUNT(*) AS n FROM credentials WHERE tenant_id = ?");
  await sql.batch([
    { sql: "DELETE FROM credentials WHERE tenant_id = ?", params: [tenantId] },
    { sql: "UPDATE enrolments SET cancelled_at = ? WHERE tenant_id = ? AND used_at IS NULL AND cancelled_at IS NULL", params: [iso, tenantId] },
    { sql: "UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND ended_at IS NULL", params: [iso, tenantId] },
    { sql: "DELETE FROM identity_links WHERE tenant_id = ?", params: [tenantId] },
  ]);
  return { ...out, keys_ended, passkeys_removed };
}
