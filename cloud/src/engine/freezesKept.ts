// Sentinel Guard's frozen payees, put into the company's engine when it opens, before it acts: every payee whose freeze
// stands in Purser Cloud (an active freeze_payee row of guard_actions, ../guard.ts) and which this ledger does not hold
// frozen. That is how a freeze made before the engine knew them (22 Dec 2026) arrives, once, and how one stands again
// after the engine was restored to an earlier point, as a person's stop does (./stopsKept.ts). And the other way round: a
// payee this ledger holds frozen that no row says (undone, then restored to before the undo) gets a row, so an owner can
// undo it (../guard.ts rowsForFrozen). It only freezes: a freeze ends with an owner's undo with the passkey. A D1 that
// cannot be read fails the open, so no payment runs past a freeze nobody could read; a row that cannot be written does
// not: the payee stays frozen, and the guard's next pass writes it.
import type { DB } from "../../../src/db/open.js";
import { frozenPayees, setPayeeFreeze } from "../../../src/policy/guardHold.js";
import { rowsForFrozen } from "../guard.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";

export async function reapplyKeptFreezes(a: { db: DB; sql: Sql; tenantId: string; now?: () => Date }): Promise<string[]> {
  let rows: { target: string; person: number }[];
  try {
    rows = await a.sql.all<{ target: string; person: number }>("SELECT target, MAX(CASE WHEN origin = 'person' THEN 1 ELSE 0 END) AS person FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND status = 'active' GROUP BY target ORDER BY target", [a.tenantId]);
  } catch (e) {
    // The guard never ran on this cloud yet: its tables come with its first pass.
    if (!/no such table|does not exist/i.test(String((e as Error)?.message))) throw e;
    rows = [];
  }
  const now = (a.now ?? (() => new Date()))();
  const kept = rows.filter((r) => setPayeeFreeze(a.db, { payee: r.target, on: true, by: "purser-guard", person: Number(r.person) === 1, why: "it stands in Purser Cloud and this ledger did not hold it" }, now)).map((r) => r.target);
  if (kept.length) logEvent("warn", "guard_freezes_kept", { tenant: a.tenantId, payees: kept.length });
  try { await rowsForFrozen(a.sql, a.tenantId, frozenPayees(a.db), now); }
  catch (e) { logEvent("error", "guard_freeze_row_failed", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  return kept;
}
