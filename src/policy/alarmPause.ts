// The alarm pause (X-PLAN-053, the owner's decision of 10 Dec 2026; docs/security/alarm-pause.md): a critical alarm
// pauses every payment automatically, for at most one hour. It is not the CFO's emergency stop (the policy setting
// "freeze", src/policy/emergencyStop.ts), which only a policy change signed with the passkey pulls or lifts; code never
// writes that setting, and the pause neither sets nor clears it.
//
//   - Armed by code only, on a critical integrity alarm (armAlarmPause; the triggers are listed in ALARM_PAUSE_TRIGGERS
//     and in the doc): Sentinel Guard's critical findings of the kinds that make it propose the emergency stop, and, at
//     once, the process-wide CSPRNG and post-quantum verifier alarms (src/guard/runner.ts).
//   - Asked wherever the emergency stop is asked: src/policy/rules.ts halt() answers both, and every asker of the stop
//     asks halt() (test/alarm-pause.test.ts holds the list complete).
//   - Ends by itself ALARM_PAUSE_MS after it was armed, read from the audit row's own time: nothing stored can lengthen
//     it, and arming while one stands extends nothing.
//   - Lifted earlier only with the owner's passkey: on the runner a policy change of ALARM_PAUSE_KEY to "off", naming
//     the pause, approved with the passkey over its exact terms (alarmLiftRefusal; a typed hash never lifts it); in
//     Purser Cloud the guard's undo with an owner's fresh passkey assertion, checked again in the engine
//     (liftAlarmPauseByOwner).
//   - Re-armed at most ALARM_PAUSES_PER_DAY times in 24 hours; past that a critical alarm only alerts the owner and
//     proposes the emergency stop, so an attacker who can raise alarms cannot keep payments paused without the owner
//     deciding, with the passkey, to stop them.
//
// Everything is in the audit log (alarm_pause.armed, .not_extended, .limited, .lifted, .expired): tamper-evident, and
// the same in the runner's ledger and in each company's Purser Cloud engine. Reads here; the CFO's stop is not read.

import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { UNDO_PROOF_TTL_MS, type PasskeyProof } from "../guard/undo.js";
import type { Rule } from "./rules.js";
import { ALARM_PAUSE_DAY_MS, ALARM_PAUSE_EVENTS, ALARM_PAUSE_KEY, ALARM_PAUSE_MS, ALARM_PAUSE_TRIGGERS, ALARM_PAUSES_PER_DAY, armedStands, type AlarmTrigger } from "../lib/alarmPauseCore.js";

export { ALARM_PAUSE_DAY_MS, ALARM_PAUSE_EVENTS, ALARM_PAUSE_KEY, ALARM_PAUSE_MS, ALARM_PAUSE_TRIGGERS, ALARM_PAUSES_PER_DAY, armedStands, type AlarmTrigger } from "../lib/alarmPauseCore.js";

/** The lift's rule (src/policy/rules.ts ruleFor): a choice of "off" only; its value is the standing pause's id, or "off". */
export const ALARM_PAUSE_RULE: Rule = {
  key: ALARM_PAUSE_KEY, label: "Alarm pause: every payment paused by a critical alarm (at most one hour; lifted early only with the owner's passkey)",
  unit: "", kind: "choice", choices: ["off"], fallback: "off",
};

export interface AlarmPause {
  /** Its id: what a lift names (the policy change's `from`). */
  id: string;
  armed_at: string;
  /** When it ends by itself: armed_at + ALARM_PAUSE_MS, always. */
  until: string;
  trigger: string;
  finding: string | null;
  reason: string;
}

interface Row { seq: number; ts: string; subject: string | null; payload_json: string }
const has = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get();
const payload = (r: Row): Record<string, unknown> => { try { const p = JSON.parse(r.payload_json) as unknown; return p && typeof p === "object" ? p as Record<string, unknown> : {}; } catch { return {}; } };
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const iso = (ms: number) => new Date(ms).toISOString();

function pauseOf(r: Row): AlarmPause {
  const p = payload(r);
  return { id: r.subject ?? `ap-${r.seq}`, armed_at: r.ts, until: iso(Date.parse(r.ts) + ALARM_PAUSE_MS), trigger: str(p.trigger) ?? "unknown", finding: str(p.finding), reason: str(p.reason) ?? "" };
}

const ended = (db: DB, id: string, event: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(event, id);

/**
 * The pause standing now, or null: armed less than ALARM_PAUSE_MS before `now` (by the audit row's own time, never by a
 * stored expiry) and not lifted. One armed after `now` stands too (fail closed: an asker holding the clock it started with
 * still sees a pause armed since; armedStands), and ends one hour after its own time all the same. Reads only.
 */
export function activeAlarmPause(db: DB, now = new Date()): AlarmPause | null {
  if (!has(db)) return null;
  const t = now.getTime();
  const rows = db.prepare("SELECT seq, ts, subject, payload_json FROM audit_log WHERE event = ? AND ts > ? ORDER BY seq DESC").all(ALARM_PAUSE_EVENTS.armed, iso(t - ALARM_PAUSE_MS)) as Row[];
  for (const r of rows) {
    if (!armedStands(r.ts, t)) continue;
    const p = pauseOf(r);
    if (!ended(db, p.id, ALARM_PAUSE_EVENTS.lifted)) return p;
  }
  return null;
}

export const alarmPaused = (db: DB, now = new Date()): boolean => activeAlarmPause(db, now) !== null;

/** Why nothing is paid while the pause stands, as every asker says it (the code first, as the agents' refusals do). */
export function alarmPauseWords(p: AlarmPause): string {
  return `alarm_paused: a critical alarm (${p.trigger}) paused every payment automatically until ${p.until}; it ends by itself then, or earlier only with the owner's passkey`;
}

export type ArmOutcome =
  | { outcome: "armed"; pause: AlarmPause }
  /** One stands already: nothing is extended; the alarm is recorded against it. */
  | { outcome: "already_on"; pause: AlarmPause }
  /**
   * ALARM_PAUSES_PER_DAY reached in 24 hours: not armed; the caller alerts (once per window: window_ends, when the oldest
   * of those pauses leaves the 24 hours, keys the alert) and proposes the emergency stop.
   */
  | { outcome: "limited"; armed_24h: number; window_ends: string }
  /** This alarm (or a newer one) was handled already: nothing new. */
  | { outcome: "seen" };

export interface AlarmIn {
  trigger: AlarmTrigger;
  /**
   * The newest event that makes the alarm critical (for an injection campaign the canary trip, not the cheap flags beside
   * it): an alarm is handled once, and only one newer than the last handled arms again. Taken as now when it is later.
   */
  alarm_at: string;
  finding?: string | null;
  /** Code's words (a template with counts and ids), never a supplier's or a model's text. */
  reason: string;
  /** Who raised it: Sentinel Guard, or the process's own alarm hook. */
  by: Extract<Actor, "system" | "purser-guard">;
}

/** The newest alarm time any armed, not-extended or limited row of the last day recorded. */
function lastHandled(db: DB, now: Date): number {
  const since = iso(now.getTime() - ALARM_PAUSE_DAY_MS - ALARM_PAUSE_MS);
  const rows = db.prepare(`SELECT seq, ts, subject, payload_json FROM audit_log WHERE event IN (?, ?, ?) AND ts > ?`).all(ALARM_PAUSE_EVENTS.armed, ALARM_PAUSE_EVENTS.notExtended, ALARM_PAUSE_EVENTS.limited, since) as Row[];
  return rows.reduce((m, r) => { const a = Date.parse(str(payload(r).alarm_at) ?? ""); return Number.isFinite(a) && a > m ? a : m; }, -Infinity);
}

/**
 * Arms the pause for a critical alarm, in one exclusive transaction. Never writes the CFO's stop, never lengthens a
 * standing pause, never arms past ALARM_PAUSES_PER_DAY in 24 hours. Every outcome but "seen" is audited.
 */
export function armAlarmPause(db: DB, a: AlarmIn, now = new Date()): ArmOutcome {
  if (!Object.hasOwn(ALARM_PAUSE_TRIGGERS, a.trigger)) throw new Error(`not an alarm that pauses payments: ${String(a.trigger).slice(0, 60)}`);
  const told = Date.parse(a.alarm_at);
  if (!Number.isFinite(told)) throw new Error("the alarm has no time");
  // An alarm dated in the future (a clock ahead, or a forged time) is taken as now: it never stays "newer" than every
  // later alarm, which would let it shadow the real ones once handled.
  const alarmAt = Math.min(told, now.getTime());
  const reason = a.reason.slice(0, 300);
  const finding = a.finding ? a.finding.slice(0, 200) : null;
  return db.transaction((): ArmOutcome => {
    if (alarmAt <= lastHandled(db, now)) return { outcome: "seen" };
    const base = { trigger: a.trigger, finding, alarm_at: iso(alarmAt), reason };
    const standing = activeAlarmPause(db, now);
    if (standing) {
      audit(db, a.by, ALARM_PAUSE_EVENTS.notExtended, standing.id, { ...base, pause_id: standing.id, until: standing.until }, now);
      return { outcome: "already_on", pause: standing };
    }
    // Every pause armed in the last 24 hours, one armed "after now" included (fail closed).
    const armed = db.prepare("SELECT ts FROM audit_log WHERE event = ? AND ts > ? ORDER BY ts").all(ALARM_PAUSE_EVENTS.armed, iso(now.getTime() - ALARM_PAUSE_DAY_MS)) as { ts: string }[];
    if (armed.length >= ALARM_PAUSES_PER_DAY) {
      const windowEnds = iso(Date.parse(armed[0]!.ts) + ALARM_PAUSE_DAY_MS);
      audit(db, a.by, ALARM_PAUSE_EVENTS.limited, a.trigger, { ...base, armed_24h: armed.length, limit: ALARM_PAUSES_PER_DAY, window_ends: windowEnds, next: "alert the owner and propose the emergency stop; nothing paused" }, now);
      return { outcome: "limited", armed_24h: armed.length, window_ends: windowEnds };
    }
    // Unique by the row's place in the chain (the next seq), whatever the clock says.
    const next = ((db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number | null }).n ?? 0) + 1;
    const id = `ap-${next}`;
    const row = audit(db, a.by, ALARM_PAUSE_EVENTS.armed, id, { ...base, expires_at: iso(now.getTime() + ALARM_PAUSE_MS), lift: "by itself at expires_at, or earlier with the owner's passkey" }, now);
    return { outcome: "armed", pause: pauseOf({ seq: row.seq, ts: row.ts, subject: id, payload_json: row.payload_json }) };
  }).immediate();
}

/**
 * Why a policy change may not lift the pause, or null: only a lift approved with a passkey (whose signature over these
 * exact terms the execution guard verifies, src/policy/signedApproval.ts) lifts it. On the runner every active approval
 * key is the company's own (a CFO or an owner, enrolled with an active key's endorsement), so a passkey approval is the
 * owner's. Asked by the policy-change executors before they begin, and again by liftAlarmPause.
 */
export function alarmLiftRefusal(db: DB, proposalId: string, changes: readonly { key: string }[]): string | null {
  if (!changes.some((c) => c.key === ALARM_PAUSE_KEY)) return null;
  const a = db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string } | undefined;
  return a?.method === "passkey" ? null : `${proposalId} lifts the alarm pause: only the owner's passkey approves that, never a typed hash, code, an agent or a model`;
}

/**
 * Lifts the named pause, inside the policy change's transaction (src/executors/policyChange.ts applyPolicyChanges); the
 * executor's guard already checked that it stands (the change's from is its id). False when it ended meanwhile by
 * itself: nothing to lift. Lifts only the pause: the CFO's emergency stop is not read or written.
 */
export function liftAlarmPause(db: DB, l: { pause_id: string; proposal_id: string }, now = new Date()): boolean {
  const refused = alarmLiftRefusal(db, l.proposal_id, [{ key: ALARM_PAUSE_KEY }]);
  if (refused) throw new Error(refused);
  const p = activeAlarmPause(db, now);
  if (!p || p.id !== l.pause_id) return false;
  const approver = (db.prepare("SELECT approver FROM approvals WHERE proposal_id = ?").get(l.proposal_id) as { approver: string } | undefined)?.approver ?? null;
  audit(db, "human", ALARM_PAUSE_EVENTS.lifted, p.id, { pause_id: p.id, proposal_id: l.proposal_id, approver, method: "passkey", was_until: p.until }, now);
  return true;
}

/** Why a proof does not let an owner lift a pause of this company now, or null (the guard undo's own check, src/guard/undo.ts). */
export function ownerProofRefusal(proof: PasskeyProof | null | undefined, tenant: string | undefined, now: Date): string | null {
  if (!tenant) return "this engine does not know its company: nothing is lifted";
  if (!proof || proof.kind !== "passkey") return "lifting the alarm pause needs an owner's fresh passkey assertion";
  if (proof.tenant !== tenant) return "that passkey assertion is another company's";
  if (proof.role !== "owner") return "only an owner lifts the alarm pause";
  if (typeof proof.person !== "string" || !/^[A-Za-z0-9_.:@-]{1,80}$/.test(proof.person)) return "the passkey assertion names nobody";
  const at = Date.parse(proof.verified_at);
  if (!Number.isFinite(at) || at > now.getTime() || now.getTime() - at >= UNDO_PROOF_TTL_MS) return "the passkey assertion is not fresh";
  return null;
}

/**
 * Purser Cloud's lift (src/engine/host.ts alarmPause "lift"), from the guard's undo (POST /v1/security/guard/{id}/undo,
 * cloud/src/guard.ts). The Worker passes the signed-in owner's fresh passkey proof down, and it is checked here again,
 * inside the company's engine: this company's, an owner's, fresh, and naming the pause that stands now. Without all of
 * that nothing is lifted. Never the CFO's emergency stop.
 */
export function liftAlarmPauseByOwner(db: DB, l: { pause_id: string; proof: PasskeyProof | null | undefined; tenant: string | undefined }, now = new Date()): { ok: true } | { ok: false; reason: string; not_standing?: true } {
  const refused = ownerProofRefusal(l.proof, l.tenant, now);
  if (refused) return { ok: false, reason: refused };
  const p = activeAlarmPause(db, now);
  if (!p || p.id !== l.pause_id) return { ok: false, reason: `the alarm pause ${String(l.pause_id).slice(0, 60)} does not stand now: nothing lifted`, not_standing: true };
  audit(db, "human", ALARM_PAUSE_EVENTS.lifted, p.id, { pause_id: p.id, proposal_id: null, approver: l.proof!.person.slice(0, 100), method: "passkey (an owner's fresh assertion in Purser Cloud)", verified_at: l.proof!.verified_at, was_until: p.until }, now);
  return { ok: true };
}

/**
 * Records each pause that ended by itself since it was armed (alarm_pause.expired), once. The state never depends on it:
 * activeAlarmPause reads the time; this only writes the end into the audit log. Returns the pauses it recorded.
 */
export function recordAlarmPauseExpiries(db: DB, now = new Date()): AlarmPause[] {
  if (!has(db)) return [];
  const rows = db.prepare("SELECT seq, ts, subject, payload_json FROM audit_log WHERE event = ? AND ts > ? ORDER BY seq").all(ALARM_PAUSE_EVENTS.armed, iso(now.getTime() - ALARM_PAUSE_DAY_MS - ALARM_PAUSE_MS)) as Row[];
  const out: AlarmPause[] = [];
  for (const r of rows) {
    const p = pauseOf(r);
    if (Date.parse(p.until) > now.getTime() || ended(db, p.id, ALARM_PAUSE_EVENTS.lifted) || ended(db, p.id, ALARM_PAUSE_EVENTS.expired)) continue;
    audit(db, "system", ALARM_PAUSE_EVENTS.expired, p.id, { pause_id: p.id, armed_at: p.armed_at, ended_at: p.until }, now);
    out.push(p);
  }
  return out;
}
