// Who decides in a company besides one person (24 Dec 2026): for what one person loosens (./looseningWait.ts, and the
// engine's payment rules, src/policy/loosenWait.ts). Every query names the company.
import { LOOSEN_WAIT_MS } from "../../src/lib/loosenWaitTime.js";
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

/**
 * Since when each passkey of this person has decided here: the latest of the day the person was added, the day that
 * passkey was made, and the last time they were given an owner's or CFO's role, let back in, or renamed. {} for who does
 * not decide now. A second person counts only when all of it is older than a day (decidedBefore): an owner who adds an
 * account, or their own passkey to a colleague's, is still one person that day.
 */
async function decidesSince(sql: Sql, tenantId: string, person: string): Promise<Record<string, string>> {
  const u = await sql.first<{ created_at: string }>(`SELECT u.created_at AS created_at FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.id = ? AND u.role IN ('owner', 'cfo') AND u.erased_at IS NULL AND a.deactivated_at IS NULL`, [tenantId, person]);
  if (!u) return {};
  let since = u.created_at;
  const moved = await sql.all<{ at: string; kind: string; detail_json: string }>("SELECT at, kind, detail_json FROM security_events WHERE tenant_id = ? AND at > ? AND kind IN ('person.role_changed', 'person.reactivated', 'person.contact_corrected')", [tenantId, since]);
  for (const m of moved) {
    const d = JSON.parse(m.detail_json) as { person?: unknown; from?: unknown; fields?: unknown };
    if (d.person !== person || (m.kind === "person.role_changed" && DECIDES.includes(String(d.from))) || (m.kind === "person.contact_corrected" && !String(d.fields).split(",").includes("display_name"))) continue;
    if (m.at > since) since = m.at;
  }
  const keys = await sql.all<{ credential_id: string; created_at: string }>("SELECT credential_id, created_at FROM credentials WHERE tenant_id = ? AND user_id = ?", [tenantId, person]);
  return Object.fromEntries(keys.map((k) => [k.credential_id, k.created_at > since ? k.created_at : since]));
}

/** Whether this person may stand as the second one for a change asked for at `asked`: with this passkey, or with every one they have ("all"), or with any ("any"). */
export async function decidedBefore(sql: Sql, tenantId: string, person: string, passkey: { id: string } | "all" | "any", asked: Date): Promise<boolean> {
  const since = await decidesSince(sql, tenantId, person), by = new Date(asked.getTime() - LOOSEN_WAIT_MS).toISOString();
  const keys = typeof passkey === "object" ? (Object.hasOwn(since, passkey.id) ? [since[passkey.id]!] : []) : Object.values(since);
  return keys.length > 0 && (passkey === "any" ? keys.some((s) => s <= by) : keys.every((s) => s <= by));
}
