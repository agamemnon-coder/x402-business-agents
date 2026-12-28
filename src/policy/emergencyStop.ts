// The CFO's emergency stop as one place says it, for the runner and Purser Cloud's engine alike. The stop itself is the
// CFO policy's setting "freeze" (src/policy/rules.ts frozen): pulled and lifted only by a policy change the CFO approves
// with the passkey (src/executors/policyChange.ts, audited as policy.changed), and asked by every way money leaves:
// reserveSpend and stopRefusal for the agents (./holds.ts), and the payment executors when their execution begins and
// again immediately before every create at the bank (src/executors/invoicePayment.ts and supplierPayment.ts refuseIfHeld,
// audited as transfer.held_before_create).
//
// Purser Cloud (26 Nov) adds three askers on top, none instead of one: the routed rail right before a create reaches
// either bank (railStop, src/airwallex/routedRail.ts), the agent's payment within the limit to pay alone (src/ap/pay.ts),
// and /try's mirror of a paid payment at the Airwallex sandbox (cloud/src/engine/livePayout.ts).
//
// 10 Dec (X-PLAN-053): every one of these asks halt() (src/policy/rules.ts), which answers the stop AND the alarm pause a
// critical alarm arms for at most an hour (src/policy/alarmPause.ts, docs/security/alarm-pause.md). The pause is not
// the stop: it never writes or lifts STOP_KEY, and stopState below reads the CFO's stop alone.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { repeatsEarlierChange } from "../lib/policyRows.js";
import { STOP_WORDS } from "../lib/stopWords.js";
import { frozen, halt } from "./rules.js";

/** The CFO policy's key of the emergency stop. */
export const STOP_KEY = "freeze";
export { STOP_WORDS };

export interface StopState {
  on: boolean;
  /** When the policy change that set it as it stands was applied, and which proposal it was; null when never changed, and
   * no proposal for a row that only repeats an earlier change (src/lib/policyRows.ts). */
  since: string | null;
  proposal_id: string | null;
}

/** Whether the stop is on now, and since when (the last policy.changed of the key). Reads only. */
export function stopState(db: DB): StopState {
  const rows = db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = 'policy.changed' AND subject = ? ORDER BY seq").all(STOP_KEY) as { seq: number; ts: string; payload_json: string }[];
  const last = rows.at(-1);
  const proposal = (() => {
    try { const p = last && !repeatsEarlierChange(rows, last) ? JSON.parse(last.payload_json) as { proposal_id?: unknown } : {}; return typeof p.proposal_id === "string" ? p.proposal_id : null; } catch { return null; }
  })();
  return { on: frozen(db), since: last?.ts ?? null, proposal_id: proposal };
}

/**
 * The stop that is on, by the change that pulled it and when, or null: what a lift signs (lifts_stop in its terms), so a
 * signature for one stop never ends a later one (24 Dec 2026; as personStopRef, ./personStop.ts).
 */
export function emergencyStopRef(db: DB): string | null {
  const s = stopState(db);
  return s.on ? `${s.proposal_id ?? "setting"}@${s.since ?? "unknown"}` : null;
}

interface Lift { changes?: readonly { key: string; to: string }[]; lifts_stop?: unknown; lifts_agent_stops?: unknown }

/** The stops these changes lift: the emergency stop, an agent's or a task card's automatic stop (stop.*), an agent's pause (pause.*). */
export const stopKeysLifted = (t: Lift): string[] => (t.changes ?? []).filter((c) => c.to !== "on" && (c.key === STOP_KEY || /^(stop|pause)\./.test(c.key))).map((c) => c.key);

/**
 * The stop.* or pause.* that is on, by what set it (the proposal, else "velocity", "incident" or "setting") and when, or
 * null: every writer of these settings moves updated_at, a second incident while the agent stands still too.
 */
function agentStopRef(db: DB, key: string): string | null {
  const s = db.prepare("SELECT updated_at FROM settings WHERE key = ? AND value = 'on'").get(key) as { updated_at: string } | undefined;
  if (!s) return null;
  const agent = key.slice(key.indexOf(".") + 1);
  const last = db.prepare(`SELECT event, json_extract(payload_json, '$.proposal_id') AS id FROM audit_log WHERE (event = 'policy.changed' AND subject = @key)
    OR (@key LIKE 'stop.%' AND ((event = 'velocity.tripped' AND subject = @agent) OR (event = 'upstream.let_through_incident' AND json_extract(payload_json, '$.stopped') = @agent))) ORDER BY seq DESC LIMIT 1`)
    .get({ key, agent }) as { event: string; id: string | null } | undefined;
  const by = last?.event === "velocity.tripped" ? "velocity" : last?.event === "upstream.let_through_incident" ? "incident" : last?.id ?? "setting";
  return `${by}@${s.updated_at}`;
}

/** What a lift signs besides its changes: which stops it ends, so it never ends a later one. Nothing for any other change. */
export function liftTerms(db: DB, t: Lift): { lifts_stop?: string; lifts_agent_stops?: Record<string, string> } {
  const keys = stopKeysLifted(t), stop = keys.includes(STOP_KEY) ? emergencyStopRef(db) : null;
  const agents = keys.filter((k) => k !== STOP_KEY).flatMap((k) => { const ref = agentStopRef(db, k); return ref === null ? [] : [[k, ref] as const]; });
  return { ...(stop !== null ? { lifts_stop: stop } : {}), ...(agents.length ? { lifts_agent_stops: Object.fromEntries(agents) } : {}) };
}

/** Why this policy change may not lift a stop that is on, or null. One that names no stop was filed before 24 Dec 2026. */
export function stopLiftRefusal(db: DB, proposalId: string, t: Lift): string | null {
  const signed = (t.lifts_agent_stops && typeof t.lifts_agent_stops === "object" ? t.lifts_agent_stops : {}) as Record<string, unknown>;
  for (const key of stopKeysLifted(t)) {
    const now = key === STOP_KEY ? emergencyStopRef(db) : agentStopRef(db, key);
    if (now === null || (key === STOP_KEY ? t.lifts_stop : signed[key]) === now) continue;
    return `${proposalId} was not signed for the ${key === STOP_KEY ? "emergency stop" : `stop (${key})`} that is on now, so the stop stays: ask for the lift again`;
  }
  return null;
}

/**
 * Why nothing is paid now, in the executors' words: STOP_WORDS while the CFO's stop is on, else the alarm pause's words
 * while a critical alarm's pause stands (src/policy/alarmPause.ts), else null. What every executor and the rail ask
 * (halt(), src/policy/rules.ts). `stop` replaces STOP_WORDS where an asker says it its own way.
 */
export function haltWords(db: DB, now = new Date(), stop: string = STOP_WORDS): string | null {
  const h = halt(db, now);
  return !h ? null : h.by === "freeze" ? stop : h.words;
}

/**
 * A payout row written for a first send that the rail then held back (src/airwallex/routedRail.ts HeldBeforeCreate):
 * nothing was sent, so it is closed as CANCELLED, as the executors' refuseIfHeld closes theirs, never left counting as
 * money under way. A row of an earlier run (a resend) is not one: the first send may be at the bank.
 */
export function closeHeldRow(db: DB, requestId: string, reason: string, at: Date): void {
  db.prepare("UPDATE transfers SET status = 'CANCELLED', failure_type = 'held_by_purser', failure_reason = ?, updated_at = ? WHERE request_id = ? AND transfer_id IS NULL AND status = 'SUBMITTING'")
    .run(`not sent: ${reason}`.slice(0, 300), at.toISOString(), requestId);
}

/**
 * What is said when a payout closed before it was sent is tried again: who closed it, by its row's failure type. Held by
 * Purser or closed as never sent, no bank refused it (joined review of 22 Dec, finding 43).
 */
export function closedPayoutWords(requestId: string, failureType: string | null): string {
  const how = failureType === "held_by_purser" ? "held by Purser before it was sent, and closed" : failureType === "closed_unsent" ? "never sent, and closed" : "refused by Airwallex and closed";
  return `the payout ${requestId} was ${how}; nothing is sent again under it, a new proposal is needed`;
}

/** What a create at the bank is: a conversion, a payout, or a batch's lines and its submission. */
export type CreateKind = "conversion" | "transfer" | "batch";

/**
 * The last ask, at the rail, immediately before a create reaches the bank: null when it may go, else the reason, with
 * the refusal written to the audit log as the executors write theirs (transfer.held_before_create, checked "rail").
 */
export function railStop(db: DB, now: () => Date = () => new Date()): (what: CreateKind, ref: string) => string | null {
  return (what, ref) => {
    const words = haltWords(db, now());
    if (!words) return null;
    audit(db, "awx-executor", "transfer.held_before_create", ref || null, { before: what, reason: words, request_id: ref, checked: "rail" }, now());
    return words;
  };
}
