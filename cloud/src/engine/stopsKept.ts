// A person's stop (src/policy/personStop.ts, docs/security/person-stop.md) kept outside the company's engine: a restore
// of the engine (point-in-time recovery of its Durable Object) must not start payments again that a person had stopped.
// As a revoked approval key is (../keylog/revocations.ts), each stop is written to D1 (payment_stops, by tenant id)
// after the action that set it, with the time it was lifted once it is, and read when the engine opens:
//
//   standing in D1, unknown to the ledger   put back (person_stop.kept) before the engine acts
//   standing in D1, lifted in the ledger    D1 catches up
//   lifted in D1, standing in the ledger    the ledger's stands: it takes the passkey again (fail closed)
//
// Reading fails the open; writing does not undo a stop. A stop D1 refuses stands in the engine all the same, is logged
// and recorded as a security event, and is written after the next action. Ids and times only: the person's
// name stays in the engine's own log.
import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { keepPersonStop, PERSON_STOP_EVENTS, personStopLifted, standingPersonStop } from "../../../src/policy/personStop.js";
import { logEvent } from "../log.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";

export const STOPS_TABLE = "CREATE TABLE IF NOT EXISTS payment_stops (tenant_id TEXT NOT NULL, stop_id TEXT NOT NULL, stopped_at TEXT NOT NULL, stopped_by_id TEXT, lifted_at TEXT, PRIMARY KEY (tenant_id, stop_id))";

interface Kept { stop_id: string; stopped_at: string; stopped_by_id: string | null; lifted_at: string | null }
/** What D1 is known to hold: the ids written as standing, and those written as lifted. */
export interface StopsKnown { set: Set<string>; lifted: Set<string> }

/** Writes what the ledger holds and D1 does not. Throws when D1 refuses. */
async function mirror(db: DB, sql: Sql, tenantId: string, known: StopsKnown): Promise<void> {
  const s = standingPersonStop(db);
  if (s && !known.set.has(s.id)) {
    await sql.exec(STOPS_TABLE);
    await sql.run("INSERT INTO payment_stops (tenant_id, stop_id, stopped_at, stopped_by_id, lifted_at) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(tenant_id, stop_id) DO NOTHING", [tenantId, s.id, s.at, s.by_id]);
    known.set.add(s.id);
  }
  for (const id of known.set) {
    if (known.lifted.has(id) || !personStopLifted(db, id)) continue;
    const at = (db.prepare("SELECT ts FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PERSON_STOP_EVENTS.lifted, id) as { ts: string }).ts;
    await sql.run("UPDATE payment_stops SET lifted_at = ? WHERE tenant_id = ? AND stop_id = ? AND lifted_at IS NULL", [at, tenantId, id]);
    known.lifted.add(id);
  }
}

/** When the engine opens: a stop that stood outside stands inside. A D1 that cannot be read rejects, and the open with it. */
export async function reapplyKeptStops(a: { db: DB; sql: Sql; tenantId: string; now?: () => Date }): Promise<{ kept: string[]; known: StopsKnown }> {
  await a.sql.exec(STOPS_TABLE);
  const rows = await a.sql.all<Kept>("SELECT stop_id, stopped_at, stopped_by_id, lifted_at FROM payment_stops WHERE tenant_id = ? ORDER BY stopped_at, stop_id", [a.tenantId]);
  const known: StopsKnown = { set: new Set(rows.map((r) => r.stop_id)), lifted: new Set(rows.filter((r) => r.lifted_at !== null).map((r) => r.stop_id)) };
  const now = (a.now ?? (() => new Date()))();
  const kept = rows.filter((r) => r.lifted_at === null && keepPersonStop(a.db, { id: r.stop_id, at: r.stopped_at, by: "", by_id: r.stopped_by_id }, now)).map((r) => r.stop_id);
  if (kept.length) {
    logEvent("warn", "person_stop_kept", { tenant: a.tenantId, stops: kept.length });
    try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail: { what: "person_stop_kept", detail: "the engine was restored to a point before payments were stopped; they stand stopped" } }, now, alarmRules(undefined)); } catch { /* the stop stands */ }
  }
  await mirror(a.db, a.sql, a.tenantId, known);
  return { kept, known };
}

/** Every action of the engine, then the mirror: a stop the action set, or a lift it made, is in D1 before it answers. */
export function stopMirroring<T extends object>(api: T, o: { sql: Sql; tenantId: string; at: () => { db: DB; stops: StopsKnown } | null; now?: () => Date }): T {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f !== "function" ? f : async (...args: unknown[]) => {
      try { return await (f as (...x: unknown[]) => unknown)(...args); } finally {
        const e = o.at();
        if (e && name !== "wipe") {
          try { await mirror(e.db, o.sql, o.tenantId, e.stops); } catch (x) {
            const why = (x as Error).message.slice(0, 200);
            logEvent("error", "person_stop_mirror_failed", { tenant: o.tenantId, error: why });
            try { await recordFinding(o.sql, { tenant: o.tenantId, what: "person_stop_mirror_missing", key: { detail: why }, event: { kind: "integrity.alarm", tenant: o.tenantId, actor: "purser", detail: { what: "person_stop_mirror_missing", detail: why } } }, (o.now ?? (() => new Date()))(), alarmRules(undefined)); } catch { /* D1 is what failed */ }
          }
        }
      }
    };
  }
  return out as T;
}
