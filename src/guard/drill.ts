// Sentinel Guard's red-team drill: recorded attack scenarios (test/fixtures/guard-drill/*.json) replayed against the
// guard offline, on a stand-in port and with no model (the detectors and code's playbook alone: what must hold even with
// no key). A scenario passes when every finding it expects is there at its severity or above, every action it expects was
// taken, and the emergency stop was proposed exactly when it expects (and never pulled: the port cannot). Run weekly in CI
// (.github/workflows/guard-drill.yml: npx tsx scripts/guard-drill.ts) and by test/sentinel-guard.test.ts.

import { z } from "zod";
import { auditRowEvents } from "./events.js";
import { guardPass, type GuardPort } from "./guard.js";
import { atLeast, FINDING_KINDS, GUARD_ACTIONS, GUARD_SEVERITIES, toGuardEvent, type GuardEvent } from "./types.js";

const Step = z.strictObject({
  ago_s: z.number().int().min(0).max(86_400),
  repeat: z.number().int().min(1).max(500).optional(),
  every_s: z.number().int().min(0).max(3600).optional(),
  source: z.enum(["security_log", "security_event", "audit", "record"]),
  kind: z.string().min(1).max(80),
  credential: z.string().max(120).optional(),
  proposal: z.string().max(120).optional(),
  agent: z.string().max(120).optional(),
  payee: z.string().max(120).optional(),
  reason: z.string().max(200).optional(),
  score: z.number().optional(),
  severity: z.string().optional(),
  /** An audit row as the code writes it (24 Dec): its subject and payload, read by the guard's own parser (./events.ts). */
  subject: z.string().max(120).optional(),
  payload: z.record(z.string(), z.json()).optional(),
}).refine((s) => !s.payload || (s.source === "audit" && !s.payee && !s.agent && !s.proposal), "a step with a payload is an audit row: its payee, agent and proposal come from the payload");
export const Scenario = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,60}$/),
  title: z.string().min(1).max(300),
  tenant: z.string().regex(/^t_[A-Za-z0-9_-]{1,64}$/),
  events: z.array(Step).min(1).max(100),
  expect: z.strictObject({
    findings: z.array(z.strictObject({ kind: z.enum(FINDING_KINDS), at_least: z.enum(GUARD_SEVERITIES) })).min(1),
    actions: z.array(z.enum(GUARD_ACTIONS)),
    proposal: z.boolean(),
  }),
});
export type Scenario = z.infer<typeof Scenario>;

/** The scenario's events at `now`, each through the same parse as a real row. */
export function scenarioEvents(s: Scenario, now: Date): GuardEvent[] {
  const out: GuardEvent[] = [];
  let n = 0;
  for (const st of s.events) {
    for (let i = 0; i < (st.repeat ?? 1); i++) {
      const at = new Date(now.getTime() - (st.ago_s - i * (st.every_s ?? 0)) * 1000).toISOString();
      n++;
      if (st.payload) { out.push(...auditRowEvents(s.tenant, { seq: n, ts: at, actor: "drill", event: st.kind, subject: st.subject ?? null, payload_json: JSON.stringify(st.payload) })); continue; }
      const e = toGuardEvent({ ...st, id: `drill:${s.id}:${n}`, tenant: s.tenant, at });
      if (e) out.push(e);
    }
  }
  return out;
}

export interface DrillResult { id: string; title: string; detected: boolean; missing: string[]; findings: string[]; actions: string[]; proposed: boolean }

/** Replays one scenario on a stand-in port; nothing leaves the process. */
export async function runScenario(s: Scenario, now: Date): Promise<DrillResult> {
  const actions: string[] = [];
  let proposed = false;
  const port: GuardPort = {
    recent: async () => [], proposalWaiting: async () => false,
    holdPayment: async () => { actions.push("hold_payment"); }, pauseAgent: async () => { actions.push("pause_agent"); },
    freezePayee: async () => { actions.push("freeze_payee"); }, requireStepUp: async () => { actions.push("require_step_up"); },
    alertOwners: async () => { actions.push("alert_owners"); }, openIncident: async () => { actions.push("open_incident"); },
    proposeEmergencyStop: async () => { proposed = true; }, log: async () => "drill",
    // The alarm pause, in a drill: nothing paused (src/policy/alarmPause.ts); the proposal above is what a drill checks.
    pausePayments: async () => "armed",
  };
  const r = await guardPass(port, scenarioEvents(s, now), now, { ask: null });
  const findings = r.tenants.flatMap((t) => t.findings);
  const missing = [
    ...s.expect.findings.filter((x) => !findings.some((f) => f.kind === x.kind && atLeast(f.severity, x.at_least))).map((x) => `finding ${x.kind} at ${x.at_least} or above`),
    ...s.expect.actions.filter((a) => !actions.includes(a)).map((a) => `action ${a}`),
    ...(s.expect.proposal !== proposed ? [s.expect.proposal ? "the emergency stop proposed" : "no emergency-stop proposal"] : []),
  ];
  return { id: s.id, title: s.title, detected: missing.length === 0, missing, findings: findings.map((f) => `${f.kind}:${f.severity}`), actions: [...new Set(actions)], proposed };
}
