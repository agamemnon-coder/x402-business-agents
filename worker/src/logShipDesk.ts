// The kit11 relay's security log shipped to the owner's sink (src/ops/logShip.ts): sec_log's rows after a cursor, on
// the five-minute cron, in the "relay" instance where they are kept. The cursor and the last outcome live in
// sec_ship_state (one row); /status/uptime.json shows the outcome (never the sink's URL or token).
import { shipOnce, type ShipRow, type ShipState, type ShipStore, type Fetch } from "../../src/ops/logShip.js";
import type { Sql } from "./core.js";

export class LogShipDesk {
  constructor(private readonly sql: Sql, private readonly opts: { env: Record<string, unknown>; fetch: Fetch; now?: () => Date; log?: (l: string) => void }) {
    sql.exec("CREATE TABLE IF NOT EXISTS sec_ship_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL)");
  }

  private hasLog(): boolean { return this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sec_log'").toArray().length > 0; }

  state(): ShipState | null {
    const r = this.sql.exec("SELECT state_json FROM sec_ship_state WHERE id = 1").toArray() as { state_json: string }[];
    return r[0] ? (JSON.parse(r[0].state_json) as ShipState) : null;
  }

  private store(): ShipStore {
    return {
      cursor: async () => this.state()?.cursor ?? 0,
      rowsAfter: async (id, limit) => (this.hasLog() ? this.sql.exec("SELECT rowid AS id, at, kind, ip, route, status, detail_json FROM sec_log WHERE rowid > ? ORDER BY rowid LIMIT ?", id, limit).toArray() as ShipRow[] : []),
      backlog: async (id) => (this.hasLog() ? (this.sql.exec("SELECT COUNT(*) AS n FROM sec_log WHERE rowid > ?", id).toArray() as { n: number }[])[0]!.n : 0),
      saved: async (s) => { this.sql.exec("INSERT INTO sec_ship_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json", JSON.stringify(s)); },
    };
  }

  run(): Promise<ShipState> {
    return shipOnce({ source: "kit11", env: this.opts.env, store: this.store(), fetch: this.opts.fetch, now: (this.opts.now ?? (() => new Date()))(), prev: this.state(), ...(this.opts.log ? { log: this.opts.log } : {}) });
  }
}
