// Who decides in a company besides one person (24 Dec 2026): for what one person loosens (./looseningWait.ts, and the
// engine's payment rules, src/policy/loosenWait.ts). Every query names the company.
import { LOOSEN_WAIT_MS } from "../../src/policy/loosenWaitTime.js";
import type { Sql } from "./store.js";

export const DECIDES: readonly string[] = ["owner", "cfo"];

/**
 * The other owners and CFOs who have a passkey, and those who had one within the last day (deactivated, erased, given
 * another role, or their passkey removed since): their ids, `person` left out.
 */
export async function otherDeciders(sql: Sql, tenantId: string, person: string | null, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - LOOSEN_WAIT_MS).toISOString();
  const rows = await sql.all<{ id: string }>(`SELECT u.id AS id FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.role IN ('owner', 'cfo') AND (u.erased_at > ? OR (u.erased_at IS NULL AND (a.deactivated_at IS NULL OR a.deactivated_at > ?)
      AND EXISTS (SELECT 1 FROM credentials k WHERE k.tenant_id = u.tenant_id AND k.user_id = u.id)))`, [tenantId, since, since]);
  const out = new Set(rows.map((r) => r.id));
  const gone = await sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? AND at > ? AND kind IN ('person.role_changed', 'passkey.removed')", [tenantId, since]);
  for (const g of gone) {
    const d = JSON.parse(g.detail_json) as { person?: unknown; from?: unknown };
    if (typeof d.person !== "string" || out.has(d.person)) continue;
    const role = g.kind === "person.role_changed" ? d.from : (await sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ?", [tenantId, d.person]))?.role;
    if (DECIDES.includes(String(role))) out.add(d.person);
  }
  if (person !== null) out.delete(person);
  return [...out].sort();
}
