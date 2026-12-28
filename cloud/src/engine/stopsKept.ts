// A person's stop (src/policy/personStop.ts, docs/security/person-stop.md) kept outside the company's engine: a restore
// of the engine (point-in-time recovery of its Durable Object) must not start payments again that a person had stopped.
// As a revoked approval key is (../keylog/revocations.ts), each stop is written to D1 (payment_stops, by tenant id)
// after the action that set it, with the time it was lifted once it is, and read when the engine opens:
//
//   standing in D1, unknown to the ledger   put back (person_stop.kept) before the engine acts
//   standing in D1, lifted in the ledger    D1 catches up
//   lifted in D1, standing in the ledger    the ledger's stands: it takes the passkey again (fail closed)
//   the engine's company key not accepted   its ledger may be another company's (./companyKeyKept.ts): the stops it held
//                                           at its first refused open (./heldAtOpen.ts) are not written, and no lift
//                                           made in it is, until the key is accepted. A stop a person sets in it is, in
//                                           that person's name, also where it stood stopped already
//
// Reading fails the open; writing does not undo a stop. A stop D1 refuses stands in the engine all the same, is logged
// and recorded as a security event, and is written after the next action or at the next open. Ids and times
// only: the person's name stays in the engine.
import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { keepPersonStop, PERSON_STOP_EVENTS, personStopLifted, standingPersonStop, type PersonStop } from "../../../src/policy/personStop.js";
import { logEvent } from "../log.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import { heldAtOpen, noteRefused, refusedNote, writable, type HeldAtOpen, type OtherLedger } from "./heldAtOpen.js";

export const STOPS_TABLE = "CREATE TABLE IF NOT EXISTS payment_stops (tenant_id TEXT NOT NULL, stop_id TEXT NOT NULL, stopped_at TEXT NOT NULL, stopped_by_id TEXT, lifted_at TEXT, PRIMARY KEY (tenant_id, stop_id))";

interface Kept { stop_id: string; stopped_at: string; stopped_by_id: string | null; lifted_at: string | null }
/**
 * What D1 is known to hold: the ids written as standing, and those written as lifted; what is held back (./heldAtOpen.ts);
 * and `own`, the stop a person of this company asked for while one held back stood: under its id, with their name and
 * time, kept in the ledger until the key is accepted, so a D1 that refused it gets it later.
 */
export interface StopsKnown { set: Set<string>; lifted: Set<string>; held: HeldAtOpen | null; otherLedger: OtherLedger | null; own: PersonStop | null }

/** Every stop this ledger holds and no lift names, the ones under the newest too. */
const standingIds = (db: DB): string[] =>
  (db.prepare("SELECT DISTINCT subject AS id FROM audit_log WHERE event IN (?, ?)").all(PERSON_STOP_EVENTS.set, PERSON_STOP_EVENTS.kept) as { id: string }[]).map((r) => r.id).filter((id) => !personStopLifted(db, id));

/** Whether this stop is one held back: the ledger's, and not to be written as it stands. */
const heldBack = async (known: StopsKnown, id: string): Promise<boolean> => !(await writable(known.held, [id])).has(id);

/**
 * What stopping all payments answers. Where a stop held back stood already, "already" would be untrue for this company:
 * the stop is this person's, of now, and it is answered (and so told to the owners) as theirs, never as whose it was.
 */
async function ownStop<R extends { stop: PersonStop; already: boolean }>(db: DB, tenantId: string, known: StopsKnown, r: R, a: { by: string; by_id: string }, now: Date): Promise<R> {
  const { id } = r.stop;
  if (r.already && known.own?.id !== id && !known.set.has(id) && await heldBack(known, id) && known.own?.id !== id) {
    known.own = { id, at: now.toISOString(), by: a.by.slice(0, 100), by_id: a.by_id.slice(0, 200) };
    noteRefused(db, tenantId, "own_stop", known.own);
    return { ...r, stop: known.own, already: false };
  }
  return known.own?.id === id ? { ...r, stop: known.own } : r;
}

/** Writes what the ledger holds and D1 does not. Throws when D1 refuses. */
async function mirror(db: DB, sql: Sql, tenantId: string, known: StopsKnown): Promise<void> {
  const standing = standingPersonStop(db);
  const s = !standing || known.set.has(standing.id) ? null
    : !await heldBack(known, standing.id) ? standing
      : known.own?.id === standing.id ? known.own : null;
  if (s) {
    await sql.exec(STOPS_TABLE);
    await sql.run("INSERT INTO payment_stops (tenant_id, stop_id, stopped_at, stopped_by_id, lifted_at) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(tenant_id, stop_id) DO NOTHING", [tenantId, s.id, s.at, s.by_id]);
    known.set.add(s.id);
  }
  const over = [...known.set].filter((id) => !known.lifted.has(id) && personStopLifted(db, id));
  if (over.length && await known.otherLedger?.()) return;
  for (const id of over) {
    const at = (db.prepare("SELECT ts FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PERSON_STOP_EVENTS.lifted, id) as { ts: string }).ts;
    await sql.run("UPDATE payment_stops SET lifted_at = ? WHERE tenant_id = ? AND stop_id = ? AND lifted_at IS NULL", [at, tenantId, id]);
    known.lifted.add(id);
  }
}

/** When the engine opens: a stop that stood outside stands inside. A D1 that cannot be read rejects, and the open with it. */
export async function reapplyKeptStops(a: { db: DB; sql: Sql; tenantId: string; otherLedger: OtherLedger | null; now?: () => Date }): Promise<{ kept: string[]; known: StopsKnown }> {
  await a.sql.exec(STOPS_TABLE);
  const rows = await a.sql.all<Kept>("SELECT stop_id, stopped_at, stopped_by_id, lifted_at FROM payment_stops WHERE tenant_id = ? ORDER BY stopped_at, stop_id", [a.tenantId]);
  const known: StopsKnown = { set: new Set(rows.map((r) => r.stop_id)), lifted: new Set(rows.filter((r) => r.lifted_at !== null).map((r) => r.stop_id)), held: null, otherLedger: a.otherLedger, own: null };
  const now = (a.now ?? (() => new Date()))();
  const kept = rows.filter((r) => r.lifted_at === null && keepPersonStop(a.db, { id: r.stop_id, at: r.stopped_at, by: "", by_id: r.stopped_by_id }, now)).map((r) => r.stop_id);
  if (kept.length) {
    logEvent("warn", "person_stop_kept", { tenant: a.tenantId, stops: kept.length });
    try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail: { what: "person_stop_kept", detail: "the engine was restored to a point before payments were stopped; they stand stopped" } }, now, alarmRules(undefined)); } catch { /* the stop stands */ }
  }
  known.held = await heldAtOpen({ db: a.db, tenantId: a.tenantId, what: "stops", otherLedger: a.otherLedger, ids: standingIds(a.db).filter((id) => !known.set.has(id)) });
  known.own = known.held && refusedNote<PersonStop>(a.db, a.tenantId, "own_stop");
  await mirror(a.db, a.sql, a.tenantId, known);
  return { kept, known };
}

/** Every action of the engine, then the mirror: a stop the action set, or a lift it made, is in D1 before it answers. */
export function stopMirroring<T extends object>(api: T, o: { sql: Sql; tenantId: string; at: () => { db: DB; stops: StopsKnown } | null; now?: () => Date }): T {
  const now = o.now ?? (() => new Date());
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f !== "function" ? f : async (...args: unknown[]) => {
      let e: { db: DB; stops: StopsKnown } | null = null;
      try {
        const out = await (f as (...x: unknown[]) => unknown)(...args);
        e = o.at();
        return e && name === "paymentStop" ? await ownStop(e.db, o.tenantId, e.stops, out as { stop: PersonStop; already: boolean }, args[0] as { by: string; by_id: string }, now()) : out;
      } finally {
        e ??= o.at();
        if (e && name !== "wipe") {
          try { await mirror(e.db, o.sql, o.tenantId, e.stops); } catch (x) {
            const why = (x as Error).message.slice(0, 200);
            logEvent("error", "person_stop_mirror_failed", { tenant: o.tenantId, error: why });
            try { await recordSecurityEvent(o.sql, { kind: "integrity.alarm", tenant: o.tenantId, actor: "purser", detail: { what: "person_stop_mirror_missing", detail: why } }, now(), alarmRules(undefined)); } catch { /* D1 is what failed */ }
          }
        }
      }
    };
  }
  return out as T;
}
