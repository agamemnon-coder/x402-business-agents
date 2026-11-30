// Where each company's engine lives (security review item 5, 30 Nov). A company's engine is a Durable Object named by
// its id. Made with ENGINE.idFromName it has no jurisdiction, and Cloudflare may place it in any region; made through
// ENGINE.jurisdiction("eu") it is created, and stays, in the EU. An object in another jurisdiction is another object:
// its storage is not moved, so switching an existing company over would give it an empty engine.
//
// So each company's placement is recorded once, in D1 (engine_placements), when the company is made: the deployment's
// ENGINE_JURISDICTION, "eu" unless it says "global". A company with no row was made before this change and keeps the
// object it has ("global"); moving one into the EU is an export into a new EU object, a step of its own (docs/runbook.md).
// A row, once written, never changes. A company recorded in the EU is never reached outside it.
import type { Sql } from "../store.js";

export type Placement = "eu" | "global";
/** The deployment's default for a company made now. */
export const DEFAULT_PLACEMENT: Placement = "eu";

/** ENGINE_JURISDICTION as the Worker reads it: "global" (or "none") keeps new companies outside a jurisdiction; anything else is the EU. */
export const placementSetting = (v: string | undefined): Placement => (v === "global" || v === "none" ? "global" : "eu");

/** Records where a new company's engine lives; a company already recorded keeps its placement. */
export async function placeNewEngine(sql: Sql, tenantId: string, where: Placement, now: Date): Promise<void> {
  await sql.run("INSERT OR IGNORE INTO engine_placements (tenant_id, jurisdiction, at) VALUES (?, ?, ?)", [tenantId, where, now.toISOString()]);
}

/**
 * Each company's placement: a row's jurisdiction, kept for the isolate once read (it never changes); "global" for a
 * company with no row (made before), read again next time.
 */
export function placementLookup(sql: Sql): (tenantId: string) => Promise<Placement> {
  const known = new Map<string, Placement>();
  return async (tenantId) => {
    const kept = known.get(tenantId);
    if (kept) return kept;
    const r = await sql.first<{ jurisdiction: Placement }>("SELECT jurisdiction FROM engine_placements WHERE tenant_id = ?", [tenantId]);
    if (!r) return "global";
    const where: Placement = r.jurisdiction === "eu" ? "eu" : "global";
    known.set(tenantId, where);
    return where;
  };
}
