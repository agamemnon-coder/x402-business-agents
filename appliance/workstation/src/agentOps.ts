// The Agents hub's army board, behind purser-desk (agents.board, agents.pause, agents.resume): the registry as cards,
// the run ledger with filters, the kill switch per agent and for all. Both backends use this one module (live.ts with
// the files under ~/.local/state/purser and the gate's socket; branding/sample.ts in memory), so they cannot drift.
//
// There is no route here to an approval or a payment, and there cannot be one: these three calls read the ledger,
// pause, or lift a stop through the gate (P0 24). Every pause and every resume, allowed or refused, goes to the audit.
import { z } from "zod";
import type { AuditLog } from "./audit.js";
import { type Authorize, type ControlState, pause, resume, Target } from "./agentControl.js";
import { ALL_OFF, CONNECTOR_STATE_FILE, CONNECTORS, type ConnectorState, loadConnectors } from "./agentConnectors.js";
import { MONEY_RULE, REGISTRY, TEST_MONEY } from "./agentRegistry.js";
import { board, createRunner, createRunLedger, filterRuns, REASONS, RunFilter, type RunLedger, runViews, verifyRunLedger } from "./agentRuns.js";
import type { Role } from "./config.js";
import type { Reply } from "./desk.js";

export const AGENT_CALLS = ["agents.board", "agents.pause", "agents.resume"] as const;
export type AgentCall = (typeof AGENT_CALLS)[number];

export interface AgentOpsDeps {
  ledger: RunLedger;
  control: { get: () => ControlState; set: (s: ControlState) => void };
  /** Asks the gate to confirm exactly this resume on the secure screen (PIN and key), and runs it with its grant. */
  authorize: Authorize;
  audit?: AuditLog;
  role: () => Role;
  now?: () => Date;
  sample?: boolean;
  /** The connectors' on/off state (agentConnectors.ts), read like the kill switch; default the gate's file (sample: all off). */
  connectors?: () => ConnectorState;
}

const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });
const PauseBody = z.strictObject({ agent: Target.default("all"), reason: z.string().max(160).default("") });
const ResumeBody = z.strictObject({ agent: Target.default("all") });

export function agentOps(d: AgentOpsDeps) {
  const now = d.now ?? (() => new Date());
  const connectorState = (): ConnectorState => { try { return d.connectors ? d.connectors() : d.sample ? ALL_OFF : loadConnectors(CONNECTOR_STATE_FILE); } catch { return ALL_OFF; } };
  const name = (t: string) => (t === "all" ? "every agent" : REGISTRY.find((a) => a.id === t)?.name ?? t);
  function data(filter?: unknown) {
    const rows = d.ledger.rows(), lines = d.ledger.lines(), v = verifyRunLedger(lines), cs = connectorState();
    return {
      rule: MONEY_RULE, test_money: TEST_MONEY, sample: !!d.sample,
      ...board({ rows, control: d.control.get(), now: now() }),
      runs: filterRuns(runViews(rows), filter ?? {}),
      reasons: REASONS,
      ledger: { rows: lines.length, verified: v.ok, problem: v.ok ? null : `line ${v.seq}: ${v.reason}` },
      control: d.control.get(),
      // Agent HQ's visitors (ui/hq.js): each connector, whether it is on, and what it may read; never its credential.
      connectors: CONNECTORS.map((c) => { const on = cs.on[c.id]; return { id: c.id, name: c.name, provider: c.provider, direction: c.direction, on: !!on, since: on ? on.at : null, host: on ? on.host : null, reads: [...c.scopes.reads], writes: [...c.scopes.writes] }; }),
    };
  }
  const calls: { [K in AgentCall]: (body: unknown) => Promise<Reply> } = {
    "agents.board": async (b) => { const f = RunFilter.safeParse(b ?? {}); return f.success ? ok(data(f.data)) : no("bad_filter", "the filter does not fit: agent, outcome, reason, trigger, since, limit"); },
    "agents.pause": async (b) => {
      const p = PauseBody.safeParse(b ?? {});
      if (!p.success) return no("bad_target", "an agent id (agt_…) or all");
      const role = d.role();
      d.control.set(pause(d.control.get(), p.data.agent, role, p.data.reason || `paused by the ${role}`, now()));
      d.audit?.append({ role, action: "agents.pause", params: { agent: p.data.agent }, gate: "none", outcome: "done", detail: `${name(p.data.agent)} paused` });
      return ok(data(), p.data.agent === "all" ? "Every agent stopped: nothing starts or finishes until you resume with your PIN and key" : `${name(p.data.agent)} paused`);
    },
    "agents.resume": async (b) => {
      const p = ResumeBody.safeParse(b ?? {});
      if (!p.success) return no("bad_target", "an agent id (agt_…) or all");
      const role = d.role();
      const r = await resume(d.control.get(), p.data.agent, d.authorize);
      if (!r.ok) {
        d.audit?.append({ role, action: "agents.resume", params: { agent: p.data.agent }, gate: "pin+key", outcome: "refused", detail: r.reason.slice(0, 200) });
        return no(r.code, r.reason);
      }
      d.control.set(r.state);
      d.audit?.append({ role, action: "agents.resume", params: { agent: p.data.agent }, gate: "pin+key", outcome: "done", detail: `${name(p.data.agent)} resumed` });
      return ok(data(), `${name(p.data.agent)} resumed`);
    },
  };
  return { data, calls };
}

/**
 * The sample backend's ledger: a few runs made by the real runner (so every row is one the runner would write), on the
 * sample's clock. Labelled sample on the page; nothing here is a committed record.
 */
export function sampleLedger(now: Date): RunLedger {
  let t = now.getTime() - 6 * 3_600_000, n = 0;
  const ledger = createRunLedger({ now: () => new Date(t) });
  const runner = createRunner({ ledger, control: () => ({ schema: "purser.agent-control/v1", global: null, paused: {} }), now: () => t, id: () => (n++).toString(16).padStart(16, "0") });
  const step = (ms: number) => { t += ms; };
  const go = (slug: string, trig: Parameters<typeof runner.start>[1], f: (r: Extract<ReturnType<typeof runner.start>, { ok: true }>["run"]) => void) => { const s = runner.start(slug, trig, trig.kind === "person" ? "operator" : "system"); if (s.ok) f(s.run); step(20 * 60_000); };
  go("sentinel-briefing", { kind: "schedule", ref: "daily 06:10 UTC" }, (r) => { r.tool("security.read", {}); step(4000); r.usage(5200, 640, 3); r.end("done", "Briefing ready: 9 of 10 layers holding (sample)"); });
  go("inbox-triage", { kind: "event", ref: "inbox:new-mail" }, (r) => { r.tool("inbox.read", { last: 12 }); r.usage(8100, 900, 4); r.tool("payment.propose", { bill: "AP-1042" }); r.propose(); r.end("done", "12 mails: 3 invoices, 1 reminder, 8 other; 3 proposals (sample)"); });
  go("reader", { kind: "event", ref: "invoice:AP-1042" }, (r) => { r.tool("invoice.read", { invoice: "AP-1042" }); r.usage(3100, 420, 1); r.end("done", "Invoice read into typed fields (sample)"); });
  go("checker", { kind: "agent", ref: "reader/AP-1042" }, (r) => { r.tool("policy.read", {}); r.tool("policy.check", { proposal: "P-1042" }); r.end("done", "Every rule passed; above the limit: waits for the CFO's key (sample)"); });
  go("payer", { kind: "agent", ref: "checker/P-1042" }, (r) => { r.tool("policy.read", {}); r.tool("payment.propose", { bill: "AP-1042" }); r.propose(); r.end("done", "Terms and their SHA-256 ready for the CFO to sign (sample)"); });
  go("ci-doctor", { kind: "event", ref: "ci:run/9004" }, (r) => { r.tool("ci.logs", { run: 9004 }); r.egress("pastebin.com"); r.usage(41_000, 3800, 60); r.end("failed", "The model did not answer in time (sample)", "model_error"); });
  go("dependency-watcher", { kind: "schedule", ref: "weekly Mon 07:20 UTC" }, (r) => { for (let i = 0; i < 4; i++) r.tool("advisories.read", {}); });
  go("defense-research", { kind: "person", ref: "operator" }, (r) => { r.tool("state.read", { what: "security" }); step(30_000); });
  return ledger;
}
