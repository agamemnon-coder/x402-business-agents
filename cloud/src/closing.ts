// The approval keys of a company that closed (review of 21 Dec 2026). They live in the company's engine, a database of
// its own, so they cannot go in the same write as the close. The order is what makes it safe:
//
//   1. the database closes the company in one write (./privacy.ts: an offboarding and an ended pilot, guarded, so that
//      under a legal hold, after an extension or once closed nothing happens; and POST /v1/close). In the same write a
//      marker is stored;
//   2. then the engine drops each person's approval key, and what they signed that has not run goes back;
//   3. the marker goes when the engine answered for everyone. An engine that failed is asked again by the scheduled job
//      (./worker.ts, every five minutes). Meanwhile the company is closed: no session, key or passkey opens it, so
//      nothing can be signed, and its engine pays nothing that was signed before (./engine/closedCompany.ts).
//
// A company under a legal hold is passed by until the hold is released: dropping keys rewrites the engine's records.
import type { EngineApi } from "./engine/api.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";

/** The marker's insert, for the closing write (./privacy.ts leave and closeTenant). */
export const closingKeysMarker = (tenantId: string, iso: string) => ({ sql: "INSERT OR IGNORE INTO closing_keys (tenant_id, since) VALUES (?, ?)", params: [tenantId, iso] });

/** The closed companies whose engine still holds approval keys (one query across companies: the scheduled job's own). */
export async function pendingClosingKeys(sql: Sql): Promise<string[]> {
  return (await sql.all<{ tenant_id: string }>(`SELECT k.tenant_id FROM closing_keys k JOIN tenants t ON t.id = k.tenant_id AND t.closed_at IS NOT NULL
    WHERE k.tenant_id NOT IN (SELECT tenant_id FROM legal_holds) ORDER BY k.since LIMIT 200`)).map((r) => r.tenant_id);
}

const held = async (sql: Sql, tenantId: string): Promise<boolean> => (await sql.first("SELECT 1 AS n FROM legal_holds WHERE tenant_id = ?", [tenantId])) !== null;

/** One company's keys, person by person; false when a hold came in between: the marker stays, and so do the keys not reached. */
async function dropOf(sql: Sql, engine: Pick<EngineApi, "forgetPasskey">, tenantId: string): Promise<boolean> {
  for (const p of await sql.all<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? ORDER BY id", [tenantId])) {
    if (await held(sql, tenantId)) return false;
    await engine.forgetPasskey(p.id);
  }
  await sql.run("DELETE FROM closing_keys WHERE tenant_id = ?", [tenantId]);
  return true;
}

/**
 * Drops the approval keys of the closed companies that still have them (`only`: of one). One that fails stays for the
 * next run. The hold is read again right before each engine is asked: the list above was read before the first of them,
 * and a hold set since stops here, the marker kept.
 */
export async function dropClosedKeys(env: { sql: Sql; engine?: ((tenantId: string) => Pick<EngineApi, "forgetPasskey">) | undefined }, now: Date, only?: string): Promise<{ tried: number; done: number }> {
  const out = { tried: 0, done: 0 };
  if (!env.engine) return out;
  for (const id of (await pendingClosingKeys(env.sql)).filter((x) => !only || x === only)) {
    try {
      if (await held(env.sql, id)) continue;
      out.tried++;
      if (await dropOf(env.sql, env.engine(id), id)) out.done++;
    } catch (e) { logEvent("error", "closing_keys_failed", { tenant: id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
  }
  return out;
}
