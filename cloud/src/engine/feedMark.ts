// Who writes a company's books in the read model: its own engine (./target.ts claims them) or a runner's sync key
// (../sync.ts). Each looks at the other inside the transaction it writes in, so whichever commits first keeps them.
import type { Sql } from "../store.js";
import type { Stmt } from "../tenant.js";

/** One row per company whose engine has written its read model (24 Dec 2026): from then on no sync key writes its books. */
export const FED_TABLE = "CREATE TABLE IF NOT EXISTS engine_feeds (tenant_id TEXT PRIMARY KEY, first_at TEXT NOT NULL)";

/** Whether this company's engine writes its books (never a runner's push): POST /v1/sync then refuses books rows. */
export async function engineWritesBooks(sql: Sql, tenantId: string): Promise<boolean> {
  try { return !!(await sql.first("SELECT 1 AS x FROM engine_feeds WHERE tenant_id = ?", [tenantId])); } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return false;
    throw e;
  }
}

/** For a sync key's push of books rows, in its transaction (POST /v1/sync makes the table before it): all of it fails if the engine has claimed the books by then. */
export const notTheEnginesBooks = (tenantId: string, guardId: string, iso: string): Stmt => ({
  sql: "INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'not-engine-books' WHERE NOT EXISTS (SELECT 1 FROM engine_feeds WHERE tenant_id = ?)), ?)",
  params: [tenantId, guardId, tenantId, iso],
});
