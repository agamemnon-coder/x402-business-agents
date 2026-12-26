// Sentinel Guard's pass: detectors, then (optionally) the model's triage, then code's plan through the gate and the
// cap, executed through a port that can only tighten. One pass per run of the Worker's cron or the runner's loop.
//
// The port (GuardPort) is the guard's whole reach. It can hold a payment, pause an agent, freeze a payee, ask for a
// step-up, alert the owners, open an incident, PROPOSE the emergency stop, pause every payment for at most an hour on a
// critical alarm (the alarm pause, src/policy/alarmPause.ts: never the stop, never longer), and log. It has no method that approves,
// pays, releases, lifts, resumes or changes a limit, and no bank credential: an adapter holds none
// (test/sentinel-guard.test.ts reads the interface). Every action, refusal, cap and proposal is logged through it, to
// the audit chain and as a security event. Undoing any of them is a person's, with the passkey (./undo.ts).

import type { Baselines } from "./behaviour.js";
import { runDetectors, type WorkHours } from "./detectors.js";
import { CAPPED, capActions, playbook, proposeFor, stopWorthy, supportFor, TIGHTENING } from "./plan.js";
import { scrubText, triage, type Triage, type TriageAsk } from "./triage.js";
import { atLeast, GUARD_ACTIONS_PER_HOUR, GUARD_MODEL_DEFAULT, SEVERITY_RANK, type GuardSeverity, type GuardAction, type GuardEvent, type GuardFinding, type PlannedAction, type PlannedProposal } from "./types.js";

export type LogKind = "guard.action" | "guard.refused" | "guard.capped" | "guard.proposal" | "guard.undone" | "guard.canary" | "guard.triage" | "guard.alarm_pause";
/** What the alarm pause did for a critical finding (src/policy/alarmPause.ts ArmOutcome); "unavailable": the adapter could not reach it. */
export type PauseOutcome = "armed" | "already_on" | "limited" | "seen" | "unavailable";
export interface GuardLogEntry {
  tenant: string;
  kind: LogKind;
  action: GuardAction | "emergency_stop" | "alarm_pause" | null;
  target: string | null;
  finding: string | null;
  why: string;
  from?: "detector" | "triage" | "person" | "canary";
}

export interface ActionRecord {
  id: string; action: GuardAction; target: string; finding: string; status: "active" | "undone" | "done"; at: string;
  /** When a person undid it. */
  undone_at?: string | null;
  /** The severity the finding had then (absent: a row from before 24 Dec). */
  severity?: GuardSeverity | null;
  /** An alert: how many people or channels it reached (0: nobody, so it is tried again; absent: not known), after how many tries, `at` being the last. */
  told?: number | null;
  tries?: number | null;
  /** An alert: when its message first reached somebody, `at` being the last try (absent: `at`). A day after that the finding is told to everybody again. */
  first_at?: string | null;
  /** An alert that did reach somebody: how many owners' own mail did not go, so that they are tried again (absent, null or 0: none). */
  missed?: number | null;
}
/** What came of a message to the owners: how many people or channels took it, and how many owners whose own mail did not go are tried again. */
export interface AlertResult { told: number; missed?: number }

export interface GuardPort {
  /** This company's actions made, or undone by a person, since `since`, and those that stand (for the cap, so nothing is done twice, and so what a person undid is not done again). */
  recent(tenant: string, since: string): Promise<ActionRecord[]>;
  /**
   * Whether an emergency-stop proposal of the guard's for this company still waits for an owner, or a person said no to
   * proposals that were made on every one of these alarms (event ids): the same alarm is not asked twice, and a "no" never
   * answers one that came later or whose row arrived late (24 Dec).
   */
  proposalWaiting(tenant: string, alarms: readonly string[]): Promise<boolean>;
  holdPayment(tenant: string, proposalId: string, a: PlannedAction): Promise<void>;
  pauseAgent(tenant: string, agent: string, a: PlannedAction): Promise<void>;
  freezePayee(tenant: string, payee: string, a: PlannedAction): Promise<void>;
  requireStepUp(tenant: string, a: PlannedAction): Promise<void>;
  /**
   * One message with every one of these findings (`capped`: how many actions the hourly cap left undone), and a record of
   * each finding with how many people or channels it reached, 0 when nobody, and which owners' own mail did not go: a
   * finding that comes back only for those goes to them alone, unless `a.target` is CAP_ALERT: then nobody was told of the
   * cap yet, so everything goes to everybody, and the records are of that target. A record of that target counts as told
   * only by a message that carried the number (`capped` above 0). Answers that; an adapter that cannot
   * know answers nothing.
   */
  alertOwners(tenant: string, a: PlannedAction, fs: readonly GuardFinding[], o?: { capped: number }): Promise<AlertResult | void>;
  openIncident(tenant: string, a: PlannedAction, f: GuardFinding, t: Triage | null): Promise<void>;
  /** Writes a proposal for the owners; never stops anything. */
  proposeEmergencyStop(tenant: string, p: PlannedProposal): Promise<void>;
  /**
   * The alarm pause (src/policy/alarmPause.ts, X-PLAN-053) for the critical finding `f` that also proposes the stop:
   * every payment paused for at most an hour, the owner told at once. Never the emergency stop, never longer, never past
   * the daily limit ("limited": only the alert and the proposal). It cannot lift or shorten anything.
   */
  pausePayments(tenant: string, f: GuardFinding, p: PlannedProposal): Promise<PauseOutcome>;
  /** The audit chain and a security event, for every entry; answers the entry's id. */
  log(e: GuardLogEntry, now: Date): Promise<string>;
}

export interface PassOptions {
  ask?: TriageAsk | null;
  model?: string;
  perHour?: number;
  /** Whether this company's findings may be triaged this time (the adapter's throttle, and the company's own say over Claude); default yes. */
  mayTriage?: (tenant: string, findings: readonly GuardFinding[]) => Promise<boolean>;
  /** A company's working hours, when its adapter knows them (the off-hours detector runs only then). */
  workHours?: (tenant: string) => WorkHours | null;
  /** When a company started: its first week is judged calmly (./detectors.ts FIRST_WEEK_MS). */
  startedAt?: (tenant: string) => string | null;
  /** How a company's people, keys and agents normally act (./behaviour.ts); absent: that detector stays dormant. */
  baselines?: (tenant: string) => Baselines | null;
  /** The CFO's limit to pay alone, in euros (./detectors.ts agentDrift); absent: the rule on climbing amounts stays dormant. */
  aloneEur?: (tenant: string) => number | null;
}

export interface TenantResult {
  tenant: string;
  findings: GuardFinding[];
  triage: Triage;
  done: PlannedAction[];
  skipped: PlannedAction[];
  capped: PlannedAction[];
  refused: { action: PlannedAction; why: string }[];
  proposals: PlannedProposal[];
  /** What the alarm pause did this pass (null: no finding that proposes the stop). */
  pause: PauseOutcome | null;
}

export interface PassReport { at: string; tenants: TenantResult[]; synthetic: GuardFinding[]; note: string | null }

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** The guard log's words for each alarm-pause outcome. */
const PAUSE_WORDS: Readonly<Record<PauseOutcome, string>> = {
  armed: "every payment paused automatically for at most one hour; the owner is told; lifted early only with the owner's passkey",
  already_on: "a pause stands already: not extended",
  limited: "the automatic pause's daily limit is reached: nothing paused; the owner is alerted and the emergency stop proposed",
  seen: "this alarm was handled already",
  unavailable: "the alarm pause could not be reached: the emergency stop is proposed all the same",
};
/** An alert's target when it says the hourly cap was reached (once a day), beside the findings in it. */
export const CAP_ALERT = "cap";
/** After a message that reached nobody, or missed an owner: about five minutes, then twice as long each time, at most four hours. */
const RETRY_FIRST_MS = 4 * 60_000, RETRY_MAX_MS = 4 * HOUR;
/** Whether an alert's message is of the last day, counted from when it first reached somebody: a later try for a missed owner does not make it newer. */
export const ofTheLastDay = (r: Pick<ActionRecord, "at" | "first_at">, now: Date): boolean => Date.parse(r.first_at ?? r.at) > now.getTime() - DAY;
/** Whether the alerts of the last day that match still have to be told: none was sent, or each reached nobody (or, with `missedToo`, missed an owner), and it is time again. */
function untold(recent: readonly ActionRecord[], now: Date, match: (r: ActionRecord) => boolean, missedToo = true): boolean {
  const rows = recent.filter((r) => r.action === "alert_owners" && ofTheLastDay(r, now) && match(r));
  return rows.every((r) => (r.told === 0 || (missedToo && (r.missed ?? 0) > 0)) && now.getTime() - Date.parse(r.at) >= Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (Math.max(1, r.tries ?? 1) - 1)));
}
/** An alert about this finding, when it was at least as severe as now: one told at medium does not answer for high. */
const about = (f: GuardFinding) => (r: ActionRecord) => r.finding === f.id.slice(0, 200) && atLeast(r.severity ?? f.severity, f.severity);
/** Incidents are opened again for the same finding after a day; a restriction stays until a person undoes it. */
const sameAs = (r: ActionRecord, a: PlannedAction, now: Date) =>
  r.action === a.action && r.target === a.target && (TIGHTENING.has(a.action) && a.action !== "open_incident" ? r.status === "active" : r.finding === a.finding && Date.parse(r.at) > now.getTime() - DAY);

/** What the target of each restriction is on an event, to find the newest evidence about it. */
const ABOUT: Partial<Record<GuardAction, (e: GuardEvent) => string | null>> = { freeze_payee: (e) => e.payee, hold_payment: (e) => e.proposal, pause_agent: (e) => e.agent };

/**
 * The action as it may be done now, or null when a person undid it and nothing new happened (22 Dec: an undone freeze
 * came back every five minutes for a day from the same finding). A person's undo answers all the evidence there was: the
 * same finding asks again only with an event about this target after the undo; another finding also with one after the
 * undone action, which that action did not answer. The action then names the finding with the new evidence.
 */
function afterUndo(a: PlannedAction, undone: readonly ActionRecord[], findings: readonly GuardFinding[], events: ReadonlyMap<string, GuardEvent>): PlannedAction | null {
  if (!undone.length) return a;
  const about = ABOUT[a.action];
  const newestAbout = (f: GuardFinding): string => {
    // More evidence than the finding lists: its own newest event, which can only make it look newer.
    if (!about || f.count > f.evidence.length) return f.at;
    const at = f.evidence.map((id) => events.get(id)).filter((e): e is GuardEvent => !!e && about(e) === a.target).map((e) => e.at);
    return at.length ? at.reduce((x, y) => (y > x ? y : x)) : f.at;
  };
  const isNew = (f: GuardFinding) => { const at = newestAbout(f); return undone.every((r) => !r.undone_at || at > r.undone_at || (f.id.slice(0, 200) !== r.finding && at > r.at)); };
  const own = findings.filter((f) => supportFor(a.action, a.target, a.tenant, [f]) && isNew(f));
  const f = own.find((x) => x.id === a.finding) ?? own[0];
  return f ? { ...a, finding: f.id, why: f.id === a.finding ? a.why : f.summary } : null;
}

async function act(port: GuardPort, planned: PlannedAction, f: GuardFinding, t: Triage | null): Promise<void> {
  const a = { ...planned, severity: f.severity, ...(f.since ? { since: f.since } : {}) };
  switch (a.action) {
    case "hold_payment": return port.holdPayment(a.tenant, a.target, a);
    case "pause_agent": return port.pauseAgent(a.tenant, a.target, a);
    case "freeze_payee": return port.freezePayee(a.tenant, a.target, a);
    case "require_step_up": return port.requireStepUp(a.tenant, a);
    // Told together, after everything else was done: the pass below.
    case "alert_owners": return;
    case "open_incident": return port.openIncident(a.tenant, a, f, t);
  }
}

/** One pass over these events. Each company apart: its findings, its triage, its plan, its cap. */
export async function guardPass(port: GuardPort, events: readonly GuardEvent[], now: Date, o: PassOptions = {}): Promise<PassReport> {
  const all = runDetectors(events, now, { ...(o.workHours ? { workHours: o.workHours } : {}), ...(o.startedAt ? { startedAt: o.startedAt } : {}), ...(o.baselines ? { baselines: o.baselines } : {}), ...(o.aloneEur ? { aloneEur: o.aloneEur } : {}) });
  const synthetic = all.filter((f) => f.synthetic);
  const tenants = [...new Set(all.filter((f) => !f.synthetic).map((f) => f.tenant))].sort();
  const out: TenantResult[] = [];
  for (const tenant of tenants) {
    const findings = all.filter((f) => f.tenant === tenant && !f.synthetic);
    const may = o.mayTriage ? await o.mayTriage(tenant, findings) : true;
    const t = may ? await triage(tenant, findings, o.ask ?? null, o.model ?? GUARD_MODEL_DEFAULT) : { source: "none" as const, model: null, summary: "", incidents: [], accepted: [], dropped: [], note: "triage not due for this company (unchanged findings, its hourly limit, or Claude turned off by the company)" };
    if (t.source === "claude") await port.log({ tenant, kind: "guard.triage", action: null, target: null, finding: null, why: `triage by ${t.model ?? "Claude"}: ${t.incidents.length} incident(s), ${t.accepted.length} suggestion(s) supported, ${t.dropped.length} dropped`, from: "triage" }, now);
    for (const d of t.dropped) await port.log({ tenant, kind: "guard.refused", action: null, target: scrubText(d.target.slice(0, 120)), finding: scrubText(d.finding_id.slice(0, 200)), why: `model suggested ${d.action.slice(0, 40)}: ${d.why}`, from: "triage" }, now);

    // Code's playbook first, then what the model suggested and the gate kept, once each.
    const planned: PlannedAction[] = [];
    planned.push(...playbook(findings).filter((a) => a.action !== "alert_owners"));
    for (const a of t.accepted) if (a.action !== "alert_owners" && !planned.some((p) => p.action === a.action && p.target === a.target)) planned.push(a);
    const dayAgo = new Date(now.getTime() - DAY).toISOString();
    let recent = await port.recent(tenant, dayAgo);
    const byId = new Map(events.filter((e) => e.tenant === tenant).map((e) => [e.id, e]));
    const fresh: PlannedAction[] = [], skipped: PlannedAction[] = [];
    for (const a of planned) {
      const undone = recent.filter((r) => r.status === "undone" && r.action === a.action && r.target === a.target);
      const again = recent.some((r) => sameAs(r, a, now)) ? null : afterUndo(a, undone, findings, byId);
      if (again) fresh.push(again); else skipped.push(a);
    }
    const thisHour = (counts: (r: ActionRecord) => boolean) => recent.filter((r) => counts(r) && Date.parse(r.at) > now.getTime() - HOUR).length;
    // In the plan's order, what the model suggested among it: what waits for money before what does not.
    const { run: allowed, capped } = capActions([...fresh.filter((a) => !a.spare), ...fresh.filter((a) => a.spare)], thisHour((r) => CAPPED.has(r.action)), o.perHour ?? GUARD_ACTIONS_PER_HOUR, thisHour((r) => r.action === "open_incident"));
    const notStopped = capped.filter((a) => CAPPED.has(a.action));
    const run = allowed.filter((a) => a.action !== "alert_owners");
    for (const a of capped) await port.log({ tenant, kind: "guard.capped", action: a.action, target: a.target, finding: a.finding, why: `hourly cap reached: ${a.why}`, from: a.from }, now);

    const done: PlannedAction[] = [], refused: TenantResult["refused"] = [];
    for (const a of run) {
      // The gate again, right before the action: a finding of this company, of a matching kind and severity, names it.
      const f = supportFor(a.action, a.target, tenant, findings, a.finding);
      if (!f || a.tenant !== tenant) {
        const why = "no supporting detector finding at execution";
        refused.push({ action: a, why });
        await port.log({ tenant, kind: "guard.refused", action: a.action, target: a.target, finding: a.finding, why, from: a.from }, now);
        continue;
      }
      try { await act(port, a, f, t); } catch (e) {
        const why = `could not be done: ${e instanceof Error ? e.message.slice(0, 160) : "error"}`;
        refused.push({ action: a, why });
        await port.log({ tenant, kind: "guard.refused", action: a.action, target: a.target, finding: f.id, why, from: a.from }, now);
        continue;
      }
      await port.log({ tenant, kind: "guard.action", action: a.action, target: a.target, finding: f.id, why: a.why, from: a.from }, now);
      done.push(a);
    }

    const proposals: PlannedProposal[] = [];
    let pause: PauseOutcome | null = null;
    for (const p of proposeFor(findings)) {
      // The alarm pause first (X-PLAN-053): every payment paused for at most an hour and the owner told, on the newest of
      // the findings that propose the stop (an alarm newer than the last pause arms again, the same one never does). The
      // stop itself stays a proposal below, for an owner's passkey; past the pause's daily limit only it and the alert remain.
      const when = (f: GuardFinding) => f.alarm_at ?? f.at;
      const alarm = findings.filter(stopWorthy).sort((a, b) => (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0))[0]!;
      try { pause = await port.pausePayments(tenant, alarm, p); } catch { pause = "unavailable"; }
      if (pause !== "seen") await port.log({ tenant, kind: "guard.alarm_pause", action: "alarm_pause", target: tenant, finding: alarm.id, why: PAUSE_WORDS[pause], from: "detector" }, now);
      if (await port.proposalWaiting(tenant, p.alarms)) continue;
      await port.proposeEmergencyStop(tenant, p);
      await port.log({ tenant, kind: "guard.proposal", action: "emergency_stop", target: tenant, finding: p.finding, why: p.why, from: "detector" }, now);
      proposals.push(p);
    }

    // The owners last (24 Dec), so the message says what is stopped now: one message with every finding not told yet, told
    // while it was less severe, or whose message reached nobody or missed an owner. A pause tells its own finding (the port records it).
    if (pause === "armed" || pause === "limited") recent = await port.recent(tenant, dayAgo);
    // The cap is told to everybody once a day; an owner that message missed is tried again with its finding. The finding
    // behind it (high or critical: ./plan.ts) is always in that message, or one with medium findings alone would carry the
    // number and go past the owners' own addresses.
    const cap = notStopped.length > 0 && untold(recent, now, (r) => r.target === CAP_ALERT, false);
    const due = findings.filter((f) => (supportFor("alert_owners", tenant, tenant, findings, f.id) && untold(recent, now, about(f))) || (cap && f.id === notStopped[0]!.finding))
      .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.id < b.id ? -1 : 1));
    if (due.length) {
      const top = due[0]!;
      const a: PlannedAction = { action: "alert_owners", tenant, target: cap ? CAP_ALERT : tenant, finding: top.id, why: due.map((f) => f.summary).join("; ").slice(0, 400), severity: top.severity, ...(top.since ? { since: top.since } : {}), from: "detector" };
      let told: AlertResult | void = undefined, failed: string | null = null;
      try { told = await port.alertOwners(tenant, a, due, { capped: notStopped.length }); } catch (e) { failed = `could not be done: ${e instanceof Error ? e.message.slice(0, 160) : "error"}`; }
      if (failed) { refused.push({ action: a, why: failed }); await port.log({ tenant, kind: "guard.refused", action: a.action, target: a.target, finding: top.id, why: failed, from: a.from }, now); }
      else {
        const missed = told?.missed ?? 0;
        const result = !told ? "" : told.told ? `told ${told.told} (people or channels)${missed ? `, ${missed} owner${missed === 1 ? "" : "s"} missed and tried again later,` : ""} of ` : missed ? "the owners missed before were not reached, tried again later, with " : "reached nobody, tried again later, with ";
        await port.log({ tenant, kind: "guard.action", action: a.action, target: a.target, finding: top.id, why: `${result}${due.length} finding(s): ${a.why}`, from: a.from }, now);
        done.push(a);
      }
    }
    out.push({ tenant, findings, triage: t, done, skipped, capped, refused, proposals, pause });
  }
  return { at: now.toISOString(), tenants: out, synthetic, note: o.ask ? null : "no API key: detectors alone, no triage" };
}
