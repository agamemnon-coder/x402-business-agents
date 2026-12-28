// Sentinel Guard on the runner: its events from the company's audit log, its restrictions as CFO policy settings
// (src/policy/guardHold.ts: guard.hold.*, guard.pause.*, guard.freeze.*, switched ON here, OFF only by a policy change the
// CFO approves with the passkey), its log in the audit chain (actor purser-guard), and the emergency stop PROPOSED as an
// ordinary policy change that waits for the CFO's passkey like any other; the alarm pause armed for at most an hour on the
// same critical findings, the owner told at once (src/policy/alarmPause.ts, src/ops/alarmNotice.ts). The model is reached through the
// repository's agent loop (src/agents/loop.ts), handed in by the caller with its client: no new client here.
//
// It holds no bank credential: it imports nothing that reaches a rail, and calls no executor (test/sentinel-guard.test.ts).

import type { AgentRun, AgentSpec, AgentTool } from "../agents/loop.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { proposePolicyChange } from "../executors/policyChange.js";
import { STOP_KEY } from "../policy/emergencyStop.js";
import { guardKeys, isGuardKey } from "../policy/guardHold.js";
import { frozen } from "../policy/rules.js";
import { canaryDue, canaryMissed, runCanary, type CanaryResult } from "./canary.js";
import { AUDIT_EVENTS, BASELINE_DAYS, makeBaselines, type ActIn, type Baselines } from "./behaviour.js";
import { auditRowEvents, type AuditRowIn } from "./events.js";
import { parseWorkHours, WORK_HOURS_SETTING } from "./detectors.js";
import { allAnswered } from "./plan.js";
import { readGuardRecords } from "./records.js";
import { onRandomnessFailure } from "../crypto/random.js";
import { onPqDisagreement } from "../crypto/pqVerify.js";
import { CAP_ALERT, guardPass, type ActionRecord, type GuardLogEntry, type GuardPort, type PassReport } from "./guard.js";
import { guardModel, TRIAGE_TOOL, TriageAnswer, type TriageAsk } from "./triage.js";
import { atLeast, GUARD_ACTIONS_PER_HOUR, toGuardEvent, type GuardAction, type GuardEvent } from "./types.js";
import type { PauseOutcome } from "./guard.js";
import { ALARM_PAUSE_TRIGGERS, armAlarmPause, recordAlarmPauseExpiries, type AlarmIn, type AlarmTrigger } from "../policy/alarmPause.js";
import { alarmPauseNotice, notifyOwner, type OwnerNotify } from "../ops/alarmNotice.js";

/** The runner is one company; its guard calls it this. */
export const RUNNER_TENANT = "t_runner";
/** How often the runner's loop runs a pass (src/cli/autopilot.ts). */
export const GUARD_EVERY_MS = 5 * 60_000;
/** How far back each pass reads the audit log. */
export const RUNNER_WINDOW_HOURS = 24;

const TABLES = [
  "CREATE TABLE IF NOT EXISTS guard_actions (id TEXT PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, finding TEXT NOT NULL, setting TEXT, why TEXT NOT NULL, origin TEXT NOT NULL, severity TEXT, told INTEGER, tries INTEGER, alarms TEXT)",
  "CREATE TABLE IF NOT EXISTS guard_incidents (id TEXT PRIMARY KEY, at TEXT NOT NULL, finding TEXT NOT NULL, title TEXT NOT NULL, explanation TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS guard_canaries (at TEXT PRIMARY KEY, detected INTEGER NOT NULL, note TEXT NOT NULL)",
];
export function guardTables(db: DB): void {
  for (const s of TABLES) db.prepare(s).run();
  // A ledger from before 24 Dec has the table without these.
  const has = new Set((db.prepare("PRAGMA table_info(guard_actions)").all() as { name: string }[]).map((c) => c.name));
  for (const c of ["severity TEXT", "told INTEGER", "tries INTEGER", "alarms TEXT"]) if (!has.has(c.split(" ")[0]!)) db.exec(`ALTER TABLE guard_actions ADD COLUMN ${c}`);
}

/** The audit log's rows of the window, as guard events: only typed fields, nothing of a payload's free text (./events.ts). */
export function runnerEvents(db: DB, now: Date, hours = RUNNER_WINDOW_HOURS, tenant = RUNNER_TENANT): GuardEvent[] {
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const rows = db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE ts >= ? ORDER BY seq").all(since) as AuditRowIn[];
  return withAmounts(db, rows.flatMap((r) => auditRowEvents(tenant, r)));
}

/** What a passkey approved, in euros: the amount stands in the row of the payment, not in that of the signature. */
function withAmounts(db: DB, es: GuardEvent[]): GuardEvent[] {
  const need = es.filter((e) => e.act === "approve" && e.proposal && e.eur === undefined), ids = new Set(need.map((e) => e.proposal!)), of = new Map<string, number>();
  // One look through the payments, however many were approved.
  if (ids.size) for (const r of db.prepare("SELECT subject, json_extract(payload_json, '$.eur') AS eur FROM audit_log WHERE event = 'proposal.created' ORDER BY seq").iterate() as IterableIterator<{ subject: string; eur: unknown }>) {
    if (ids.has(r.subject) && !of.has(r.subject)) of.set(r.subject, Number(r.eur ?? NaN));
  }
  for (const e of need) { const eur = of.get(e.proposal!); if (eur !== undefined && eur >= 0) e.eur = eur; }
  return es;
}

const usual = new WeakMap<DB, { at: number; of: Baselines }>();
/**
 * How this company's agents and approving passkeys normally act (./behaviour.ts), from the ledger's own rows of
 * BASELINE_DAYS days without the newest day. Counted once a day and kept in memory only: nothing of it is written.
 */
export function runnerBaselines(db: DB, now: Date): Baselines {
  const kept = usual.get(db);
  if (kept && now.getTime() - kept.at < 86_400_000 && now.getTime() >= kept.at) return kept.of;
  const since = new Date(now.getTime() - (BASELINE_DAYS + 1) * 86_400_000).toISOString(), until = new Date(now.getTime() - 86_400_000).toISOString();
  const rows = db.prepare(`SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE event IN (${AUDIT_EVENTS.map(() => "?").join(", ")}) AND ts >= ? AND ts < ? ORDER BY seq DESC LIMIT 20000`).all(...AUDIT_EVENTS, since, until) as unknown as AuditRowIn[];
  const of = makeBaselines(withAmounts(db, rows.flatMap((r) => auditRowEvents(RUNNER_TENANT, r))).flatMap((e): ActIn[] => (e.who && e.act ? [{ who: e.who, act: e.act, at: e.at, eur: e.eur ?? null }] : [])));
  usual.set(db, { at: now.getTime(), of });
  return of;
}

function setOn(db: DB, key: string, now: Date): void {
  if (!isGuardKey(key)) throw new Error(`not a guard restriction: ${key.slice(0, 80)}`);
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?) ON CONFLICT(key) DO UPDATE SET value = 'on', updated_at = excluded.updated_at").run(key, now.toISOString());
}

const settingOf = (action: GuardAction, target: string): string | null =>
  action === "hold_payment" ? guardKeys.hold(target) : action === "pause_agent" ? guardKeys.pause(target) : action === "freeze_payee" ? guardKeys.freeze(target) : action === "require_step_up" ? guardKeys.stepUp : null;

/**
 * Arms the alarm pause for one critical alarm and tells the owner at once: the pause armed, or not armed for the daily
 * limit (then the emergency stop is proposed by the guard). Audited either way (src/policy/alarmPause.ts, src/ops/alarmNotice.ts).
 */
export async function armAndNotify(db: DB, a: AlarmIn, now: Date, notify?: OwnerNotify): Promise<PauseOutcome> {
  return (await arm(db, a, now, notify)).outcome;
}
/** The same, with how many of the owner's channels took the notice (null: none is set, or there was no notice). */
async function arm(db: DB, a: AlarmIn, now: Date, notify?: OwnerNotify): Promise<{ outcome: PauseOutcome; told: number | null }> {
  const r = armAlarmPause(db, a, now);
  const n = r.outcome === "armed" ? await notifyOwner(db, notify, alarmPauseNotice({ what: "armed", pause: r.pause }), r.pause.id, now)
    : r.outcome === "limited" ? await notifyOwner(db, notify, alarmPauseNotice({ what: "limited", trigger: a.trigger, reason: a.reason, armed_24h: r.armed_24h, window_ends: r.window_ends }), a.trigger, now) : null;
  return { outcome: r.outcome, told: n && notify ? n.filter((d) => d.ok).length : null };
}

/** Records the pauses that ended by itself since the last look, and tells the owner payments may run again. */
export async function settleAlarmPauses(db: DB, now: Date, notify?: OwnerNotify): Promise<number> {
  const ended = recordAlarmPauseExpiries(db, now);
  for (const p of ended) await notifyOwner(db, notify, alarmPauseNotice({ what: "expired", pause: p }), p.id, now);
  return ended.length;
}

/**
 * The runner's port: tighten-only, logged in the audit chain. `alert` tells the owners (the CLI's webhook, or nothing);
 * `notify` tells the owner about the alarm pause through their alert channels (src/ops/alarmNotice.ts ownerChannels).
 */
export function runnerPort(db: DB, o: { now: () => Date; alert?: (title: string, why: string) => Promise<void>; notify?: OwnerNotify } = { now: () => new Date() }): GuardPort {
  guardTables(db);
  let n = 0;
  const record = (a: { action: GuardAction; target: string; finding: string; why: string; from: string; severity?: string | undefined }, told: number | null = null) => {
    const now = o.now();
    const id = `ga_${now.getTime().toString(36)}_${(n++).toString(36)}`;
    db.prepare("INSERT INTO guard_actions (id, at, action, target, finding, setting, why, origin, severity, told, tries) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)").run(id, now.toISOString(), a.action, a.target, a.finding, settingOf(a.action, a.target), a.why.slice(0, 500), a.from, a.severity ?? null, told);
  };
  const restrict = async (action: GuardAction, target: string, a: { finding: string; why: string; from: string; severity?: string | undefined }) => {
    setOn(db, settingOf(action, target)!, o.now());
    record({ action, target, finding: a.finding, why: a.why, from: a.from, severity: a.severity });
  };
  return {
    async recent(_tenant, since) {
      const rows = db.prepare("SELECT a.id, a.at, a.action, a.target, a.finding, a.setting, a.severity, a.told, a.tries FROM guard_actions a LEFT JOIN settings s ON s.key = a.setting WHERE a.at >= ? OR s.value = 'on' OR s.updated_at >= ? ORDER BY a.at").all(since, since) as { id: string; at: string; action: GuardAction; target: string; finding: string; setting: string | null; severity: ActionRecord["severity"] & string | null; told: number | null; tries: number | null }[];
      return rows.map((r): ActionRecord => {
        const s = r.setting ? db.prepare("SELECT value, updated_at FROM settings WHERE key = ?").get(r.setting) as { value: string; updated_at: string } | undefined : undefined, on = s?.value === "on";
        // Off again: the CFO's signed policy change lifted it, when the setting was written last.
        return { ...(r.setting && !on ? { undone_at: s?.updated_at ?? null } : {}), id: r.id, action: r.action, target: r.target, finding: r.finding, at: r.at, status: r.setting ? (on ? "active" : "undone") : "done", severity: r.severity, told: r.told, tries: r.tries };
      });
    },
    async proposalWaiting(_tenant, alarms) {
      if (db.prepare("SELECT 1 FROM proposals WHERE kind = 'policy_change' AND created_by = 'purser-guard' AND status = 'PENDING_APPROVAL'").get()) return true;
      const answered = db.prepare("SELECT g.alarms FROM guard_actions g WHERE g.action = 'emergency_stop' AND EXISTS (SELECT 1 FROM audit_log a WHERE a.event = 'proposal.rejected' AND a.subject = g.target) ORDER BY g.at DESC LIMIT 100").all() as { alarms: string | null }[];
      return allAnswered(alarms, answered.map((r) => r.alarms));
    },
    holdPayment: (_t, id, a) => restrict("hold_payment", id, a),
    pauseAgent: (_t, agent, a) => restrict("pause_agent", agent, a),
    freezePayee: (_t, payee, a) => restrict("freeze_payee", payee, a),
    requireStepUp: (_t, a) => restrict("require_step_up", a.target, a),
    async alertOwners(_t, a, fs, extra) {
      const now = o.now(), title = `Sentinel Guard: ${fs.map((f) => `${f.kind} (${f.severity})`).join(", ")}`.slice(0, 250);
      // How many channels took it: the CLI's webhook, and for a high or critical finding the owner's own channels. With
      // neither set nobody can be told: not known, as before 24 Dec, so it is not tried again and again.
      const to: Promise<number>[] = [], why = `${a.why}${extra?.capped ? `. The guard stops at most ${GUARD_ACTIONS_PER_HOUR} things an hour by itself: ${extra.capped} more were not stopped` : ""}`;
      if (o.alert) to.push(o.alert(title, why).then(() => 1));
      if (o.notify && fs.some((f) => atLeast(f.severity, "high"))) {
        to.push(o.notify({ key: `guard:${a.finding.slice(0, 120)}:${now.toISOString()}`, kind: "alert", subject: `Purser: ${title}`, text: why }, now).then((ds) => ds.filter((d) => d.ok).length));
      }
      const got = await Promise.all(to.map((p) => p.catch(() => 0))), told = got.length ? got.reduce((x, y) => x + y, 0) : null;
      for (const f of fs) {
        // The same row only for another try of the last day; an older one is another alarm, a cap nobody read yet has a row
        // of its own, and only a message with the number answers that row.
        const again = db.prepare("UPDATE guard_actions SET told = ?, tries = tries + 1, at = ?, severity = ? WHERE action = 'alert_owners' AND finding = ? AND told = 0 AND at > ? AND CASE WHEN target = ? THEN ? ELSE ? END")
          .run(told, now.toISOString(), f.severity, f.id.slice(0, 200), new Date(now.getTime() - 86_400_000).toISOString(), CAP_ALERT, extra?.capped ? 1 : 0, a.target === CAP_ALERT ? 0 : 1);
        if (!again.changes) record({ action: "alert_owners", target: a.target, finding: f.id.slice(0, 200), why: f.summary, from: a.from, severity: f.severity }, told);
        audit(db, "purser-guard", "guard.alert", f.id.slice(0, 200), { severity: f.severity, kind: f.kind, why: f.summary.slice(0, 300), told }, now);
      }
      return told === null ? undefined : { told };
    },
    async openIncident(_t, a, f, t) {
      record({ action: "open_incident", target: a.target, finding: a.finding, why: a.why, from: a.from });
      const inc = t?.incidents.find((i) => i.finding_ids.includes(f.id));
      db.prepare("INSERT OR IGNORE INTO guard_incidents (id, at, finding, title, explanation) VALUES (?, ?, ?, ?, ?)").run(`gi_${f.id}`.slice(0, 200), o.now().toISOString(), f.id, inc?.title ?? f.summary.slice(0, 160), inc?.explanation ?? f.summary);
    },
    async proposeEmergencyStop(_t, p) {
      // A proposal, never the stop: the CFO approves it with the passkey over its exact terms, or nothing changes.
      if (frozen(db)) return;
      const made = proposePolicyChange(db, { changes: [{ key: STOP_KEY, to: "on" }], reason: `Sentinel Guard proposes the emergency stop: ${p.why.slice(0, 300)}` }, "purser-guard", o.now());
      // What it was made on, so that a "no" answers these alarms and no other (proposalWaiting).
      db.prepare("INSERT INTO guard_actions (id, at, action, target, finding, setting, why, origin, alarms) VALUES (?, ?, 'emergency_stop', ?, ?, NULL, ?, 'detector', ?)").run(`gp_${made.proposal_id}`, o.now().toISOString(), made.proposal_id, p.finding, p.why.slice(0, 500), JSON.stringify(p.alarms));
    },
    async pausePayments(_t, f) {
      // The alarm pause (src/policy/alarmPause.ts): at most an hour, never the stop; the owner told at once.
      if (!Object.hasOwn(ALARM_PAUSE_TRIGGERS, f.kind)) return "unavailable";
      const r = await arm(db, { trigger: f.kind as AlarmTrigger, alarm_at: f.alarm_at ?? f.at, finding: f.id, reason: `Sentinel Guard: ${f.summary}`, by: "purser-guard" }, o.now(), o.notify);
      // That notice told the finding too; when no channel took it the pass tells it again (./guard.ts untold).
      if (r.told !== null) record({ action: "alert_owners", target: "alarm_pause", finding: f.id.slice(0, 200), why: f.summary, from: "detector", severity: f.severity }, r.told);
      return r.outcome;
    },
    async log(e: GuardLogEntry, now: Date) {
      const row = audit(db, "purser-guard", e.kind, (e.target ?? e.tenant).slice(0, 200), { action: e.action, finding: e.finding, why: e.why.slice(0, 500), from: e.from ?? null }, now);
      return String(row.seq);
    },
  };
}

/** The triage through the repository's agent loop: agent purser-guard, its one tool submit_triage, which changes nothing. */
export function loopAsk(run: (spec: AgentSpec) => Promise<AgentRun>): TriageAsk {
  return async (req) => {
    let answer: unknown = null;
    const tool: AgentTool<typeof TriageAnswer> = {
      name: TRIAGE_TOOL, description: req.tool.description, input: TriageAnswer,
      run: async (a) => { answer = a; return { text: "Triage received. Nothing was changed.", final: true }; },
    };
    const r = await run({
      agent: "purser-guard", task: `purser.guard.triage.${Date.now()}`, model: req.model, system: req.system, prompt: req.prompt,
      tools: [tool as AgentTool<never>], maxTurns: 2, maxTokens: req.maxTokens, effort: "medium", runCapMicros: 400_000, timeoutMs: 120_000,
      unfinished: () => (answer ? null : `Hand the triage over with ${TRIAGE_TOOL}.`),
    });
    return { model: r.model, input: answer, ...(r.note ? { note: r.note } : {}) };
  };
}

export interface RunnerPassResult { report: PassReport; canary: CanaryResult | null; drift: { missed: boolean; why: string } }

/** One pass on the runner: the canary when due, the drift check, then the guard over the audit log's window. */
export async function runnerGuardPass(db: DB, o: { now?: Date; run?: ((spec: AgentSpec) => Promise<AgentRun>) | null; modelSetting?: string; alert?: (title: string, why: string) => Promise<void>; notify?: OwnerNotify; recordsPath?: string; /** The CFO's limit to pay alone now, in euros (src/policy/aloneLimit.ts): the caller reads it, the guard imports no policy that pays. */ aloneEur?: number | null } = {}): Promise<RunnerPassResult> {
  const now = o.now ?? new Date();
  guardTables(db);
  const port = runnerPort(db, { now: () => now, ...(o.alert ? { alert: o.alert } : {}), ...(o.notify ? { notify: o.notify } : {}) });
  // A pause that ended by itself since the last pass: its end into the audit log, and the owner told.
  await settleAlarmPauses(db, now, o.notify);
  let canary: CanaryResult | null = null;
  const last = (db.prepare("SELECT at FROM guard_canaries ORDER BY at DESC LIMIT 1").get() as { at: string } | undefined)?.at ?? null;
  if (canaryDue(last, now)) {
    canary = runCanary(now);
    db.prepare("INSERT OR REPLACE INTO guard_canaries (at, detected, note) VALUES (?, ?, ?)").run(canary.at, canary.detected ? 1 : 0, canary.note);
    await port.log({ tenant: RUNNER_TENANT, kind: "guard.canary", action: null, target: "canary", finding: null, why: canary.note, from: "canary" }, now);
  }
  const history = (db.prepare("SELECT at, detected FROM guard_canaries ORDER BY at").all() as { at: string; detected: number }[]).map((h) => ({ at: h.at, detected: h.detected === 1 }));
  const drift = canaryMissed(history, now);
  // The drift is an event of its own (sentinel.drift_alarm), so the next pass's sentinel-drift detector sees it too.
  if (drift.missed) audit(db, "purser-guard", "sentinel.drift_alarm", "guard-canary", { severity: "high", why: drift.why }, now);
  const m = guardModel(o.modelSetting ?? process.env.GUARD_MODEL, now);
  const records = readGuardRecords(RUNNER_TENANT, new Date(now.getTime() - RUNNER_WINDOW_HOURS * 3_600_000), o.recordsPath);
  const report = await guardPass(port, runnerEvents(db, now).concat(records, drift.missed ? [toGuardEvent({ id: `drift:${now.getTime()}`, tenant: RUNNER_TENANT, at: now.toISOString(), source: "record", kind: "sentinel.drift_alarm", severity: "high" })!] : []), now, { ask: o.run ? loopAsk(o.run) : null, model: m.model, baselines: () => runnerBaselines(db, now), aloneEur: () => o.aloneEur ?? null, startedAt: () => (db.prepare("SELECT ts FROM audit_log ORDER BY seq LIMIT 1").get() as { ts: string } | undefined)?.ts ?? null, workHours: () => parseWorkHours((db.prepare("SELECT value FROM settings WHERE key = ?").get(WORK_HOURS_SETTING) as { value: string } | undefined)?.value) });
  if (m.note) report.note = [report.note, m.note].filter(Boolean).join("; ");
  return { report, canary, drift };
}

/**
 * The process-wide alarms into this ledger's audit log, where the guard's detectors read them: a failed CSPRNG health
 * check (csprng.health_failed) and a disagreement or failed self-test of the two ML-DSA verifiers
 * (pq.verify_disagreement, pq.self_test_failed). Codes and algorithm names only. Returns the unsubscribe.
 *
 * Each is also a critical alarm that pauses every payment at once (src/policy/alarmPause.ts), without waiting for the
 * guard's next pass, which then finds the same alarm handled; the owner is told through `notify`.
 */
export function wireGuardSignals(db: DB, o: { notify?: OwnerNotify } = {}): () => void {
  const pause = (trigger: AlarmTrigger, at: Date, reason: string) => {
    armAndNotify(db, { trigger, alarm_at: at.toISOString(), finding: null, reason, by: "system" }, at, o.notify).catch(() => undefined);
  };
  const offRandom = onRandomnessFailure((e) => {
    const at = new Date(e.at);
    audit(db, "system", e.event, null, { code: e.code }, at);
    pause("csprng-failure", at, `the operating system's random generator failed its health check (${e.event})`);
  });
  const offPq = onPqDisagreement((e) => {
    const at = new Date(e.at);
    audit(db, "system", e.event, null, { code: e.event, alg: e.alg, where: e.where.slice(0, 40) }, at);
    pause("pq-verify-disagreement", at, `the post-quantum verifiers disagreed or failed a self-test (${e.event}, ${e.alg})`);
  });
  return () => { offRandom(); offPq(); };
}
