// Sentinel Guard's frozen payees, put into the company's engine when it opens, before it acts: every payee whose freeze
// stands in Purser Cloud (an active freeze_payee row of guard_actions, ../guard.ts) and which this ledger does not hold
// frozen. That is how a freeze made before the engine knew them (22 Dec 2026) arrives, once, and how one stands again
// after the engine was restored to an earlier point, as a person's stop does (./stopsKept.ts). And the other way round: a
// payee this ledger holds frozen that no row says (undone, then restored to before the undo) gets a row, so an owner can
// undo it (../guard.ts rowsForFrozen). It only freezes: a freeze ends with an owner's undo with the passkey. A D1 that
// cannot be read fails the open, so no payment runs past a freeze nobody could read; a row that cannot be written does
// not: the payee stays frozen, and the guard's next pass writes it. Nor is one written for an engine whose company key is
// not accepted (./companyKeyKept.ts): its frozen payees may be another company's. The agents the guard paused are kept
// the same way, and so is when a pause of them ended, for what code approved before it.
import type { DB } from "../../../src/db/open.js";
import { frozenPayees, keepEndedPause, pausedAgents, setAgentPause, setPayeeFreeze } from "../../../src/policy/guardHold.js";
import { rowsForFrozen } from "../guard.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "./heldAtOpen.js";

/** The frozen payees (or paused agents) the guard may write a row for: none while the ledger may be another company's. */
export const frozenForRows = async (frozen: string[], otherLedger: OtherLedger | null): Promise<string[]> =>
  frozen.length && await otherLedger?.() ? [] : frozen;

export async function reapplyKeptFreezes(a: { db: DB; sql: Sql; tenantId: string; otherLedger: OtherLedger | null; now?: () => Date }): Promise<string[]> {
  let rows: { action: string; target: string }[], ended: { target: string; at: string }[] = [];
  try {
    rows = await a.sql.all<{ action: string; target: string }>("SELECT DISTINCT action, target FROM guard_actions WHERE tenant_id = ? AND action IN ('freeze_payee', 'pause_agent') AND status = 'active' ORDER BY target", [a.tenantId]);
    ended = await a.sql.all<{ target: string; at: string }>("SELECT target, MAX(undone_at) AS at FROM guard_actions WHERE tenant_id = ? AND action = 'pause_agent' AND status = 'undone' AND undone_at IS NOT NULL GROUP BY target", [a.tenantId]);
  } catch (e) {
    // The guard never ran on this cloud yet: its tables come with its first pass.
    if (!/no such table|does not exist/i.test(String((e as Error)?.message))) throw e;
    rows = [];
  }
  const now = (a.now ?? (() => new Date()))();
  const again = { on: true, by: "purser-guard", why: "it stands in Purser Cloud and this ledger did not hold it" };
  const of = (action: string) => rows.filter((r) => r.action === action).map((r) => r.target);
  const kept = of("freeze_payee").filter((payee) => setPayeeFreeze(a.db, { payee, ...again }, now));
  const paused = of("pause_agent").filter((agent) => setAgentPause(a.db, { agent, ...again }, now));
  for (const p of ended) keepEndedPause(a.db, p.target, p.at);
  if (paused.length) logEvent("warn", "guard_pauses_kept", { tenant: a.tenantId, agents: paused.length });
  if (kept.length) logEvent("warn", "guard_freezes_kept", { tenant: a.tenantId, payees: kept.length });
  // Asked only when there is a payee or an agent D1 does not know: one that stands in both needs no row.
  const lone = (action: string, held: string[]) => { const listed = new Set(of(action)); return frozenForRows(held.filter((t) => !listed.has(t)), a.otherLedger); };
  try {
    await rowsForFrozen(a.sql, a.tenantId, await lone("freeze_payee", frozenPayees(a.db)), now);
    await rowsForFrozen(a.sql, a.tenantId, await lone("pause_agent", pausedAgents(a.db)), now, "pause_agent");
  }
  catch (e) { logEvent("error", "guard_freeze_row_failed", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  return kept;
}
