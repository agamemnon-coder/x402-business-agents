// Purser Cloud's security log shipped to the owner's sink (../../src/ops/logShip.ts): security_log's rows after a
// cursor (its seq), from the scheduled handler. The cursor and the last outcome live in log_ship_state (one row). Every
// company's events go to the one sink the platform's owner sets: it is the platform's log, as Workers Logs is.
import { shipOnce, type ShipRow, type ShipState, type Fetch } from "../../src/ops/logShip.js";
import { securityLogTable } from "./securityLog.js";
import type { Sql } from "./store.js";

export const LOG_SHIP_SCHEMA = "CREATE TABLE IF NOT EXISTS log_ship_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL)";

export async function shipSecurityLog(sql: Sql, env: Record<string, unknown>, fetchFn: Fetch, now: Date, log?: (l: string) => void): Promise<ShipState> {
  await securityLogTable(sql);
  await sql.run(LOG_SHIP_SCHEMA);
  const prevRow = await sql.first<{ state_json: string }>("SELECT state_json FROM log_ship_state WHERE id = 1");
  const prev = prevRow ? (JSON.parse(prevRow.state_json) as ShipState) : null;
  return shipOnce({
    source: "purser-cloud", env, fetch: fetchFn, now, prev, ...(log ? { log } : {}),
    store: {
      cursor: async () => prev?.cursor ?? 0,
      rowsAfter: (id, limit) => sql.all<ShipRow>("SELECT seq AS id, at, kind, ip, route, status, tenant_id AS tenant, actor, detail_json FROM security_log WHERE seq > ? ORDER BY seq LIMIT ?", [id, limit]),
      backlog: async (id) => (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_log WHERE seq > ?", [id]))?.n ?? 0,
      saved: async (s) => { await sql.run("INSERT INTO log_ship_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json", [JSON.stringify(s)]); },
    },
  });
}
