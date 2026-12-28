// What Sentinel Guard does about its findings: code's playbook, the gate every action passes, and the hourly cap.
//
//   - SUPPORT says, for each action, which detector kinds at which severity can support it, and what it may target.
//     supportFor() is the gate: an action runs only when a deterministic finding of THIS company, of a matching kind and
//     severity, names its target. The model's word is never enough (./triage.ts can only rank, explain and suggest;
//     a suggestion without support is dropped and logged).
//   - The emergency stop is not an action: proposeFor() may only PROPOSE it to the owners, who confirm with the passkey.
//     The same findings (stopWorthy) arm the alarm pause, at most an hour and three times a day (src/policy/alarmPause.ts).
//   - capActions() keeps a company's holds, pauses and freezes under GUARD_ACTIONS_PER_HOUR; past it only alerts go out,
//     so an attacker cannot use the guard to freeze a company one payment at a time. Nor can they use that hour up (24 Dec):
//     the asked Face ID check is outside it (one for a company), incidents have an hour of their own, and what stops no
//     money that is asked for now (`spare`) gets at most half.

import { atLeast, GUARD_ACTIONS_PER_HOUR, SEVERITY_RANK, type FindingKind, type GuardAction, type GuardFinding, type GuardSeverity, type PlannedAction, type PlannedProposal } from "./types.js";

type Target = "proposal" | "agent" | "payee" | "tenant" | "finding";
export interface SupportRule { kinds: readonly FindingKind[] | "any"; min: GuardSeverity; target: Target; /** A finding of these kinds that supports it all the same not. */ unless?: (f: GuardFinding) => boolean }

export const SUPPORT: Readonly<Record<GuardAction, SupportRule>> = {
  hold_payment: { kinds: ["signature-burst", "new-payee", "bank-details-change", "anomaly-score", "injection-campaign", "payment-refusals", "account-takeover", "alert-silencing", "signed-terms-tamper", "unusual-behaviour"], min: "high", target: "proposal" },
  pause_agent: { kinds: ["velocity-spike", "injection-campaign", "anomaly-score", "agent-overreach", "agent-drift"], min: "high", target: "agent" },
  freeze_payee: { kinds: ["new-payee", "bank-details-change", "account-takeover", "alert-silencing"], min: "high", target: "payee" },
  require_step_up: { kinds: ["signature-burst", "api-abuse", "key-log-event", "account-takeover", "signed-terms-tamper", "impossible-travel", "off-hours-control-change", "control-change", "unusual-behaviour"], min: "high", target: "tenant",
    // An agent's own unusual payment is held; nobody's approval has to prove more for it.
    unless: (f) => f.kind === "unusual-behaviour" && !!f.subject.agent },
  alert_owners: { kinds: "any", min: "medium", target: "tenant" },
  open_incident: { kinds: "any", min: "medium", target: "finding" },
};

/** Findings that may lead the guard to PROPOSE the emergency stop (never to pull it). */
export const STOP_SUPPORT: { kinds: readonly FindingKind[]; min: GuardSeverity } = {
  kinds: ["pq-verify-disagreement", "csprng-failure", "code-transparency-mismatch", "key-log-event", "injection-campaign", "tamper-alarm", "signed-terms-tamper"], min: "critical",
};

const covers = (rule: SupportRule, f: GuardFinding): boolean => (rule.kinds === "any" || rule.kinds.includes(f.kind)) && atLeast(f.severity, rule.min) && !rule.unless?.(f);

function targetsOf(f: GuardFinding, t: Target): string[] {
  switch (t) {
    case "proposal": return f.subject.proposals ?? [];
    case "agent": return f.subject.agent ? [f.subject.agent] : [];
    case "payee": return f.subject.payees ?? (f.subject.payee ? [f.subject.payee] : []);
    case "tenant": return [f.tenant];
    case "finding": return [f.id];
  }
}

/**
 * The gate: the finding of this company that supports this action on this target, or null. A synthetic finding (the
 * daily canary's) supports nothing. Asked when the plan is made and again by the executor right before each action.
 */
export function supportFor(action: GuardAction, target: string, tenant: string, findings: readonly GuardFinding[], findingId?: string, o: { synthetic?: boolean } = {}): GuardFinding | null {
  if (!Object.hasOwn(SUPPORT, action)) return null;
  const rule = SUPPORT[action];
  return findings.find((f) =>
    f.tenant === tenant && f.synthetic === (o.synthetic === true) && (findingId === undefined || f.id === findingId)
    && covers(rule, f) && targetsOf(f, rule.target).includes(target)) ?? null;
}

/** What comes first, whatever the finding: the whole company's check, a paused agent, money that waits, the suppliers without a payment, then the records. */
const STAGE: Readonly<Record<GuardAction, number>> = { require_step_up: 0, pause_agent: 1, hold_payment: 2, freeze_payee: 2, alert_owners: 5, open_incident: 5 };
const stage = (a: PlannedAction): number => (a.action === "freeze_payee" && a.spare ? 3 : STAGE[a.action]);
/** Whether this action stops no money that is asked for now: a payee none of the findings saw a payment for, or an incident of a medium finding. */
const isSpare = (action: GuardAction, target: string, f: GuardFinding, findings: readonly GuardFinding[]): boolean =>
  (action === "freeze_payee" ? !findings.some((x) => x.tenant === f.tenant && x.paid?.includes(target)) : action === "open_incident" && !atLeast(f.severity, "high"));

/** Code's playbook: every action its findings support, deduplicated, in the order of STAGE, then the most severe finding first. Includes synthetic ones only with `synthetic`. */
export function playbook(findings: readonly GuardFinding[], o: { synthetic?: boolean } = {}): PlannedAction[] {
  const out: PlannedAction[] = [];
  const seen = new Set<string>();
  const sorted = [...findings].filter((f) => (o.synthetic ? f.synthetic : !f.synthetic)).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.id < b.id ? -1 : 1));
  for (const f of sorted) {
    const holds: PlannedAction[] = [], freezes: PlannedAction[] = [];
    for (const action of Object.keys(SUPPORT) as GuardAction[]) {
      const rule = SUPPORT[action];
      if (!covers(rule, f)) continue;
      for (const target of targetsOf(f, rule.target)) {
        // An alert for every finding (24 Dec: one per company and pass lost the second): the pass sends them as one message.
        const key = `${f.tenant}|${action}|${target}${action === "alert_owners" ? `|${f.id}` : ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const a: PlannedAction = { action, tenant: f.tenant, target, finding: f.id, why: f.summary, from: "detector", ...(isSpare(action, target, f, sorted) ? { spare: true as const } : {}) };
        if (stage(a) === 2) (action === "hold_payment" ? holds : freezes).push(a); else out.push(a);
      }
    }
    // In turns, so neither many payments to one supplier nor one batch to many suppliers leaves the other out.
    for (let i = 0; i < Math.max(holds.length, freezes.length); i++) out.push(...[freezes[i], holds[i]].filter((a): a is PlannedAction => !!a));
  }
  return out.sort((a, b) => stage(a) - stage(b));
}

/**
 * Whether a finding warrants proposing the emergency stop: not synthetic, of a STOP_SUPPORT kind, critical. The same
 * findings arm the alarm pause (src/policy/alarmPause.ts ALARM_PAUSE_TRIGGERS, held equal by test/alarm-pause.test.ts).
 */
export const stopWorthy = (f: GuardFinding): boolean => !f.synthetic && STOP_SUPPORT.kinds.includes(f.kind) && atLeast(f.severity, STOP_SUPPORT.min);

/** The emergency stop, proposed (never pulled) for each company with a critical finding of a kind that warrants it: one proposal, with every such alarm in its words, so a "no" is never to one the owner was not shown. */
export function proposeFor(findings: readonly GuardFinding[]): PlannedProposal[] {
  return [...new Set(findings.filter(stopWorthy).map((f) => f.tenant))].map((tenant) => {
    const fs = findings.filter((f) => f.tenant === tenant && stopWorthy(f));
    const why = [...fs.slice(0, 3).map((f) => f.summary), ...(fs.length > 3 ? [`${fs.length - 3} more alarm(s)`] : [])].join("; ");
    return { kind: "emergency_stop", tenant, finding: fs[0]!.id, alarms: [...new Set(fs.flatMap((f) => f.alarm_ids ?? f.evidence))], why: `${why}: the guard proposes the emergency stop; an owner confirms it with the passkey, or it does not happen` };
  });
}

/** Whether every one of these alarms is among those of the proposals a person said no to (each its `alarms`, as JSON; one that cannot be read answers nothing). */
export function allAnswered(alarms: readonly string[], answered: readonly (string | null)[]): boolean {
  const said = new Set<unknown>(answered.flatMap((j) => { try { const ids = JSON.parse(j ?? "[]") as unknown; return Array.isArray(ids) ? (ids as unknown[]) : []; } catch { return []; } }));
  return alarms.length > 0 && alarms.every((id) => said.has(id));
}

/** A suggestion the model made, before the gate. */
export interface Suggestion { action: string; target: string; finding_id: string }

/**
 * The model's suggestions, through the gate: kept only when the action is on the list and a finding of this company,
 * the one it names, of a matching kind and severity, supports it. Returns what was kept and what was dropped, with why.
 */
export function gateSuggestions(sugs: readonly Suggestion[], tenant: string, findings: readonly GuardFinding[]): { kept: PlannedAction[]; dropped: { suggestion: Suggestion; why: string }[] } {
  const kept: PlannedAction[] = [], dropped: { suggestion: Suggestion; why: string }[] = [];
  for (const s of sugs) {
    if (!Object.hasOwn(SUPPORT, s.action)) { dropped.push({ suggestion: s, why: `${s.action} is not an action the guard may take` }); continue; }
    const f = supportFor(s.action as GuardAction, s.target, tenant, findings, s.finding_id);
    if (!f) { dropped.push({ suggestion: s, why: "no detector finding of this company, of a matching kind and severity, supports it" }); continue; }
    kept.push({ action: s.action as GuardAction, tenant, target: s.target, finding: f.id, why: f.summary, from: "triage", ...(isSpare(s.action as GuardAction, s.target, f, findings) ? { spare: true as const } : {}) });
  }
  return { kept, dropped };
}

export const TIGHTENING: ReadonlySet<GuardAction> = new Set(["hold_payment", "pause_agent", "freeze_payee", "require_step_up", "open_incident"]);

/** What the hourly cap counts: a hold, a pause, a freeze. The asked Face ID check stands once for a company and is never capped. */
export const CAPPED: ReadonlySet<GuardAction> = new Set(["hold_payment", "pause_agent", "freeze_payee"]);

/**
 * The cap: of a company's planned actions, at most `perHour - doneThisHour` holds, pauses and freezes run, and at most
 * `perHour - incidentsThisHour` incidents open; a `spare` one only while more than half of its hour is left, so decoys
 * never use up what the next payment needs. The rest become one alert that says the cap was reached. Alerts and the asked
 * Face ID check are never capped.
 */
export function capActions(planned: readonly PlannedAction[], doneThisHour: number, perHour = GUARD_ACTIONS_PER_HOUR, incidentsThisHour = 0): { run: PlannedAction[]; capped: PlannedAction[] } {
  const left = { stops: perHour - doneThisHour, incidents: perHour - incidentsThisHour }, kept = Math.floor(perHour / 2);
  const run: PlannedAction[] = [], capped: PlannedAction[] = [];
  for (const a of planned) {
    const of = CAPPED.has(a.action) ? "stops" : a.action === "open_incident" ? "incidents" : null;
    if (of === null) { run.push(a); continue; }
    if (left[of] > (a.spare ? kept : 0)) { run.push(a); left[of]--; } else capped.push(a);
  }
  const first = capped.find((a) => CAPPED.has(a.action));
  if (first && !run.some((a) => a.action === "alert_owners")) {
    run.push({ action: "alert_owners", tenant: first.tenant, target: first.tenant, finding: first.finding, why: `the guard's hourly cap (${perHour}) was reached: ${capped.length} action(s) not taken, only this alert`, from: "detector" });
  }
  return { run, capped };
}
