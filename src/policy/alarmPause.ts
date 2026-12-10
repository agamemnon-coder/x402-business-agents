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
//   - Lifted earlier only by a policy change of ALARM_PAUSE_KEY to "off", naming the pause, approved with the owner's
//     passkey over its exact terms (src/executors/policyChange.ts asks alarmLiftRefusal; a typed hash never lifts it).
//   - Re-armed at most ALARM_PAUSES_PER_DAY times in 24 hours; past that a critical alarm only alerts the owner and
//     proposes the emergency stop, so an attacker who can raise alarms cannot keep payments paused without the owner
//     deciding, with the passkey, to stop them.
//
// Everything is in the audit log (alarm_pause.armed, .not_extended, .limited, .lifted, .expired): tamper-evident, and
// the same in the runner's ledger and in each company's Purser Cloud engine. Reads here; the CFO's stop is not read.

import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { Rule } from "./rules.js";

/** The policy key of a lift (to "off" only), and the value it names while a pause stands: the pause's id. */
export const ALARM_PAUSE_KEY = "alarm_pause";
/** How long one pause lasts at most: one hour from its arming. */
export const ALARM_PAUSE_MS = 60 * 60_000;
/** Pauses armed automatically in any 24 hours, at most; past it, only an alert and the emergency stop proposed. */
export const ALARM_PAUSES_PER_DAY = 3;
export const ALARM_PAUSE_DAY_MS = 24 * 60 * 60_000;

export const ALARM_PAUSE_EVENTS = {
  armed: "alarm_pause.armed",
  notExtended: "alarm_pause.not_extended",
  limited: "alarm_pause.limited",
  lifted: "alarm_pause.lifted",
  expired: "alarm_pause.expired",
  notified: "alarm_pause.notified",
} as const;

/**
 * What arms it, and why each. Kinds as Sentinel Guard's detectors name them (src/guard/types.ts FINDING_KINDS), at
 * severity critical; the same list as the guard's STOP_SUPPORT (src/guard/plan.ts), held equal by the test.
 */
export const ALARM_PAUSE_TRIGGERS = {
  "pq-verify-disagreement": "the two post-quantum verifiers disagreed or failed a self-test: a passkey signature check may not be trusted",
  "csprng-failure": "the operating system's random generator failed its health check: keys, nonces and request ids may not be secret",
  "code-transparency-mismatch": "a served script is not the one in the transparency log: the approval page may show the CFO other terms than it signs",
  "key-log-event": "the approval key log raised its alarm: an approval key may have been added or replaced outside the ceremony",
  "injection-campaign": "a canary account was found (critical only then): someone holds data no supplier should, and is trying to be paid with it",
} as const;
export type AlarmTrigger = keyof typeof ALARM_PAUSE_TRIGGERS;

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
 * The pause standing now, or null: armed at most ALARM_PAUSE_MS before `now` (by the audit row's own time, never by a
 * stored expiry) and not lifted. One armed after `now` (a clock ahead) is not counted yet. Reads only.
 */
export function activeAlarmPause(db: DB, now = new Date()): AlarmPause | null {
  if (!has(db)) return null;
  const t = now.getTime();
  const rows = db.prepare("SELECT seq, ts, subject, payload_json FROM audit_log WHERE event = ? AND ts > ? ORDER BY seq DESC").all(ALARM_PAUSE_EVENTS.armed, iso(t - ALARM_PAUSE_MS)) as Row[];
  for (const r of rows) {
    const at = Date.parse(r.ts);
    if (!(at <= t && t < at + ALARM_PAUSE_MS)) continue;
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
  /** ALARM_PAUSES_PER_DAY reached in 24 hours: not armed; the caller alerts and proposes the emergency stop. */
  | { outcome: "limited"; armed_24h: number }
  /** This alarm (or a newer one) was handled already: nothing new. */
  | { outcome: "seen" };

export interface AlarmIn {
  trigger: AlarmTrigger;
  /** The newest event behind the alarm: an alarm is handled once, and only one newer than the last handled arms again. */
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
  const alarmAt = Date.parse(a.alarm_at);
  if (!Number.isFinite(alarmAt)) throw new Error("the alarm has no time");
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
    const armed24h = (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND ts > ? AND ts <= ?").get(ALARM_PAUSE_EVENTS.armed, iso(now.getTime() - ALARM_PAUSE_DAY_MS), now.toISOString()) as { n: number }).n;
    if (armed24h >= ALARM_PAUSES_PER_DAY) {
      audit(db, a.by, ALARM_PAUSE_EVENTS.limited, a.trigger, { ...base, armed_24h: armed24h, limit: ALARM_PAUSES_PER_DAY, next: "alert the owner and propose the emergency stop; nothing paused" }, now);
      return { outcome: "limited", armed_24h: armed24h };
    }
    const id = `ap-${now.toISOString()}`;
    const row = audit(db, a.by, ALARM_PAUSE_EVENTS.armed, id, { ...base, expires_at: iso(now.getTime() + ALARM_PAUSE_MS), lift: "by itself at expires_at, or earlier with the owner's passkey" }, now);
    return { outcome: "armed", pause: pauseOf({ seq: row.seq, ts: row.ts, subject: id, payload_json: row.payload_json }) };
  }).immediate();
}

/**
 * Why a policy change may not lift the pause, or null: only a lift approved with a passkey (whose signature over these
 * exact terms the execution guard verifies, src/policy/signedApproval.ts) lifts it. Asked by the policy-change executors
 * before they begin, and again by liftAlarmPause.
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

/**
 * Purser Cloud's lift (src/engine/host.ts alarmPause "lift"): called by the Worker only after the signed-in owner's fresh
 * passkey assertion (the step-up behind POST /v1/security/guard/{id}/undo, cloud/src/guard.ts; src/guard/undo.ts refuses
 * without one), the same owner confirmation that lifts the guard's other restrictions there. False when that pause no
 * longer stands. Never the CFO's emergency stop.
 */
export function liftAlarmPauseByOwner(db: DB, l: { pause_id: string; by: string }, now = new Date()): boolean {
  const p = activeAlarmPause(db, now);
  if (!p || p.id !== l.pause_id) return false;
  audit(db, "human", ALARM_PAUSE_EVENTS.lifted, p.id, { pause_id: p.id, proposal_id: null, approver: l.by.slice(0, 100), method: "passkey (an owner's fresh assertion in Purser Cloud)", was_until: p.until }, now);
  return true;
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
