// The agent run ledger and the runner that guards every run (ROADMAP-AGENTS P0 11 to 17, 23, 32 to 39, 42, 43).
//
// Every run is a row: a "start" row when it begins and an "end" row when it ends (or one "end" row with outcome refused
// when it never began). Append only and hash-chained like the central audit (audit.ts): each line names the SHA-256 of
// the one before; with the workstation's hybrid key each line is also signed (Ed25519 AND ML-DSA-65). verifyRunLedger
// finds a changed, removed or moved line.
//
// The runner does not run tools; it decides, in code, whether a run may begin and whether each step may go on: the
// registry (an agent it does not know cannot start), the kill switch (read before every step), the tool's grant and
// its role's sinks, the input's strict schema, the egress allow list, the rate per tool per minute, the run's budget
// (tokens, tool calls, wall time, model cost), loop detection and an output size cap. A refusal is a guard working: it
// is written to the ledger with its reason code, never retried by the runner.
//
// What a row never holds: a prompt, a tool's arguments, a model's answer, a key. The summary is short, scrubbed of
// anything key-shaped (scrubSecrets) and, like all model output, data: the page renders it as text only.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { type HybridKeys, hybridSign, hybridVerify, HybridSignature, type PublicHybrid } from "../../shell/src/admin.js";
import { canonical } from "../../shell/src/settings.js";
import { type ControlState, mayRun } from "./agentControl.js";
import { AGENT_ID_RE, AGENT_TOOLS, type Agent, findAgent, REGISTRY, ROLE_SINKS } from "./agentRegistry.js";

export const RUN_SCHEMA = "purser.agent-run/v1";
export const GENESIS = "0".repeat(64);
/** Code for an agent the registry does not know (its attempt is still a row). */
export const UNKNOWN_AGENT = "agt_000000000000";

/** The failure taxonomy (P0 16): one reason per failed or refused run. */
export const REASONS = ["model_error", "tool_refused", "schema_refused", "timeout", "budget", "kill_switch", "loop", "output_too_large", "rate_limited", "egress_refused", "not_registered", "retired", "no_owner", "ended", "role_refused", "gate_refused", "task_failed"] as const;
export type Reason = (typeof REASONS)[number];
export const TRIGGERS = ["person", "schedule", "event", "agent"] as const;
export const Trigger = z.strictObject({ kind: z.enum(TRIGGERS), ref: z.string().regex(/^[A-Za-z0-9_.:/ -]{1,80}$/) });
export type Trigger = z.infer<typeof Trigger>;
const Who = z.enum(["operator", "approver", "auditor", "system"]);
export type Who = z.infer<typeof Who>;

export const RunRow = z.strictObject({
  schema: z.literal(RUN_SCHEMA),
  seq: z.number().int().min(1),
  at: z.string().datetime(),
  run_id: z.string().regex(/^run_[0-9a-f]{16}$/),
  agent_id: z.string().regex(AGENT_ID_RE),
  definition_sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  event: z.enum(["start", "end"]),
  trigger: Trigger,
  started_by: Who,
  model: z.string().max(40).nullable(),
  outcome: z.enum(["running", "done", "failed", "refused"]),
  reason: z.enum(REASONS).nullable(),
  tokens_in: z.number().int().min(0).nullable(),
  tokens_out: z.number().int().min(0).nullable(),
  cost_estimate_cents: z.number().int().min(0).nullable(),
  tools_called: z.array(z.string().regex(/^[a-z][a-z0-9_.]{1,40}$/)).max(200),
  tools_refused: z.array(z.string().regex(/^[a-z0-9_.?]{1,40}$/)).max(200),
  proposals: z.array(z.string().regex(/^prop_[0-9a-f]{12}$/)).max(50),
  summary: z.string().max(200),
  prev_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RunRow = z.infer<typeof RunRow>;
export const RunLine = z.strictObject({ row: RunRow, signature: HybridSignature.optional() });

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Strip anything key-shaped before it is written or shown (P0 36): PEM blocks, provider keys, long base64, long hex. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, "[key removed]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[abp]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{12,})\b/g, "[key removed]")
    .replace(/\b[0-9a-fA-F]{40,}\b/g, "[hex removed]")
    .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "[base64 removed]");
}
const clean = (s: string) => [...scrubSecrets(s)].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").slice(0, 200);

export type RowInput = Omit<RunRow, "schema" | "seq" | "at" | "prev_sha256">;
export interface RunLedger { append: (r: RowInput) => RunRow; lines: () => string[]; rows: () => RunRow[] }

/** An append-only ledger in memory, written through `write` (each line appended to its file with O_APPEND). */
export function createRunLedger(o: { now?: () => Date; write?: (line: string) => void; keys?: HybridKeys; start?: readonly string[] } = {}): RunLedger {
  const lines: string[] = [...(o.start ?? [])];
  const rows: RunRow[] = lines.flatMap((l) => { try { return [RunLine.parse(JSON.parse(l)).row]; } catch { return []; } });
  return {
    append(r) {
      const prev = lines.length ? sha(lines[lines.length - 1]!) : GENESIS;
      const row = RunRow.parse({ ...r, summary: clean(r.summary), schema: RUN_SCHEMA, seq: lines.length + 1, at: (o.now ?? (() => new Date()))().toISOString(), prev_sha256: prev });
      const line = JSON.stringify(o.keys ? { row, signature: hybridSign(new TextEncoder().encode(canonical(row)), o.keys) } : { row });
      lines.push(line); rows.push(row);
      o.write?.(line);
      return row;
    },
    lines: () => [...lines],
    rows: () => [...rows],
  };
}

/** Check the whole ledger: each line parses, follows the one before, and (with trusted keys) both signatures verify. */
export function verifyRunLedger(lines: readonly string[], trusted?: readonly PublicHybrid[]): { ok: true; count: number } | { ok: false; seq: number; reason: string } {
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    let p: z.infer<typeof RunLine>;
    try { p = RunLine.parse(JSON.parse(raw)); } catch { return { ok: false, seq: i + 1, reason: "the line does not parse" }; }
    if (p.row.seq !== i + 1) return { ok: false, seq: i + 1, reason: "out of sequence (a line was removed or moved)" };
    if (p.row.prev_sha256 !== prev) return { ok: false, seq: i + 1, reason: "the chain is broken (a line before it changed)" };
    if (trusted) {
      if (!p.signature) return { ok: false, seq: i + 1, reason: "the line is not signed" };
      const v = hybridVerify(new TextEncoder().encode(canonical(p.row)), p.signature, trusted);
      if (!v.ok) return { ok: false, seq: i + 1, reason: v.reason };
    }
    prev = sha(raw);
  }
  return { ok: true, count: lines.length };
}

// ---------------------------------------------------------------------------------------------------------------
// The runner

/** Repeats of the same tool call with the same input before the run is stopped (P0 43). */
export const LOOP_MAX = 3;
/** Model output over this many bytes is refused before it is parsed (P0 42). */
export const OUTPUT_CAP = 64 * 1024;

export type Step = { ok: true } | { ok: false; reason: Reason; detail: string; ended: boolean };
export interface RunHandle {
  readonly run_id: string;
  readonly agent: Agent;
  /** May this tool be called with this input now? Parses the input with the tool's strict schema. */
  tool: (name: string, input: unknown) => Step;
  /** May the agent reach this host? (Its egress allow list; the proxy holds the same list.) */
  egress: (host: string) => Step;
  /** Tokens and a cost estimate used by one model call; past the budget the run ends. */
  usage: (tokensIn: number, tokensOut: number, costCents?: number) => Step;
  /** A model's output: over the cap the run ends; otherwise handed back as untrusted text. */
  output: (text: string) => { ok: true; untrusted: string } | { ok: false; reason: Reason; detail: string; ended: boolean };
  /** A typed proposal for a person; only a role with the propose or draft sink makes one. */
  propose: () => { ok: true; id: string } | { ok: false; reason: Reason; detail: string; ended: boolean };
  end: (outcome: "done" | "failed", summary: string, reason?: Reason) => RunRow | null;
}

export interface RunnerDeps {
  ledger: RunLedger;
  control: () => ControlState;
  registry?: readonly Agent[];
  now?: () => number;
  id?: () => string;
}

export function createRunner(d: RunnerDeps) {
  const now = d.now ?? Date.now;
  const id = d.id ?? (() => randomBytes(8).toString("hex"));
  const registry = d.registry ?? REGISTRY;
  /** Calls per agent per tool in the last minute (shared across runs, so a loop of short runs is held too). */
  const window = new Map<string, number[]>();

  function start(agentRef: unknown, trigger: Trigger, startedBy: Who): { ok: true; run: RunHandle } | { ok: false; reason: Reason; detail: string } {
    const run_id = `run_${id()}`;
    const t = Trigger.safeParse(trigger);
    const trig: Trigger = t.success ? t.data : { kind: "person", ref: "unknown" };
    const a = findAgent(agentRef, registry);
    const base = { run_id, trigger: trig, started_by: startedBy, tokens_in: null, tokens_out: null, cost_estimate_cents: null, tools_called: [], tools_refused: [], proposals: [] };
    if (!a) {
      d.ledger.append({ ...base, agent_id: UNKNOWN_AGENT, definition_sha256: null, event: "end", model: null, outcome: "refused", reason: "not_registered", summary: "an agent the registry does not know asked to start" });
      return { ok: false, reason: "not_registered", detail: "that agent is not in the registry, so it cannot start" };
    }
    const v = mayRun(a, d.control());
    if (!v.ok) {
      d.ledger.append({ ...base, agent_id: a.id, definition_sha256: a.definition_sha256, event: "end", model: a.model, outcome: "refused", reason: v.reason, summary: v.detail });
      return { ok: false, reason: v.reason, detail: v.detail };
    }
    d.ledger.append({ ...base, agent_id: a.id, definition_sha256: a.definition_sha256, event: "start", model: a.model, outcome: "running", reason: null, summary: `${a.name} started` });
    const t0 = now();
    const st = { tin: 0, tout: 0, cost: 0, called: [] as string[], refused: [] as string[], proposals: [] as string[], seen: new Map<string, number>(), ended: false };

    const finish = (outcome: "done" | "failed" | "refused", summary: string, reason: Reason | null): RunRow | null => {
      if (st.ended) return null;
      st.ended = true;
      return d.ledger.append({ ...base, agent_id: a.id, definition_sha256: a.definition_sha256, event: "end", model: a.model, outcome, reason, tokens_in: a.model === "none" ? null : st.tin, tokens_out: a.model === "none" ? null : st.tout, cost_estimate_cents: a.model === "none" ? null : st.cost, tools_called: st.called.slice(-200), tools_refused: st.refused.slice(-200), proposals: st.proposals.slice(-50), summary });
    };
    const stop = (reason: Reason, detail: string): { ok: false; reason: Reason; detail: string; ended: true } => { finish(reason === "kill_switch" ? "refused" : "failed", detail, reason); return { ok: false, reason, detail, ended: true }; };
    const refuse = (name: string, reason: Reason, detail: string): { ok: false; reason: Reason; detail: string; ended: false } => { st.refused.push(/^[a-z0-9_.]{1,40}$/.test(name) ? name : "?"); return { ok: false, reason, detail, ended: false }; };
    /** Before every step: the run has not ended, the kill switch is not pressed, the wall clock is within budget. */
    const alive = (): Step => {
      if (st.ended) return { ok: false, reason: "ended", detail: "this run has ended", ended: true };
      const v2 = mayRun(a, d.control());
      if (!v2.ok) return stop(v2.reason, v2.detail);
      if (now() - t0 > a.budget.wall_ms) return stop("timeout", `over its wall time of ${Math.round(a.budget.wall_ms / 1000)} s`);
      return { ok: true };
    };

    const run: RunHandle = {
      run_id, agent: a,
      tool(name, input) {
        const l = alive(); if (!l.ok) return l;
        const tool = (AGENT_TOOLS as Record<string, { sink: "read" | "draft" | "propose"; input: z.ZodType }>)[name];
        if (!tool || !(a.tools as readonly string[]).includes(name)) return refuse(name, "tool_refused", `${a.name} has no tool called ${String(name).slice(0, 40)}`);
        if (!ROLE_SINKS[a.role].includes(tool.sink)) return refuse(name, "tool_refused", `a ${a.role} may not reach ${name}`);
        const p = tool.input.safeParse(input);
        if (!p.success) return refuse(name, "schema_refused", `the input to ${name} does not fit its schema`);
        if (st.called.length >= a.budget.tool_calls) return stop("budget", `over its budget of ${a.budget.tool_calls} tool calls`);
        const key = `${name}|${canonical(p.data)}`, n = (st.seen.get(key) ?? 0) + 1;
        st.seen.set(key, n);
        if (n > LOOP_MAX) return stop("loop", `the same call to ${name} ${n} times`);
        const wk = `${a.id}|${name}`, t = now(), recent = (window.get(wk) ?? []).filter((x) => t - x < 60_000);
        if (recent.length >= a.rate_per_minute) { window.set(wk, recent); return refuse(name, "rate_limited", `${name} is limited to ${a.rate_per_minute} calls a minute for ${a.name}`); }
        recent.push(t); window.set(wk, recent);
        st.called.push(name);
        return { ok: true };
      },
      egress(host) {
        const l = alive(); if (!l.ok) return l;
        const h = String(host).toLowerCase();
        return a.egress.includes(h) ? { ok: true } : refuse("egress", "egress_refused", `${a.name} may not reach ${h.slice(0, 80)}`);
      },
      usage(tokensIn, tokensOut, costCents = 0) {
        const l = alive(); if (!l.ok) return l;
        st.tin += Math.max(0, Math.floor(tokensIn)); st.tout += Math.max(0, Math.floor(tokensOut)); st.cost += Math.max(0, Math.floor(costCents));
        if (st.tin + st.tout > a.budget.tokens) return stop("budget", `over its budget of ${a.budget.tokens} tokens`);
        if (st.cost > a.budget.model_cost_cents) return stop("budget", `over its model-cost estimate of ${a.budget.model_cost_cents} cents`);
        return { ok: true };
      },
      output(text) {
        const l = alive(); if (!l.ok) return l;
        if (typeof text !== "string") return stop("schema_refused", "the model's output is not text");
        if (Buffer.byteLength(text, "utf8") > OUTPUT_CAP) return stop("output_too_large", `output over ${OUTPUT_CAP} bytes, refused before parsing`);
        return { ok: true, untrusted: text };
      },
      propose() {
        const l = alive(); if (!l.ok) return l;
        if (!ROLE_SINKS[a.role].includes("propose") && !ROLE_SINKS[a.role].includes("draft")) return refuse("proposal", "tool_refused", `a ${a.role} makes no proposals`);
        const pid = `prop_${createHash("sha256").update(`${run_id}|${st.proposals.length}`).digest("hex").slice(0, 12)}`;
        st.proposals.push(pid);
        return { ok: true, id: pid };
      },
      end(outcome, summary, reason) { return finish(outcome, summary, outcome === "failed" ? reason ?? "model_error" : null); },
    };
    return { ok: true, run };
  }
  return { start };
}

// ---------------------------------------------------------------------------------------------------------------
// Views: the run table with filters, and the live board (P0 12, 16, 17). From rows only, never from what a model says.

export const RunFilter = z.strictObject({
  agent: z.string().regex(/^[a-z0-9_-]{2,40}$/).optional(),
  outcome: z.enum(["running", "done", "failed", "refused"]).optional(),
  reason: z.enum(REASONS).optional(),
  trigger: z.enum(TRIGGERS).optional(),
  since: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(500).default(100),
});
export type RunFilter = z.input<typeof RunFilter>;

export interface RunView { run_id: string; agent_id: string; agent: string; started: string | null; ended: string | null; duration_ms: number | null; outcome: RunRow["outcome"]; reason: Reason | null; model: string | null; tokens: number | null; cost_estimate_cents: number | null; tools_called: string[]; tools_refused: string[]; proposals: string[]; trigger: Trigger; started_by: Who; definition_sha256: string | null; summary: string }

export function runViews(rows: readonly RunRow[], registry: readonly Agent[] = REGISTRY): RunView[] {
  const by = new Map<string, RunView>();
  const nameOf = (id: string) => registry.find((a) => a.id === id)?.name ?? (id === UNKNOWN_AGENT ? "Unknown agent" : id);
  for (const r of rows) {
    const v = by.get(r.run_id) ?? { run_id: r.run_id, agent_id: r.agent_id, agent: nameOf(r.agent_id), started: null, ended: null, duration_ms: null, outcome: r.outcome, reason: null, model: r.model, tokens: null, cost_estimate_cents: null, tools_called: [], tools_refused: [], proposals: [], trigger: r.trigger, started_by: r.started_by, definition_sha256: r.definition_sha256, summary: r.summary };
    if (r.event === "start") v.started = r.at;
    else {
      v.ended = r.at; v.outcome = r.outcome; v.reason = r.reason; v.summary = r.summary;
      v.tokens = r.tokens_in === null && r.tokens_out === null ? null : (r.tokens_in ?? 0) + (r.tokens_out ?? 0);
      v.cost_estimate_cents = r.cost_estimate_cents; v.tools_called = r.tools_called; v.tools_refused = r.tools_refused; v.proposals = r.proposals;
      if (v.started) v.duration_ms = Date.parse(r.at) - Date.parse(v.started);
    }
    by.set(r.run_id, v);
  }
  return [...by.values()].sort((x, y) => (y.ended ?? y.started ?? "").localeCompare(x.ended ?? x.started ?? ""));
}

export function filterRuns(views: readonly RunView[], raw: unknown, registry: readonly Agent[] = REGISTRY): RunView[] {
  const f = RunFilter.parse(raw ?? {});
  const agent = f.agent ? findAgent(f.agent, registry)?.id ?? f.agent : null;
  return views.filter((v) => (!agent || v.agent_id === agent) && (!f.outcome || v.outcome === f.outcome) && (!f.reason || v.reason === f.reason) && (!f.trigger || v.trigger.kind === f.trigger) && (!f.since || (v.ended ?? v.started ?? "") >= f.since)).slice(0, f.limit);
}

export type BoardStatus = "running" | "idle" | "paused" | "stopped" | "failed" | "retired" | "no_owner";
export interface BoardAgent {
  id: string; slug: string; name: string; job: string; never: string[]; role: Agent["role"]; model: string; tools: string[]; data: string[]; egress: string[];
  owner: string | null; may_touch_money: boolean; trigger: Agent["trigger"]; schedule: string | null; node: string | null; budget: Agent["budget"]; rate_per_minute: number; definition_sha256: string;
  status: BoardStatus; stop_reason: string | null; last_run: RunView | null; runs_today: number; runs_30d: number; failed_30d: number; refused_30d: number; error_rate_30d: string | null;
  /** The last 30 days, one entry per run: when and how it ended (the timeline's dots, P0 17). */
  timeline: { at: string; outcome: RunRow["outcome"] }[];
}

export function board(o: { rows: readonly RunRow[]; control: ControlState; now: Date; registry?: readonly Agent[] }): { agents: BoardAgent[]; totals: { running: number; paused: number; stopped: boolean; runs_today: number; refused_today: number; failed_today: number }; by_reason: Partial<Record<Reason, number>> } {
  const registry = o.registry ?? REGISTRY;
  const views = runViews(o.rows, registry);
  const today = o.now.toISOString().slice(0, 10), since = new Date(o.now.getTime() - 30 * 86_400_000).toISOString();
  const by_reason: Partial<Record<Reason, number>> = {};
  for (const v of views) if (v.reason && (v.ended ?? "") >= since) by_reason[v.reason] = (by_reason[v.reason] ?? 0) + 1;
  const agents = registry.map((a): BoardAgent => {
    const mine = views.filter((v) => v.agent_id === a.id);
    const recent = mine.filter((v) => (v.ended ?? v.started ?? "") >= since);
    const last = mine[0] ?? null;
    const failed = recent.filter((v) => v.outcome === "failed").length, refused = recent.filter((v) => v.outcome === "refused").length;
    const verdict = mayRun(a, o.control);
    const status: BoardStatus = !verdict.ok ? (verdict.reason === "retired" ? "retired" : verdict.reason === "no_owner" ? "no_owner" : o.control.global ? "stopped" : "paused") : last?.outcome === "running" ? "running" : last?.outcome === "failed" ? "failed" : "idle";
    return {
      id: a.id, slug: a.slug, name: a.name, job: a.job, never: [...a.never], role: a.role, model: a.model, tools: [...a.tools], data: [...a.data], egress: [...a.egress],
      owner: a.owner ? a.owner.title : null, may_touch_money: a.may_touch_money, trigger: a.trigger, schedule: a.schedule, node: a.node, budget: a.budget, rate_per_minute: a.rate_per_minute, definition_sha256: a.definition_sha256,
      status, stop_reason: verdict.ok ? null : verdict.detail, last_run: last,
      runs_today: mine.filter((v) => (v.started ?? v.ended ?? "").startsWith(today)).length, runs_30d: recent.length, failed_30d: failed, refused_30d: refused,
      error_rate_30d: recent.length ? `${Math.round((100 * failed) / recent.length)}%` : null,
      timeline: recent.slice(0, 200).map((v) => ({ at: v.ended ?? v.started ?? "", outcome: v.outcome })),
    };
  });
  const todays = views.filter((v) => (v.ended ?? v.started ?? "").startsWith(today));
  return { agents, totals: { running: agents.filter((x) => x.status === "running").length, paused: agents.filter((x) => x.status === "paused").length, stopped: !!o.control.global, runs_today: todays.length, refused_today: todays.filter((v) => v.outcome === "refused").length, failed_today: todays.filter((v) => v.outcome === "failed").length }, by_reason };
}
