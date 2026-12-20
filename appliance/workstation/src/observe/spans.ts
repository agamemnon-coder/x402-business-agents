// The Observability console's traces (ROADMAP-AGENTS P4 711 to 714, 717 to 724, 730, 737, 739, 740): every agent run in
// the hash-chained run ledger (../agentRuns.ts) as one OpenTelemetry trace, named by the GenAI semantic conventions:
// an `invoke_agent` span for the run, a `chat` span for its model with the token usage, an `execute_tool` span per tool
// the runner let through, and Purser's own code checks (registry, control, tool guard, egress, budget, loop, output
// cap) as `purser.check` spans with pass or refuse, so a refusal is visible in the waterfall.
//
// Built from ledger rows only, never from what a model said. A line that does not parse is refused (and counted), not
// guessed around. What a trace never holds: a prompt, a tool's arguments, a model's answer, a key, an account number.
// The run's summary (short, already scrubbed, and possibly a model's words) is a handle with its origin; its text is
// shown only in the drill-down to the ledger row, as text. Every string attribute is scrubbed again (scrubSecrets)
// before it is shown or exported.
//
// Timing: the ledger records when a run started and when it ended, not when each step happened. The run's span carries
// the ledger's times ("ledger"); its steps are placed in ledger order across the run ("placed"), and say so.
import { createHash } from "node:crypto";
import { z } from "zod";
import { type Agent, REGISTRY } from "../agentRegistry.js";
import { REASONS, type Reason, RunLine, type RunRow, scrubSecrets } from "../agentRuns.js";

/** The OpenTelemetry semantic conventions version these spans follow (P4 712: pinned, and recorded on every span). */
export const SEMCONV_VERSION = "1.37.0";
export const SCHEMA_URL = `https://opentelemetry.io/schemas/${SEMCONV_VERSION}`;
export const SCOPE = { name: "purser.workstation.agents", version: "1" } as const;

/** The GenAI conventions' attribute names used here, in one place (test/purser-os-ws-observe.test.ts holds them). */
export const GENAI = {
  operation: "gen_ai.operation.name",
  provider: "gen_ai.provider.name",
  agentId: "gen_ai.agent.id",
  agentName: "gen_ai.agent.name",
  agentDescription: "gen_ai.agent.description",
  requestModel: "gen_ai.request.model",
  inputTokens: "gen_ai.usage.input_tokens",
  outputTokens: "gen_ai.usage.output_tokens",
  toolName: "gen_ai.tool.name",
  toolType: "gen_ai.tool.type",
  conversationId: "gen_ai.conversation.id",
  errorType: "error.type",
} as const;
/** Every attribute key a span may carry: the GenAI names, error.type, and Purser's own under purser.*. */
export const ATTR_KEY = /^(gen_ai\.[a-z_]+(\.[a-z_]+)*|error\.type|purser\.[a-z_]+(\.[a-z_]+)*)$/;

export type AttrValue = string | number | boolean | string[];
export type SpanType = "agent" | "chat" | "tool" | "check";
export interface Span {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name: string;
  type: SpanType;
  kind: "internal" | "client";
  start_ms: number;
  /** null while the run is still running. */
  end_ms: number | null;
  status: "unset" | "ok" | "error";
  status_message: string;
  /** "ledger": the time is a ledger row's; "placed": in ledger order across the run (the ledger has no step times). */
  timing: "ledger" | "placed";
  attributes: Record<string, AttrValue>;
}
export interface Trace {
  trace_id: string;
  run_id: string;
  agent_id: string;
  agent: string;
  slug: string | null;
  outcome: RunRow["outcome"];
  reason: Reason | null;
  model: string | null;
  start_ms: number;
  end_ms: number | null;
  duration_ms: number | null;
  tokens: number | null;
  cost_estimate_cents: number | null;
  tools: string[];
  refusals: number;
  money_path: boolean;
  proposals: string[];
  trigger: string;
  /** The ledger rows behind this trace (their seq), for the drill-down. */
  ledger_seq: number[];
  spans: Span[];
}

/** A ledger line over this many characters is refused before it is parsed. */
export const LINE_CAP = 16 * 1024;
export interface ParsedLedger { rows: RunRow[]; refused: { line: number; why: string }[] }

/** The ledger's lines, each parsed strictly (RunLine); a line that does not is refused, never half-read. */
export function parseLedger(lines: readonly unknown[]): ParsedLedger {
  const rows: RunRow[] = [], refused: ParsedLedger["refused"] = [];
  lines.slice(0, 200_000).forEach((raw, i) => {
    if (typeof raw !== "string") { refused.push({ line: i + 1, why: "not text" }); return; }
    if (raw.length > LINE_CAP) { refused.push({ line: i + 1, why: "longer than a ledger line may be" }); return; }
    let j: unknown;
    try { j = JSON.parse(raw); } catch { refused.push({ line: i + 1, why: "not JSON" }); return; }
    const p = RunLine.safeParse(j);
    if (!p.success) { refused.push({ line: i + 1, why: "not a run row" }); return; }
    rows.push(p.data.row);
  });
  return { rows, refused };
}

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
export const traceIdOf = (runId: string) => hex(`purser/trace/v1|${runId}`).slice(0, 32);
/** Strings in a span: scrubbed of anything key-shaped, control characters out, short. */
export const clean = (s: string, n = 200) => [...scrubSecrets(String(s))].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").slice(0, n);
const cleanAttrs = (a: Record<string, AttrValue | null | undefined>): Record<string, AttrValue> => {
  const out: Record<string, AttrValue> = {};
  for (const [k, v] of Object.entries(a)) {
    if (v === null || v === undefined || !ATTR_KEY.test(k)) continue;
    out[k] = typeof v === "string" ? clean(v) : Array.isArray(v) ? v.slice(0, 200).map((x) => clean(x, 80)) : v;
  }
  return out;
};
export const providerOf = (model: string | null): string | null => (!model || model === "none" ? null : model.startsWith("claude-") ? "anthropic" : "purser.local");

/** The check a run's ending reason names (a guard that stopped it), or null when the reason is not a check's. */
const CHECK_OF: Partial<Record<Reason, string>> = { budget: "budget", timeout: "wall_time", loop: "loop", output_too_large: "output_cap", schema_refused: "schema", kill_switch: "control", retired: "control", no_owner: "control", not_registered: "registry", egress_refused: "egress", rate_limited: "rate", tool_refused: "tool_guard" };

/** One trace per run, from its start and end rows (P4 713). Runs in ledger order, newest first. */
export function tracesFromRows(rows: readonly RunRow[], o: { registry?: readonly Agent[]; now?: number } = {}): Trace[] {
  const registry = o.registry ?? REGISTRY, now = o.now ?? Date.now();
  const byRun = new Map<string, { start?: RunRow; end?: RunRow }>();
  for (const r of rows) { const e = byRun.get(r.run_id) ?? {}; if (r.event === "start") e.start ??= r; else e.end ??= r; byRun.set(r.run_id, e); }
  const out: Trace[] = [];
  for (const [runId, { start, end }] of byRun) {
    const last = end ?? start!;
    const agent = registry.find((a) => a.id === last.agent_id) ?? null;
    const name = agent?.name ?? "Unknown agent";
    const trace_id = traceIdOf(runId);
    const t0 = Date.parse((start ?? end)!.at), t1 = end ? Date.parse(end.at) : null;
    const tokens = last.tokens_in === null && last.tokens_out === null ? null : (last.tokens_in ?? 0) + (last.tokens_out ?? 0);
    const spans: Span[] = [];
    let n = 0;
    const mk = (p: Omit<Span, "trace_id" | "span_id" | "attributes" | "status_message"> & { attributes: Record<string, AttrValue | null | undefined>; status_message?: string }): Span => {
      const s: Span = { ...p, trace_id, span_id: hex(`${trace_id}|${n++}|${p.name}`).slice(0, 16), status_message: clean(p.status_message ?? "", 120), name: clean(p.name, 120), attributes: cleanAttrs({ "purser.semconv.version": SEMCONV_VERSION, "purser.run.id": runId, "purser.timing": p.timing, ...p.attributes }) };
      spans.push(s); return s;
    };
    const failed = last.outcome === "failed" || last.outcome === "refused";
    const root = mk({
      parent_span_id: null, name: `invoke_agent ${name}`, type: "agent", kind: "internal", start_ms: t0, end_ms: t1, timing: "ledger",
      status: last.outcome === "running" ? "unset" : failed ? "error" : "ok", status_message: failed ? `${last.outcome}: ${last.reason ?? ""}` : "",
      attributes: {
        [GENAI.operation]: "invoke_agent", [GENAI.agentId]: last.agent_id, [GENAI.agentName]: name, [GENAI.agentDescription]: agent?.job ?? null,
        [GENAI.requestModel]: last.model && last.model !== "none" ? last.model : null, [GENAI.provider]: providerOf(last.model),
        [GENAI.conversationId]: runId, [GENAI.inputTokens]: last.tokens_in, [GENAI.outputTokens]: last.tokens_out,
        [GENAI.errorType]: failed ? last.reason ?? "_OTHER" : null,
        "purser.run.outcome": last.outcome, "purser.run.reason": last.reason, "purser.trigger.kind": last.trigger.kind, "purser.trigger.ref": last.trigger.ref, "purser.started_by": last.started_by,
        "purser.cost_estimate_cents": last.cost_estimate_cents, "purser.agent.definition_sha256": last.definition_sha256, "purser.agent.slug": agent?.slug ?? null,
        "purser.money_path": agent?.may_touch_money ?? false, "purser.proposal.ids": last.proposals.length ? [...last.proposals] : null,
        "purser.ledger.seq": [start, end].filter((x): x is RunRow => !!x).map((x) => String(x.seq)),
        // P4 718: the summary as a handle with its origin; the text itself only in the drill-down to the row.
        "purser.summary.handle": `sha256:${hex(last.summary).slice(0, 16)}`, "purser.summary.origin": "run ledger (may quote a model)",
      },
    });
    const check = (checkName: string, verdict: "pass" | "refuse", at: number, end: number, timing: Span["timing"], subject: string | null, reason: string | null) => mk({
      parent_span_id: root.span_id, name: `purser.check ${checkName}`, type: "check", kind: "internal", start_ms: at, end_ms: end, timing,
      status: verdict === "pass" ? "ok" : "error", status_message: verdict === "refuse" ? `refused${reason ? `: ${reason}` : ""}` : "",
      attributes: { "purser.check.name": checkName, "purser.check.verdict": verdict, "purser.check.subject": subject, [GENAI.errorType]: verdict === "refuse" ? reason ?? "purser.check.refused" : null },
    });
    // At start the runner checks the registry, then the agent's control (kill switch, owner, retired).
    const atStart = !start && end && end.outcome === "refused" ? end.reason : null;
    check("registry", atStart === "not_registered" ? "refuse" : "pass", t0, t0, "ledger", null, atStart === "not_registered" ? atStart : null);
    if (atStart !== "not_registered") check("control", atStart && CHECK_OF[atStart] === "control" ? "refuse" : "pass", t0, t0, "ledger", null, atStart && CHECK_OF[atStart] === "control" ? atStart : null);
    if (start) {
      // The steps, in ledger order, placed across the run (the ledger records no step times).
      const steps: ((a: number, b: number) => void)[] = [];
      const model = last.model && last.model !== "none" ? last.model : null;
      if (model && tokens !== null) {
        const modelFailed = last.reason === "model_error";
        steps.push((a, b) => mk({ parent_span_id: root.span_id, name: `chat ${model}`, type: "chat", kind: "client", start_ms: a, end_ms: b, timing: "placed", status: modelFailed ? "error" : end ? "ok" : "unset", status_message: modelFailed ? "model_error" : "",
          attributes: { [GENAI.operation]: "chat", [GENAI.requestModel]: model, [GENAI.provider]: providerOf(model), [GENAI.inputTokens]: last.tokens_in, [GENAI.outputTokens]: last.tokens_out, [GENAI.errorType]: modelFailed ? "model_error" : null, "purser.cost_estimate_cents": last.cost_estimate_cents } }));
      }
      for (const tool of last.tools_called) steps.push((a, b) => mk({ parent_span_id: root.span_id, name: `execute_tool ${tool}`, type: "tool", kind: "internal", start_ms: a, end_ms: b, timing: "placed", status: "ok", attributes: { [GENAI.operation]: "execute_tool", [GENAI.toolName]: tool, [GENAI.toolType]: "function", "purser.check.verdict": "pass" } }));
      for (const r of last.tools_refused) steps.push((a, b) => { check(r === "egress" ? "egress" : r === "proposal" ? "sink" : "tool_guard", "refuse", a, b, "placed", r, r === "egress" ? "egress_refused" : "tool_refused"); });
      const ending = last.reason && last.outcome !== "running" ? CHECK_OF[last.reason] : undefined;
      const span = (t1 ?? Math.max(t0, now)) - t0, slot = steps.length ? span / (steps.length + (ending ? 1 : 0)) : 0;
      steps.forEach((f, i) => f(Math.round(t0 + i * slot), Math.round(t0 + (i + 1) * slot)));
      if (ending && t1 !== null) check(ending, "refuse", t1, t1, "ledger", null, last.reason);
    }
    out.push({
      trace_id, run_id: runId, agent_id: last.agent_id, agent: name, slug: agent?.slug ?? null, outcome: last.outcome, reason: last.reason, model: last.model,
      start_ms: t0, end_ms: t1, duration_ms: t1 === null ? null : Math.max(0, t1 - t0), tokens, cost_estimate_cents: last.cost_estimate_cents,
      tools: [...last.tools_called], refusals: spans.filter((s) => s.type === "check" && s.attributes["purser.check.verdict"] === "refuse").length,
      money_path: agent?.may_touch_money ?? false, proposals: [...last.proposals], trigger: clean(`${last.trigger.kind}: ${last.trigger.ref}`, 100),
      ledger_seq: [start, end].filter((x): x is RunRow => !!x).map((x) => x.seq), spans,
    });
  }
  return out.sort((a, b) => b.start_ms - a.start_ms || b.ledger_seq[0]! - a.ledger_seq[0]!);
}

// ---------------------------------------------------------------------------------------------------------------
// Search (P4 721), error groups (730) and metrics from spans (737)

export const TraceQuery = z.strictObject({
  q: z.string().max(80).optional(),
  agent: z.string().regex(/^[a-z0-9_-]{2,40}$/).optional(),
  outcome: z.enum(["running", "done", "failed", "refused"]).optional(),
  reason: z.enum(REASONS).optional(),
  tool: z.string().regex(/^[a-z][a-z0-9_.]{1,40}$/).optional(),
  model: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/).optional(),
  since: z.string().datetime().optional(),
  until: z.string().datetime().optional(),
  min_ms: z.number().int().min(0).max(86_400_000).optional(),
  refusals: z.boolean().optional(),
  money: z.boolean().optional(),
  run: z.string().regex(/^run_[0-9a-f]{16}$/).optional(),
  limit: z.number().int().min(1).max(1000).default(300),
});
export type TraceQuery = z.input<typeof TraceQuery>;

export function searchTraces(traces: readonly Trace[], q: z.output<typeof TraceQuery>): Trace[] {
  const words = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const since = q.since ? Date.parse(q.since) : null, until = q.until ? Date.parse(q.until) : null;
  return traces.filter((t) => {
    if (q.agent && t.slug !== q.agent) return false;
    if (q.outcome && t.outcome !== q.outcome) return false;
    if (q.reason && t.reason !== q.reason && !t.spans.some((s) => s.attributes[GENAI.errorType] === q.reason)) return false;
    if (q.tool && !t.tools.includes(q.tool) && !t.spans.some((s) => s.attributes["purser.check.subject"] === q.tool)) return false;
    if (q.model && t.model !== q.model) return false;
    if (since !== null && t.start_ms < since) return false;
    if (until !== null && t.start_ms > until) return false;
    if (q.min_ms !== undefined && (t.duration_ms ?? 0) < q.min_ms) return false;
    if (q.refusals && t.refusals === 0) return false;
    if (q.money && !t.money_path) return false;
    if (words.length) { const hay = [t.agent, t.slug ?? "", t.run_id, t.outcome, t.reason ?? "", t.model ?? "", t.trigger, ...t.tools, ...t.spans.map((s) => s.name)].join(" ").toLowerCase(); if (!words.every((w) => hay.includes(w))) return false; }
    return true;
  }).slice(0, q.limit);
}

export interface ErrorGroup { signature: string; outcome: string; reason: string | null; agent: string; count: number; first: string; last: string; example_run: string }
/** Failed and refused runs grouped by signature (outcome, reason, agent), with counts and first and last seen. */
export function errorGroups(traces: readonly Trace[]): ErrorGroup[] {
  const g = new Map<string, ErrorGroup>();
  for (const t of traces) {
    if (t.outcome !== "failed" && t.outcome !== "refused") continue;
    const sig = `${t.outcome}:${t.reason ?? "_"}:${t.slug ?? t.agent_id}`, at = new Date(t.end_ms ?? t.start_ms).toISOString();
    const e = g.get(sig);
    if (!e) g.set(sig, { signature: sig, outcome: t.outcome, reason: t.reason, agent: t.agent, count: 1, first: at, last: at, example_run: t.run_id });
    else { e.count++; if (at < e.first) e.first = at; if (at > e.last) { e.last = at; e.example_run = t.run_id; } }
  }
  return [...g.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
}

export interface AgentMetrics { agent: string; slug: string | null; runs: number; failed: number; refused: number; refusal_checks: number; p50_ms: number | null; p95_ms: number | null; tokens: number; cost_estimate_cents: number; tools: Record<string, number> }
const pct = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!; };
export function metricsOf(traces: readonly Trace[]): AgentMetrics[] {
  const m = new Map<string, Trace[]>();
  for (const t of traces) m.set(t.agent_id, [...(m.get(t.agent_id) ?? []), t]);
  return [...m.values()].map((ts) => {
    const d = ts.map((t) => t.duration_ms).filter((x): x is number => x !== null), tools: Record<string, number> = {};
    for (const t of ts) for (const x of t.tools) tools[x] = (tools[x] ?? 0) + 1;
    return { agent: ts[0]!.agent, slug: ts[0]!.slug, runs: ts.length, failed: ts.filter((t) => t.outcome === "failed").length, refused: ts.filter((t) => t.outcome === "refused").length, refusal_checks: ts.reduce((a, t) => a + t.refusals, 0), p50_ms: pct(d, 50), p95_ms: pct(d, 95), tokens: ts.reduce((a, t) => a + (t.tokens ?? 0), 0), cost_estimate_cents: ts.reduce((a, t) => a + (t.cost_estimate_cents ?? 0), 0), tools };
  }).sort((a, b) => b.runs - a.runs);
}

// ---------------------------------------------------------------------------------------------------------------
// OTLP JSON (P4 715, 739): the OpenTelemetry protocol's JSON encoding of the traces, scrubbed, for a file or a local
// collector. Strings are scrubbed once more here, so nothing key-shaped can reach a file even from a hand-made span.

type AnyValue = { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean } | { arrayValue: { values: { stringValue: string }[] } };
const anyValue = (v: AttrValue): AnyValue => typeof v === "string" ? { stringValue: clean(v) } : typeof v === "boolean" ? { boolValue: v } : typeof v === "number" ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : { arrayValue: { values: v.map((x) => ({ stringValue: clean(x, 80) })) } };
const nanos = (ms: number) => `${BigInt(Math.round(ms)) * 1_000_000n}`;

export const OtlpAttr = z.strictObject({ key: z.string().regex(ATTR_KEY).or(z.enum(["service.name", "service.version", "telemetry.sdk.name", "telemetry.sdk.language"])), value: z.union([z.strictObject({ stringValue: z.string().max(400) }), z.strictObject({ intValue: z.string().regex(/^-?\d{1,19}$/) }), z.strictObject({ doubleValue: z.number() }), z.strictObject({ boolValue: z.boolean() }), z.strictObject({ arrayValue: z.strictObject({ values: z.array(z.strictObject({ stringValue: z.string().max(200) })).max(200) }) })]) });
export const OtlpSpan = z.strictObject({ traceId: z.string().regex(/^[0-9a-f]{32}$/), spanId: z.string().regex(/^[0-9a-f]{16}$/), parentSpanId: z.string().regex(/^([0-9a-f]{16})?$/), name: z.string().max(200), kind: z.union([z.literal(1), z.literal(3)]), startTimeUnixNano: z.string().regex(/^\d{1,20}$/), endTimeUnixNano: z.string().regex(/^\d{1,20}$/), attributes: z.array(OtlpAttr).max(64), status: z.strictObject({ code: z.union([z.literal(0), z.literal(1), z.literal(2)]), message: z.string().max(200).optional() }) });
export const OtlpExport = z.strictObject({ resourceSpans: z.array(z.strictObject({ resource: z.strictObject({ attributes: z.array(OtlpAttr) }), scopeSpans: z.array(z.strictObject({ scope: z.strictObject({ name: z.string(), version: z.string() }), schemaUrl: z.string(), spans: z.array(OtlpSpan).max(100_000) })) })).max(1) });
export type OtlpExport = z.infer<typeof OtlpExport>;

/** The traces as an OTLP/JSON ExportTraceServiceRequest; a running run's span ends at `now`. */
export function toOtlp(traces: readonly Trace[], o: { now?: number; version?: string } = {}): OtlpExport {
  const now = o.now ?? Date.now();
  const spans = traces.flatMap((t) => t.spans.map((s) => ({
    traceId: s.trace_id, spanId: s.span_id, parentSpanId: s.parent_span_id ?? "", name: clean(s.name, 200), kind: (s.kind === "client" ? 3 : 1) as 1 | 3,
    startTimeUnixNano: nanos(s.start_ms), endTimeUnixNano: nanos(s.end_ms ?? Math.max(s.start_ms, now)),
    attributes: Object.entries(s.attributes).filter(([k]) => ATTR_KEY.test(k)).slice(0, 64).map(([key, v]) => ({ key, value: anyValue(v) })),
    status: { code: (s.status === "ok" ? 1 : s.status === "error" ? 2 : 0) as 0 | 1 | 2, ...(s.status === "error" && s.status_message ? { message: clean(s.status_message, 200) } : {}) },
  })));
  const out: OtlpExport = { resourceSpans: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "purser-workstation" } }, { key: "service.version", value: { stringValue: clean(o.version ?? "1", 40) } }, { key: "telemetry.sdk.name", value: { stringValue: "purser.observe" } }, { key: "telemetry.sdk.language", value: { stringValue: "nodejs" } }] }, scopeSpans: [{ scope: { ...SCOPE }, schemaUrl: SCHEMA_URL, spans }] }] };
  return OtlpExport.parse(out);
}
