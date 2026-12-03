// The canary tripwire in Purser Cloud (src/policy/canary.ts): the engine refuses and holds what carries a canary account
// inside a company's own ledger (its Durable Object), as the runner does; this raises the alert. After each action of the
// company's engine, every canary.tripped row written since the last one reported becomes a security event of THAT company
// (tenant-scoped: its id on the event, read from its own ledger only), kind tamper.alarm, whose rule raises an alarm at
// the first one. A /try test company's trips are recorded the same way but raise no alarm: its sample tray is test money
// and a visitor may file a planted invoice on purpose (as an expected checkpoint reset raises none, ./checkpoints.ts).
// The event carries the canary's id, the agent, where it was found and the document's hash prefix; never the account.

import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { canaryTrips } from "../../../src/policy/canary.js";
import { logEvent } from "../log.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";

/** Where the last reported trip's audit row is kept, in the object's own table (do_state). */
export const CANARY_SEQ_KEY = "canary_reported_seq";

export interface CanaryAlarmDeps {
  db: DB;
  sql: Sql;
  tenantId: string;
  state: { get(key: string): string | null; set(key: string, value: string): void };
  now?: () => Date;
}

/** Reports the trips not reported yet; answers how many. Never throws: the refusal stands whatever happens here. */
export async function reportCanaryTrips(d: CanaryAlarmDeps): Promise<number> {
  try {
    const after = Number(d.state.get(CANARY_SEQ_KEY) ?? "0") || 0;
    const trips = canaryTrips(d.db, { afterSeq: after });
    if (!trips.length) return 0;
    const now = (d.now ?? (() => new Date()))();
    const expected = d.tenantId.startsWith("t_try_");
    for (const t of trips) {
      await recordSecurityEvent(d.sql, {
        kind: "tamper.alarm", tenant: d.tenantId, actor: "purser",
        detail: { what: "canary_tripped", canary: t.canary, agent: t.agent, where: t.where, document: t.document_sha256 ? t.document_sha256.slice(0, 16) : null, ...(expected ? { alarm: "no: a /try test company's planted sample" } : {}) },
      }, now, expected ? [] : alarmRules(undefined));
    }
    d.state.set(CANARY_SEQ_KEY, String(trips.at(-1)!.seq));
    return trips.length;
  } catch (e) {
    logEvent("error", "engine_canary_alarm_failed", { tenant: d.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    return 0;
  }
}

/** Each action of the engine, then its canary trips reported (./hostWorker.ts). */
export function canaryReporting<T extends object>(api: T, d: CanaryAlarmDeps): T {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f === "function"
      ? async (...args: unknown[]) => { try { return await (f as (...x: unknown[]) => unknown)(...args); } finally { await reportCanaryTrips(d); } }
      : f;
  }
  return out as T;
}
