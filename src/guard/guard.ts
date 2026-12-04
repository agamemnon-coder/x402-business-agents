// Sentinel Guard's pass: detectors, then (optionally) the model's triage, then code's plan through the gate and the
// cap, executed through a port that can only tighten. One pass per run of the Worker's cron or the runner's loop.
//
// The port (GuardPort) is the guard's whole reach. It can hold a payment, pause an agent, freeze a payee, ask for a
// step-up, alert the owners, open an incident, PROPOSE the emergency stop, and log. It has no method that approves,
// pays, releases, lifts, resumes or changes a limit, and no bank credential: an adapter holds none
// (test/sentinel-guard.test.ts reads the interface). Every action, refusal, cap and proposal is logged through it, to
// the audit chain and as a security event. Undoing any of them is a person's, with the passkey (./undo.ts).

import { runDetectors } from "./detectors.js";
import { capActions, playbook, proposeFor, supportFor, TIGHTENING } from "./plan.js";
import { scrubText, triage, type Triage, type TriageAsk } from "./triage.js";
import { GUARD_ACTIONS_PER_HOUR, GUARD_MODEL_DEFAULT, type GuardAction, type GuardEvent, type GuardFinding, type PlannedAction, type PlannedProposal } from "./types.js";

export type LogKind = "guard.action" | "guard.refused" | "guard.capped" | "guard.proposal" | "guard.undone" | "guard.canary" | "guard.triage";
export interface GuardLogEntry {
  tenant: string;
  kind: LogKind;
  action: GuardAction | "emergency_stop" | null;
  target: string | null;
  finding: string | null;
  why: string;
  from?: "detector" | "triage" | "person" | "canary";
}

export interface ActionRecord { id: string; action: GuardAction; target: string; finding: string; status: "active" | "undone" | "done"; at: string }

export interface GuardPort {
  /** This company's actions since `since` (for the cap and so nothing is done twice). */
  recent(tenant: string, since: string): Promise<ActionRecord[]>;
  /** Whether an emergency-stop proposal of the guard's for this company is still waiting for an owner. */
  proposalWaiting(tenant: string): Promise<boolean>;
  holdPayment(tenant: string, proposalId: string, a: PlannedAction): Promise<void>;
  pauseAgent(tenant: string, agent: string, a: PlannedAction): Promise<void>;
  freezePayee(tenant: string, payee: string, a: PlannedAction): Promise<void>;
  requireStepUp(tenant: string, a: PlannedAction): Promise<void>;
  alertOwners(tenant: string, a: PlannedAction, f: GuardFinding): Promise<void>;
  openIncident(tenant: string, a: PlannedAction, f: GuardFinding, t: Triage | null): Promise<void>;
  /** Writes a proposal for the owners; never stops anything. */
  proposeEmergencyStop(tenant: string, p: PlannedProposal): Promise<void>;
  /** The audit chain and a security event, for every entry; answers the entry's id. */
  log(e: GuardLogEntry, now: Date): Promise<string>;
}

export interface PassOptions {
  ask?: TriageAsk | null;
  model?: string;
  perHour?: number;
  /** Whether this company's findings may be triaged this time (the adapter's throttle); default yes. */
  mayTriage?: (tenant: string, findings: readonly GuardFinding[]) => Promise<boolean>;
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
}

export interface PassReport { at: string; tenants: TenantResult[]; synthetic: GuardFinding[]; note: string | null }

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Alerts and incidents are made again for the same finding after a day; a restriction stays until a person undoes it. */
const sameAs = (r: ActionRecord, a: PlannedAction, now: Date) =>
  r.action === a.action && r.target === a.target && (TIGHTENING.has(a.action) && a.action !== "open_incident" ? r.status === "active" : r.finding === a.finding && Date.parse(r.at) > now.getTime() - DAY);

async function act(port: GuardPort, a: PlannedAction, f: GuardFinding, t: Triage | null): Promise<void> {
  switch (a.action) {
    case "hold_payment": return port.holdPayment(a.tenant, a.target, a);
    case "pause_agent": return port.pauseAgent(a.tenant, a.target, a);
    case "freeze_payee": return port.freezePayee(a.tenant, a.target, a);
    case "require_step_up": return port.requireStepUp(a.tenant, a);
    case "alert_owners": return port.alertOwners(a.tenant, a, f);
    case "open_incident": return port.openIncident(a.tenant, a, f, t);
  }
}

/** One pass over these events. Each company apart: its findings, its triage, its plan, its cap. */
export async function guardPass(port: GuardPort, events: readonly GuardEvent[], now: Date, o: PassOptions = {}): Promise<PassReport> {
  const all = runDetectors(events, now);
  const synthetic = all.filter((f) => f.synthetic);
  const tenants = [...new Set(all.filter((f) => !f.synthetic).map((f) => f.tenant))].sort();
  const out: TenantResult[] = [];
  for (const tenant of tenants) {
    const findings = all.filter((f) => f.tenant === tenant && !f.synthetic);
    const may = o.mayTriage ? await o.mayTriage(tenant, findings) : true;
    const t = may ? await triage(tenant, findings, o.ask ?? null, o.model ?? GUARD_MODEL_DEFAULT) : { source: "none" as const, model: null, summary: "", incidents: [], accepted: [], dropped: [], note: "triage not due for this company (unchanged findings, or its hourly limit)" };
    if (t.source === "claude") await port.log({ tenant, kind: "guard.triage", action: null, target: null, finding: null, why: `triage by ${t.model ?? "Claude"}: ${t.incidents.length} incident(s), ${t.accepted.length} suggestion(s) supported, ${t.dropped.length} dropped`, from: "triage" }, now);
    for (const d of t.dropped) await port.log({ tenant, kind: "guard.refused", action: null, target: scrubText(d.target.slice(0, 120)), finding: scrubText(d.finding_id.slice(0, 200)), why: `model suggested ${d.action.slice(0, 40)}: ${d.why}`, from: "triage" }, now);

    // Code's playbook first, then what the model suggested and the gate kept, once each.
    const planned: PlannedAction[] = [];
    for (const a of [...playbook(findings), ...t.accepted]) if (!planned.some((p) => p.action === a.action && p.target === a.target)) planned.push(a);
    const recent = await port.recent(tenant, new Date(now.getTime() - DAY).toISOString());
    const fresh = planned.filter((a) => !recent.some((r) => sameAs(r, a, now)));
    const skipped = planned.filter((a) => !fresh.includes(a));
    const doneThisHour = recent.filter((r) => TIGHTENING.has(r.action) && Date.parse(r.at) > now.getTime() - HOUR).length;
    const { run, capped } = capActions(fresh, doneThisHour, o.perHour ?? GUARD_ACTIONS_PER_HOUR);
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
    for (const p of proposeFor(findings)) {
      if (await port.proposalWaiting(tenant)) continue;
      await port.proposeEmergencyStop(tenant, p);
      await port.log({ tenant, kind: "guard.proposal", action: "emergency_stop", target: tenant, finding: p.finding, why: p.why, from: "detector" }, now);
      proposals.push(p);
    }
    out.push({ tenant, findings, triage: t, done, skipped, capped, refused, proposals });
  }
  return { at: now.toISOString(), tenants: out, synthetic, note: o.ask ? null : "no API key: detectors alone, no triage" };
}
