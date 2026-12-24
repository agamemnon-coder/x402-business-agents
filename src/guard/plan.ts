// What Sentinel Guard does about its findings: code's playbook, the gate every action passes, and the hourly cap.
//
//   - SUPPORT says, for each action, which detector kinds at which severity can support it, and what it may target.
//     supportFor() is the gate: an action runs only when a deterministic finding of THIS company, of a matching kind and
//     severity, names its target. The model's word is never enough (./triage.ts can only rank, explain and suggest;
//     a suggestion without support is dropped and logged).
//   - The emergency stop is not an action: proposeFor() may only PROPOSE it to the owners, who confirm with the passkey.
//     The same findings (stopWorthy) arm the alarm pause, at most an hour and three times a day (src/policy/alarmPause.ts).
//   - capActions() keeps a company's tightening actions under GUARD_ACTIONS_PER_HOUR; past it only alerts go out, so
//     an attacker cannot use the guard to freeze a company one payment at a time.

import { atLeast, GUARD_ACTIONS_PER_HOUR, SEVERITY_RANK, type FindingKind, type GuardAction, type GuardFinding, type GuardSeverity, type PlannedAction, type PlannedProposal } from "./types.js";

type Target = "proposal" | "agent" | "payee" | "tenant" | "finding";
export interface SupportRule { kinds: readonly FindingKind[] | "any"; min: GuardSeverity; target: Target }

export const SUPPORT: Readonly<Record<GuardAction, SupportRule>> = {
  hold_payment: { kinds: ["signature-burst", "new-payee", "bank-details-change", "anomaly-score", "injection-campaign", "payment-refusals", "account-takeover", "alert-silencing", "signed-terms-tamper"], min: "high", target: "proposal" },
  pause_agent: { kinds: ["velocity-spike", "injection-campaign", "anomaly-score"], min: "high", target: "agent" },
  freeze_payee: { kinds: ["new-payee", "bank-details-change", "account-takeover", "alert-silencing"], min: "high", target: "payee" },
  require_step_up: { kinds: ["signature-burst", "api-abuse", "key-log-event", "account-takeover", "signed-terms-tamper", "impossible-travel", "off-hours-control-change", "control-change"], min: "high", target: "tenant" },
  alert_owners: { kinds: "any", min: "medium", target: "tenant" },
  open_incident: { kinds: "any", min: "medium", target: "finding" },
};

/** Findings that may lead the guard to PROPOSE the emergency stop (never to pull it). */
export const STOP_SUPPORT: { kinds: readonly FindingKind[]; min: GuardSeverity } = {
  kinds: ["pq-verify-disagreement", "csprng-failure", "code-transparency-mismatch", "key-log-event", "injection-campaign", "tamper-alarm", "signed-terms-tamper"], min: "critical",
};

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
    && (rule.kinds === "any" || rule.kinds.includes(f.kind)) && atLeast(f.severity, rule.min)
    && targetsOf(f, rule.target).includes(target)) ?? null;
}

/** Code's playbook: every action its findings support, deduplicated, most severe first. Includes synthetic ones only with `synthetic`. */
export function playbook(findings: readonly GuardFinding[], o: { synthetic?: boolean } = {}): PlannedAction[] {
  const out: PlannedAction[] = [];
  const seen = new Set<string>();
  const sorted = [...findings].filter((f) => (o.synthetic ? f.synthetic : !f.synthetic)).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.id < b.id ? -1 : 1));
  for (const f of sorted) {
    for (const action of Object.keys(SUPPORT) as GuardAction[]) {
      const rule = SUPPORT[action];
      if (!(rule.kinds === "any" || rule.kinds.includes(f.kind)) || !atLeast(f.severity, rule.min)) continue;
      for (const target of targetsOf(f, rule.target)) {
        // An alert for every finding (24 Dec: one per company and pass lost the second): the pass sends them as one message.
        const key = `${f.tenant}|${action}|${target}${action === "alert_owners" ? `|${f.id}` : ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ action, tenant: f.tenant, target, finding: f.id, why: f.summary, from: "detector" });
      }
    }
  }
  return out;
}

/**
 * Whether a finding warrants proposing the emergency stop: not synthetic, of a STOP_SUPPORT kind, critical. The same
 * findings arm the alarm pause (src/policy/alarmPause.ts ALARM_PAUSE_TRIGGERS, held equal by test/alarm-pause.test.ts).
 */
export const stopWorthy = (f: GuardFinding): boolean => !f.synthetic && STOP_SUPPORT.kinds.includes(f.kind) && atLeast(f.severity, STOP_SUPPORT.min);

/** The emergency stop, proposed (never pulled) for each company with a critical finding of a kind that warrants it. */
export function proposeFor(findings: readonly GuardFinding[]): PlannedProposal[] {
  const out = new Map<string, PlannedProposal>();
  for (const f of findings) {
    if (!stopWorthy(f) || out.has(f.tenant)) continue;
    out.set(f.tenant, { kind: "emergency_stop", tenant: f.tenant, finding: f.id, why: `${f.summary}: the guard proposes the emergency stop; an owner confirms it with the passkey, or it does not happen` });
  }
  return [...out.values()];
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
    kept.push({ action: s.action as GuardAction, tenant, target: s.target, finding: f.id, why: f.summary, from: "triage" });
  }
  return { kept, dropped };
}

export const TIGHTENING: ReadonlySet<GuardAction> = new Set(["hold_payment", "pause_agent", "freeze_payee", "require_step_up", "open_incident"]);

/**
 * The cap: of a company's planned actions, at most `perHour - doneThisHour` tightening ones run; the rest become one
 * alert that says the cap was reached. Alerts are never capped.
 */
export function capActions(planned: readonly PlannedAction[], doneThisHour: number, perHour = GUARD_ACTIONS_PER_HOUR): { run: PlannedAction[]; capped: PlannedAction[] } {
  let left = Math.max(0, perHour - doneThisHour);
  const run: PlannedAction[] = [], capped: PlannedAction[] = [];
  for (const a of planned) {
    if (!TIGHTENING.has(a.action)) { run.push(a); continue; }
    if (left > 0) { run.push(a); left--; } else capped.push(a);
  }
  if (capped.length && !run.some((a) => a.action === "alert_owners")) {
    run.push({ action: "alert_owners", tenant: capped[0]!.tenant, target: capped[0]!.tenant, finding: capped[0]!.finding, why: `the guard's hourly cap (${perHour}) was reached: ${capped.length} action(s) not taken, only this alert`, from: "detector" });
  }
  return { run, capped };
}
