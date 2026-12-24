// Who writes a company's books in the read model: its own engine (./target.ts claims them) or a runner's sync key
// (../sync.ts). Each looks at the other inside the transaction it writes in, so whichever commits first keeps them.
import type { LedgerHead } from "../../../src/engine/feed.js";
import { oncePerDb } from "../oncePerDb.js";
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

/** How far each company's engine had come when it last fed its read model: a ledger without that row is an older copy (24 Dec 2026). */
export const HEADS_TABLE = "CREATE TABLE IF NOT EXISTS engine_feed_heads (tenant_id TEXT PRIMARY KEY, audit_seq INTEGER NOT NULL, audit_hash TEXT, entry_id INTEGER NOT NULL, entry_hash TEXT, at TEXT NOT NULL)";
export const feedHeadsTable = oncePerDb([HEADS_TABLE]);
export async function feedHead(sql: Sql, tenantId: string): Promise<LedgerHead | null> {
  await feedHeadsTable(sql);
  return await sql.first<LedgerHead>("SELECT audit_seq, audit_hash, entry_id, entry_hash FROM engine_feed_heads WHERE tenant_id = ?", [tenantId]) ?? null;
}

/** A company whose engine's feed is refused, or whose rows were changed (./feedAlarm.ts), one row each. */
export const FEED_ALARMS_TABLE = "CREATE TABLE IF NOT EXISTS engine_feed_alarms (tenant_id TEXT PRIMARY KEY, reason TEXT, detail TEXT, since TEXT, last_at TEXT, told_at TEXT, told_reason TEXT, telling_at TEXT, checked_on TEXT)";
export const feedAlarmsTable = oncePerDb([FEED_ALARMS_TABLE]);
export type FeedAlarmReason = "refused" | "changed";
export interface FeedAlarm { reason: FeedAlarmReason; detail: string; since: string; told_at: string | null }

/** The standing alarms, by company, for the platform's own view (../platformView.ts). */
export async function feedAlarms(sql: Sql): Promise<Map<string, FeedAlarm>> {
  await feedAlarmsTable(sql);
  const rows = await sql.all<FeedAlarm & { tenant_id: string }>("SELECT tenant_id, reason, detail, since, told_at FROM engine_feed_alarms WHERE reason IS NOT NULL");
  return new Map(rows.map(({ tenant_id, ...a }) => [tenant_id, a]));
}
