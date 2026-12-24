// Sentinel Guard's frozen payees, put into the company's engine when it opens, before it acts: every payee whose freeze
// stands in Purser Cloud (an active freeze_payee row of guard_actions, ../guard.ts) and which this ledger does not hold
// frozen. That is how a freeze made before the engine knew them (22 Dec 2026) arrives, once, and how one stands again
// after the engine was restored to an earlier point, as a person's stop does (./stopsKept.ts). And the other way round: a
// payee this ledger holds frozen that no row says (undone, then restored to before the undo) gets a row, so an owner can
// undo it (../guard.ts rowsForFrozen). It only freezes: a freeze ends with an owner's undo with the passkey. A D1 that
// cannot be read fails the open, so no payment runs past a freeze nobody could read; a row that cannot be written does
// not: the payee stays frozen, and the guard's next pass writes it. Nor is one written for an engine whose company key is
// not accepted (./companyKeyKept.ts): its frozen payees may be another company's.
import type { DB } from "../../../src/db/open.js";
import { frozenPayees, setPayeeFreeze } from "../../../src/policy/guardHold.js";
import { rowsForFrozen } from "../guard.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "./heldAtOpen.js";

/** The frozen payees the guard may write a row for: none while the ledger may be another company's. */
export const frozenForRows = async (frozen: string[], otherLedger: OtherLedger | null): Promise<string[]> =>
  frozen.length && await otherLedger?.() ? [] : frozen;

export async function reapplyKeptFreezes(a: { db: DB; sql: Sql; tenantId: string; otherLedger: OtherLedger | null; now?: () => Date }): Promise<string[]> {
  let rows: { target: string }[];
  try {
    rows = await a.sql.all<{ target: string }>("SELECT DISTINCT target FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND status = 'active' ORDER BY target", [a.tenantId]);
  } catch (e) {
    // The guard never ran on this cloud yet: its tables come with its first pass.
    if (!/no such table|does not exist/i.test(String((e as Error)?.message))) throw e;
    rows = [];
  }
  const now = (a.now ?? (() => new Date()))();
  const kept = rows.map((r) => r.target).filter((payee) => setPayeeFreeze(a.db, { payee, on: true, by: "purser-guard", why: "it stands in Purser Cloud and this ledger did not hold it" }, now));
  if (kept.length) logEvent("warn", "guard_freezes_kept", { tenant: a.tenantId, payees: kept.length });
  // Asked only when there is a payee D1 does not know: a freeze that stands in both needs no row.
  const listed = new Set(rows.map((r) => r.target)), lone = frozenPayees(a.db).filter((p) => !listed.has(p));
  try { await rowsForFrozen(a.sql, a.tenantId, await frozenForRows(lone, a.otherLedger), now); }
  catch (e) { logEvent("error", "guard_freeze_row_failed", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  return kept;
}
