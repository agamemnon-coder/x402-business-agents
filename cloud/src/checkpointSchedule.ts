// The scheduled audit checkpoints of Purser Cloud's company engines (controls L1, 5 Dec 2026), run by the Worker's
// scheduled job. Kept apart from ./engine/checkpoints.ts so the Worker's bundle imports nothing of the engine: it only
// opens each engine through its interface (status), and the engine signs and anchors (CLOUD_CHECKPOINT_EVERY_MS).
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";

/**
 * The scheduled checkpoints (L1, 5 Dec 2026), from the Worker's scheduled job: every company with an engine that is not
 * closed is opened (its status read), which signs a checkpoint when its latest is older than the engine's
 * CLOUD_CHECKPOINT_EVERY_MS (./engine/checkpoints.ts) and anchors it, signed. A company whose engine refuses (no key: fail closed) is counted, logged, and the others go on.
 */
export async function runScheduledCheckpoints(sql: Sql, engine: (tenantId: string) => { status(): Promise<{ audit_checkpoints?: { state: string } }> }, o: { now: Date; maxCompanies?: number; budgetMs?: number }): Promise<{ opened: string[]; failed: string[]; broken: string[]; left: number }> {
  const out = { opened: [] as string[], failed: [] as string[], broken: [] as string[], left: 0 };
  let rows: { tenant_id: string }[] = [];
  try {
    rows = await sql.all<{ tenant_id: string }>("SELECT e.tenant_id FROM engine_companies e JOIN tenants t ON t.id = e.tenant_id WHERE t.closed_at IS NULL ORDER BY e.tenant_id LIMIT ?", [o.maxCompanies ?? 500]);
  } catch (e) {
    // A database made before engine_companies existed: no company has an engine there yet.
    if (!(e instanceof Error && /no such table/i.test(e.message))) throw e;
  }
  const t0 = Date.now();
  for (const { tenant_id } of rows) {
    if (Date.now() - t0 >= (o.budgetMs ?? 5 * 60_000)) { out.left++; continue; }
    try {
      const st = await engine(tenant_id).status();
      out.opened.push(tenant_id);
      if (st.audit_checkpoints && st.audit_checkpoints.state !== "ok") out.broken.push(tenant_id);
    } catch (e) {
      out.failed.push(tenant_id);
      logEvent("warn", "engine_checkpoint_schedule_failed", { tenant: tenant_id, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    }
  }
  logEvent(out.broken.length || out.failed.length ? "error" : "info", "engine_checkpoint_schedule", { opened: out.opened.length, failed: out.failed.length, broken: out.broken, left: out.left }, o.now);
  return out;
}
