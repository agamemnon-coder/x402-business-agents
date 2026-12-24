// Whom to call at a company when its data may have leaked. The pilot's records keep it (table pilot_leak_contacts,
// migration 0085, ../pilotAgreement.ts leakContacts); the breach desk only shows it to the signed-in admin beside the
// step that needs it. It is a person's data: never in a case, a draft, an event or a log. Read here by itself, so the
// desk also works where that table is not there yet: then nobody is on file, and the desk says so.
import type { Sql } from "../store.js";

export interface LeakContact { name: string; email: string; phone: string; recorded_at: string }

/** The contact of each of these companies, by the company's id; a company that is not in the answer has none on file. */
export async function contactsOnFile(sql: Sql, tenants: readonly string[]): Promise<Record<string, LeakContact>> {
  const out: Record<string, LeakContact> = {};
  if (!tenants.length) return out;
  const wanted = new Set(tenants);
  let rows: (LeakContact & { tenant_id: string })[];
  try { rows = await sql.all<LeakContact & { tenant_id: string }>("SELECT tenant_id, name, email, phone, recorded_at FROM pilot_leak_contacts"); }
  catch (e) { if (/no such table: pilot_leak_contacts/.test(String(e))) return out; throw e; }
  for (const { tenant_id, ...r } of rows) if (wanted.has(tenant_id)) out[tenant_id] = r;
  return out;
}
