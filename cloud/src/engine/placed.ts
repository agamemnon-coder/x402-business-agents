// Where a company's engine stands, said from its own row and held to the deployment's setting (P15-012; 26 Dec 2026). The row
// (./placement.ts) is written once, when the company is made, and decides where its engine is reached: so what is said here is
// what is, never what was meant. A company with no row was made before 30 November and has its engine outside a jurisdiction.
import { named } from "../aiReader.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";
import { placementLookup, type Placement } from "./placement.js";

/** From this day every company gets a row when it is made. */
export const ROWS_SINCE = "2026-12-01T00:00:00.000Z";
const SAID: Record<Placement, { en: string; nl: string }> = {
  eu: { en: "Your company's engine, with its books and its approval passkeys, was made in the EU and stays there.", nl: "De engine van je bedrijf, met de boeken en de goedkeuringspasskeys, is in de EU gemaakt en blijft daar." },
  global: { en: "Your company's engine, with its books and its approval passkeys, is not tied to the EU: Cloudflare may keep it in another region.", nl: "De engine van je bedrijf, met de boeken en de goedkeuringspasskeys, is niet aan de EU gebonden: Cloudflare kan hem in een andere regio bewaren." },
};

/** For the company's own page (../yourData.ts): where, and one sentence. */
export async function engineStands(sql: Sql, tenantId: string, nl: boolean): Promise<{ where: Placement; says: string }> {
  const where = await placementLookup(sql)(tenantId);
  return { where, says: named(SAID[where][nl ? "nl" : "en"]) };
}

/** The companies whose engine is not in the EU, for the platform operator: open ones, no test company. `since_rule`: made after every company got a row. */
export async function outsideEu(sql: Sql): Promise<{ id: string; slug: string; name: string; since_rule: boolean }[]> {
  const rows = await sql.all<{ id: string; slug: string; name: string; created_at: string }>("SELECT t.id, t.slug, t.name, t.created_at FROM tenants t LEFT JOIN engine_placements p ON p.tenant_id = t.id WHERE t.closed_at IS NULL AND COALESCE(p.jurisdiction, 'global') <> 'eu' AND t.id NOT LIKE 't\\_try\\_%' ESCAPE '\\' AND t.id <> 't_demo_company' ORDER BY t.created_at, t.id LIMIT 500");
  return rows.map((r) => ({ id: r.id, slug: r.slug, name: r.name, since_rule: r.created_at >= ROWS_SINCE }));
}

/** The daily job: while the deployment says new companies go in the EU, one made since then that is not there raises an alarm, every day until it is looked at. */
export async function alarmPlacements(sql: Sql, setting: Placement, now: Date): Promise<number> {
  if (setting !== "eu") return 0;
  const wrong = (await outsideEu(sql)).filter((r) => r.since_rule);
  for (const r of wrong) await recordFinding(sql, { tenant: "platform", what: "engine_outside_eu", key: { company: r.id }, event: { kind: "integrity.alarm", actor: "purser", detail: { what: "engine_outside_eu", company: r.id } } }, now);
  return wrong.length;
}
