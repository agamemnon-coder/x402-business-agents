// The Observability console behind purser-desk (observe.*): traces of agent runs, the desk's request log, the doctor's
// history, Purser's units, the machine's resources, and an OTLP/JSON export. Both backends use this one module (live.ts
// with the files under ~/.local/state/purser, branding/sample.ts in memory), so they cannot drift.
//
// Everything here reads. The one write is the export: a file the owner names, inside their home and outside its hidden
// folders, created new (never over another file), 0600. Nothing leaves the machine unless the owner configured a
// collector in ~/.config/purser/observe.json: loopback by default; another host only over HTTPS and only with
// allow_remote set there. Every body is parsed with zod; a body that does not fit is refused, never guessed.
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { verifyRunLedger } from "../agentRuns.js";
import type { Reply } from "../desk.js";
import type { doctorView } from "../doctor.js";
import type { RequestLog } from "./requestLog.js";
import { errorGroups, metricsOf, parseLedger, SEMCONV_VERSION, searchTraces, type Trace, TraceQuery, toOtlp, tracesFromRows } from "./spans.js";
import { doctorHistory, type Resources, type ServiceRow } from "./system.js";

export const OBSERVE_CALLS = ["observe.traces", "observe.requests", "observe.doctor", "observe.services", "observe.resources", "observe.export"] as const;
export type ObserveCall = (typeof OBSERVE_CALLS)[number];

export const ObserveConfig = z.strictObject({ v: z.literal(1), otlp_endpoint: z.string().url().max(200).optional(), allow_remote: z.boolean().default(false) });
export type ObserveConfig = z.infer<typeof ObserveConfig>;
export const CONFIG_FILE = ".config/purser/observe.json";

/** Where a collector export may go: nowhere unless configured; loopback, or HTTPS elsewhere with allow_remote. */
export function collectorTarget(raw: unknown): { ok: true; url: string } | { ok: false; reason: string } {
  if (raw === null || raw === undefined) return { ok: false, reason: "no collector is configured (~/.config/purser/observe.json): nothing leaves this machine" };
  const c = ObserveConfig.safeParse(raw);
  if (!c.success) return { ok: false, reason: "observe.json does not fit: { v: 1, otlp_endpoint, allow_remote }" };
  if (!c.data.otlp_endpoint) return { ok: false, reason: "no collector is configured (otlp_endpoint): nothing leaves this machine" };
  let u: URL;
  try { u = new URL(c.data.otlp_endpoint); } catch { return { ok: false, reason: "the collector's address is not a URL" }; }
  if (u.username || u.password || u.search || u.hash) return { ok: false, reason: "the collector's address may not carry a user, a password, a query or a fragment" };
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "the collector speaks HTTP or HTTPS only" };
  const loop = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (!loop && !(c.data.allow_remote && u.protocol === "https:")) return { ok: false, reason: "a collector off this machine needs HTTPS and allow_remote in observe.json" };
  if (!/\/v1\/traces$/.test(u.pathname)) return { ok: false, reason: "the collector's path must end in /v1/traces (OTLP/HTTP)" };
  return { ok: true, url: u.toString() };
}

/** The file an export goes to: inside the home, no hidden folder, a .json name; the default under ~/Purser/Traces. */
export function exportPath(home: string, raw: unknown, now: Date): { ok: true; path: string } | { ok: false; reason: string } {
  const def = join("Purser", "Traces", `traces-${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}.otlp.json`);
  const p = raw === undefined || raw === null || raw === "" ? def : raw;
  if (typeof p !== "string" || p.length > 200 || !/^[A-Za-z0-9 ._/~-]+$/.test(p)) return { ok: false, reason: "a file name of letters, digits, spaces, dots, dashes and slashes" };
  const rel = p.startsWith("~/") ? p.slice(2) : p;
  const full = resolve(home, rel), r = relative(home, full);
  if (!r || r.startsWith("..") || isAbsolute(r)) return { ok: false, reason: "the export stays inside your home folder" };
  if (r.split(sep).some((s) => s.startsWith("."))) return { ok: false, reason: "not into a hidden folder or file" };
  if (!full.endsWith(".json")) return { ok: false, reason: "the export is a .json file" };
  return { ok: true, path: full };
}

const ExportBody = z.strictObject({ to: z.enum(["file", "collector"]).default("file"), path: z.string().max(200).optional(), query: TraceQuery.optional(), runs: z.array(z.string().regex(/^run_[0-9a-f]{16}$/)).max(1000).optional() });
const RequestsBody = z.strictObject({ route: z.string().max(80).optional(), min_status: z.number().int().min(100).max(599).optional(), limit: z.number().int().min(1).max(2000).optional() });
const DoctorBody = z.strictObject({ run: z.boolean().optional() });
const Empty = z.strictObject({});

export interface ObserveDeps {
  /** The run ledger's lines (agent-runs.jsonl). */
  lines: () => readonly string[];
  requests: RequestLog;
  services: () => ServiceRow[];
  resources: () => Resources;
  doctor: { latest: () => ReturnType<typeof doctorView>; run?: () => Promise<ReturnType<typeof doctorView>>; lines: () => string[]; append: (line: string) => void };
  home: string;
  /** Write a new file (flag wx, 0600), making its folder (0700). */
  writeNew: (path: string, text: string) => void;
  config: () => unknown;
  /** POST to the configured collector; only ever called with collectorTarget's answer. */
  post: (url: string, body: string) => Promise<number>;
  now?: () => Date;
  version?: string;
  sample?: boolean;
}

const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });
const body = (b: unknown) => (b === null || b === undefined ? {} : b);
/** A trace without its spans, for the list. */
const row = (t: Trace) => { const { spans, ...rest } = t; return { ...rest, spans: spans.length }; };

export function observeOps(d: ObserveDeps) {
  const now = d.now ?? (() => new Date());
  const all = () => { const lines = d.lines(), parsed = parseLedger(lines), v = verifyRunLedger(lines.filter((l): l is string => typeof l === "string")); return { traces: tracesFromRows(parsed.rows, { now: now().getTime() }), refused: parsed.refused, verified: v.ok, problem: v.ok ? null : `line ${v.seq}: ${v.reason}`, rows: parsed.rows }; };
  const calls: { [K in ObserveCall]: (b: unknown) => Promise<Reply> } = {
    "observe.traces": async (b) => {
      const q = TraceQuery.safeParse(body(b));
      if (!q.success) return no("bad_query", "the search does not fit: q, agent, outcome, reason, tool, model, since, until, min_ms, refusals, money, run, limit");
      const a = all(), found = searchTraces(a.traces, q.data);
      const sel = q.data.run ? a.traces.find((t) => t.run_id === q.data.run) ?? null : found[0] ?? null;
      return ok({
        semconv: SEMCONV_VERSION, sample: !!d.sample, total: a.traces.length, traces: found.map(row), selected: sel,
        // The drill-down: the ledger rows behind the selected trace, as they are (the summary shown as text only).
        ledger_rows: sel ? a.rows.filter((r) => sel.ledger_seq.includes(r.seq)) : [],
        groups: errorGroups(a.traces), metrics: metricsOf(a.traces),
        ledger: { rows: a.rows.length, refused: a.refused.length, refused_lines: a.refused.slice(0, 20), verified: a.verified, problem: a.problem },
      });
    },
    "observe.requests": async (b) => {
      const q = RequestsBody.safeParse(body(b));
      if (!q.success) return no("bad_query", "route, min_status, limit");
      return ok({ entries: d.requests.list(q.data), stats: d.requests.stats(), sample: !!d.sample });
    },
    "observe.doctor": async (b) => {
      const q = DoctorBody.safeParse(body(b));
      if (!q.success) return no("bad_query", "run: true or nothing");
      let latest = d.doctor.latest();
      if (q.data.run) { if (!d.doctor.run) return no("unavailable", "the doctor cannot run here"); latest = await d.doctor.run(); }
      return ok({ latest, history: doctorHistory({ lines: d.doctor.lines, append: d.doctor.append, latest }), sample: !!d.sample }, q.data.run ? "purser doctor ran (read-only)" : undefined);
    },
    "observe.services": async (b) => { if (!Empty.safeParse(body(b)).success) return no("bad_query", "nothing to send"); return ok({ at: now().toISOString(), units: d.services(), sample: !!d.sample }); },
    "observe.resources": async (b) => { if (!Empty.safeParse(body(b)).success) return no("bad_query", "nothing to send"); return ok(d.resources()); },
    "observe.export": async (b) => {
      const q = ExportBody.safeParse(body(b));
      if (!q.success) return no("bad_export", "to (file or collector), path, query, runs");
      const a = all();
      const picked = q.data.runs ? a.traces.filter((t) => q.data.runs!.includes(t.run_id)) : searchTraces(a.traces, TraceQuery.parse(q.data.query ?? {}));
      const otlp = toOtlp(picked, { now: now().getTime(), version: d.version }), text = JSON.stringify(otlp);
      const spans = otlp.resourceSpans[0]?.scopeSpans[0]?.spans.length ?? 0;
      if (q.data.to === "collector") {
        const t = collectorTarget(d.config());
        if (!t.ok) return no("not_configured", t.reason);
        const status = await d.post(t.url, text).catch(() => 0);
        return status >= 200 && status < 300 ? ok({ to: "collector", spans, traces: picked.length }, `${picked.length} traces (${spans} spans) sent to the configured collector`) : no("collector", `the collector answered ${status || "nothing"}`);
      }
      const p = exportPath(d.home, q.data.path, now());
      if (!p.ok) return no("bad_path", p.reason);
      try { d.writeNew(p.path, text); } catch (e) { return no("not_written", (e as NodeJS.ErrnoException).code === "EEXIST" ? "that file already exists: choose another name" : "the file could not be written"); }
      return ok({ to: "file", path: p.path, spans, traces: picked.length, bytes: Buffer.byteLength(text) }, d.sample ? `Sample: ${picked.length} traces (${spans} spans) as OTLP JSON; nothing was written` : `${picked.length} traces (${spans} spans) written to ${p.path}`);
    },
  };
  return { calls };
}
