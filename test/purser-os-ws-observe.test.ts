// Purser OS Workstation's Observability console (appliance/workstation/ROADMAP-AGENTS.md P4): agent runs from the
// hash-chained run ledger as OpenTelemetry spans named by the GenAI semantic conventions (with Purser's code checks as
// spans, a refusal visible), secrets scrubbed before anything is shown or exported, malformed input refused, the
// desk's request log without bodies or queries, the doctor's history, units and resources parsed from stand-ins, and
// an export that writes only a new file inside the home and sends nothing unless a collector is configured.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ACTIONS, APPS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import { OPEN, pause } from "../appliance/workstation/src/agentControl.js";
import { sampleLedger } from "../appliance/workstation/src/agentOps.js";
import { createRunLedger, createRunner } from "../appliance/workstation/src/agentRuns.js";
import { createDesk } from "../appliance/workstation/src/desk.js";
import { collectorTarget, exportPath, OBSERVE_CALLS, observeOps, type ObserveDeps } from "../appliance/workstation/src/observe/ops.js";
import { createRequestLog, routeOf } from "../appliance/workstation/src/observe/requestLog.js";
import { ATTR_KEY, errorGroups, GENAI, metricsOf, OtlpExport, parseLedger, SCHEMA_URL, SEMCONV_VERSION, searchTraces, toOtlp, TraceQuery, tracesFromRows } from "../appliance/workstation/src/observe/spans.js";
import { doctorHistory, readBattery, readGpus, serviceRows, type SysFs } from "../appliance/workstation/src/observe/system.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { SAMPLE_SYSFS } from "../appliance/workstation/branding/sampleObserve.js";

const WS = join(import.meta.dirname, "..", "appliance", "workstation");
const NOW = Date.parse("2026-12-19T09:00:00Z");
const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-observe-")); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
// Canaries made from parts (no key-shaped literal sits in this file).
const CANARY_SK = `sk-${"canary".repeat(4)}`;
const CANARY_AKIA = `AKIA${"CANARY0123456789".toUpperCase()}`;
const CANARY_HEX = "c0ffee".repeat(8);

function sampleTraces() { return tracesFromRows(sampleLedger(new Date(NOW)).rows(), { now: NOW }); }
function deps(over: Partial<ObserveDeps> = {}): ObserveDeps & { posts: string[]; written: Map<string, string> } {
  const posts: string[] = [], written = new Map<string, string>();
  const ledger = sampleLedger(new Date(NOW));
  return {
    posts, written,
    lines: () => ledger.lines(), requests: createRequestLog(), services: () => [], resources: () => { throw new Error("not in this test"); },
    doctor: { latest: () => null, lines: () => [], append: () => undefined }, home: "/home/owner",
    writeNew: (p, t) => { if (written.has(p)) throw Object.assign(new Error("exists"), { code: "EEXIST" }); written.set(p, t); },
    config: () => null, post: async (url, body) => { posts.push(`${url} ${body.length}`); return 200; }, now: () => new Date(NOW),
    ...over,
  };
}

describe("agent runs as OpenTelemetry GenAI spans", () => {
  it("one trace per run; the run is invoke_agent, the model a chat span with token usage, each tool an execute_tool span", () => {
    const traces = sampleTraces();
    expect(traces.length).toBe(8);
    const inbox = traces.find((t) => t.slug === "inbox-triage")!;
    const root = inbox.spans[0]!;
    expect(root.name).toBe("invoke_agent Inbox triage");
    expect(root.parent_span_id).toBeNull();
    expect(root.attributes).toMatchObject({ [GENAI.operation]: "invoke_agent", [GENAI.agentId]: inbox.agent_id, [GENAI.agentName]: "Inbox triage", [GENAI.conversationId]: inbox.run_id, [GENAI.inputTokens]: 8100, [GENAI.outputTokens]: 900 });
    expect(root.attributes["purser.proposal.ids"]).toEqual(inbox.proposals);
    const chat = inbox.spans.find((s) => s.type === "chat")!;
    expect(chat.name).toMatch(/^chat claude-/);
    expect(chat.kind).toBe("client");
    expect(chat.attributes).toMatchObject({ [GENAI.operation]: "chat", [GENAI.provider]: "anthropic", [GENAI.inputTokens]: 8100, [GENAI.outputTokens]: 900 });
    expect(chat.attributes[GENAI.requestModel]).toBe(inbox.model);
    const tools = inbox.spans.filter((s) => s.type === "tool");
    expect(tools.map((s) => s.name)).toEqual(["execute_tool inbox.read"]);
    // Inbox triage has no payment tool: the runner refused it, and the refusal is a check span naming the tool.
    expect(inbox.spans.filter((s) => s.type === "check").map((s) => `${s.attributes["purser.check.name"]}:${s.attributes["purser.check.verdict"]}:${s.attributes["purser.check.subject"] ?? ""}`)).toEqual(["registry:pass:", "control:pass:", "tool_guard:refuse:payment.propose"]);
    for (const s of tools) expect(s.attributes).toMatchObject({ [GENAI.operation]: "execute_tool", [GENAI.toolType]: "function" });
    expect(tools.map((s) => s.attributes[GENAI.toolName])).toEqual(["inbox.read"]);
    // Every span: the pinned conventions' version, only known keys, children under the run, one trace id.
    for (const t of traces) for (const s of t.spans) {
      expect(s.attributes["purser.semconv.version"]).toBe(SEMCONV_VERSION);
      for (const k of Object.keys(s.attributes)) expect(k, k).toMatch(ATTR_KEY);
      expect(Object.keys(s.attributes)).not.toContain("gen_ai.system");
      expect(s.trace_id).toBe(t.trace_id);
      if (s.type !== "agent") expect(s.parent_span_id).toBe(t.spans[0]!.span_id);
      if (s.attributes[GENAI.operation]) expect(["invoke_agent", "chat", "execute_tool"]).toContain(s.attributes[GENAI.operation]);
    }
    // A code-only agent has no chat span and no model attributes.
    const checker = traces.find((t) => t.slug === "checker")!;
    expect(checker.spans.some((s) => s.type === "chat")).toBe(false);
    expect(checker.spans[0]!.attributes[GENAI.requestModel]).toBeUndefined();
    // Ids are stable: the same ledger gives the same trace and span ids.
    expect(sampleTraces().map((t) => t.spans.map((s) => s.span_id))).toEqual(traces.map((t) => t.spans.map((s) => s.span_id)));
  });

  it("Purser's checks are spans with pass or refuse: egress, the loop guard, the kill switch, the registry", () => {
    const traces = sampleTraces();
    const verdicts = (slug: string) => traces.find((t) => t.slug === slug)!.spans.filter((s) => s.type === "check").map((s) => `${s.attributes["purser.check.name"]}:${s.attributes["purser.check.verdict"]}`);
    expect(verdicts("reader")).toEqual(["registry:pass", "control:pass"]);
    expect(verdicts("ci-doctor")).toContain("egress:refuse");
    const ci = traces.find((t) => t.slug === "ci-doctor")!;
    expect(ci.spans.find((s) => s.type === "chat")!.status).toBe("error");
    expect(ci.spans[0]!.attributes[GENAI.errorType]).toBe("model_error");
    expect(verdicts("dependency-watcher")).toContain("loop:refuse");
    expect(traces.find((t) => t.slug === "defense-research")!.outcome).toBe("running");

    let t = NOW, n = 0, control = OPEN;
    const ledger = createRunLedger({ now: () => new Date(t) });
    const runner = createRunner({ ledger, control: () => control, now: () => t, id: () => (n++).toString(16).padStart(16, "0") });
    runner.start("no-such-agent", { kind: "person", ref: "operator" }, "operator");
    control = pause(OPEN, "all", "operator", "incident", new Date(t));
    runner.start("reader", { kind: "person", ref: "operator" }, "operator");
    control = OPEN; t += 1000;
    const s = runner.start("reader", { kind: "person", ref: "operator" }, "operator");
    if (!s.ok) throw new Error(s.detail);
    s.run.usage(40_000, 2000); // over the reader's token budget: the run ends
    const [budget, killed, unknown] = tracesFromRows(ledger.rows(), { now: t });
    const v = (x: typeof budget) => x!.spans.filter((y) => y.type === "check").map((y) => `${y.attributes["purser.check.name"]}:${y.attributes["purser.check.verdict"]}`);
    expect(v(unknown)).toEqual(["registry:refuse"]);
    expect(unknown!.agent).toBe("Unknown agent");
    expect(v(killed)).toEqual(["registry:pass", "control:refuse"]);
    expect(killed!.spans[0]!.status).toBe("error");
    expect(v(budget)).toEqual(["registry:pass", "control:pass", "budget:refuse"]);
    expect(budget!.refusals).toBe(1);
    expect(errorGroups(tracesFromRows(ledger.rows())).map((g) => g.signature).sort()).toEqual(["failed:budget:reader", "refused:kill_switch:reader", "refused:not_registered:agt_000000000000"]);
  });

  it("search, filters and per-agent metrics come from the spans", () => {
    const traces = sampleTraces();
    const q = (x: unknown) => searchTraces(traces, TraceQuery.parse(x));
    expect(q({ outcome: "failed" }).map((t) => t.slug).sort()).toEqual(["ci-doctor", "dependency-watcher"]);
    expect(q({ refusals: true }).map((t) => t.slug).sort()).toEqual(["ci-doctor", "dependency-watcher", "inbox-triage"]);
    expect(q({ tool: "payment.propose" }).map((t) => t.slug).sort()).toEqual(["inbox-triage", "payer"]);
    expect(q({ money: true }).every((t) => t.money_path)).toBe(true);
    expect(q({ q: "egress" }).map((t) => t.slug)).toEqual(["ci-doctor"]);
    expect(q({ reason: "loop" }).map((t) => t.slug)).toEqual(["dependency-watcher"]);
    expect(q({ limit: 2 })).toHaveLength(2);
    const m = metricsOf(traces).find((x) => x.slug === "dependency-watcher")!;
    expect(m).toMatchObject({ runs: 1, failed: 1, refusal_checks: 1 });
    expect(m.tools["advisories.read"]).toBe(3);
  });
});

describe("secrets never reach a span, the page or an export", () => {
  it("a key-shaped trigger, a summary or a hand-made attribute is scrubbed; the summary is a handle with its origin", () => {
    let t = NOW, n = 0;
    const ledger = createRunLedger({ now: () => new Date(t) });
    const runner = createRunner({ ledger, control: () => OPEN, now: () => t, id: () => (n++).toString(16).padStart(16, "0") });
    const s = runner.start("reader", { kind: "event", ref: `invoice ${CANARY_SK}` }, "system");
    if (!s.ok) throw new Error(s.detail);
    t += 500;
    s.run.end("done", `read ${CANARY_AKIA} and ${CANARY_HEX}`);
    expect(ledger.lines().join("\n")).toContain(CANARY_SK); // the trigger is in the ledger as written
    const traces = tracesFromRows(ledger.rows());
    const shown = JSON.stringify(traces);
    for (const c of [CANARY_SK, CANARY_AKIA, CANARY_HEX]) expect(shown).not.toContain(c);
    expect(traces[0]!.spans[0]!.attributes["purser.summary.handle"]).toMatch(/^sha256:[0-9a-f]{16}$/);
    expect(traces[0]!.spans[0]!.attributes["purser.summary.origin"]).toMatch(/model/);
    expect(shown).not.toContain("read [key removed]"); // the summary's text is not in a span at all
    // A span changed by hand after it was built is scrubbed again on export.
    traces[0]!.spans[1]!.attributes["purser.check.subject"] = `x ${CANARY_SK}`;
    traces[0]!.spans[1]!.attributes["purser.proposal.ids"] = [CANARY_HEX];
    const otlp = JSON.stringify(toOtlp(traces, { now: t }));
    for (const c of [CANARY_SK, CANARY_AKIA, CANARY_HEX]) expect(otlp).not.toContain(c);
  });
});

describe("malformed input is refused, never half-read", () => {
  it("a ledger line that is not a run row is refused and counted; the rest stays", () => {
    const good = sampleLedger(new Date(NOW)).lines();
    const p = parseLedger([good[0]!, "not json", JSON.stringify({ row: { schema: "x" } }), "x".repeat(20_000), 42, good[1]!]);
    expect(p.rows).toHaveLength(2);
    expect(p.refused.map((r) => r.why)).toEqual(["not JSON", "not a run row", "longer than a ledger line may be", "not text"]);
  });
  it("the console's calls refuse a body that does not fit", async () => {
    const o = observeOps(deps());
    expect((await o.calls["observe.traces"]({ agent: "Robert'); DROP" })).ok).toBe(false);
    expect((await o.calls["observe.traces"]({ q: "x", extra: 1 })).ok).toBe(false);
    expect((await o.calls["observe.traces"]({ limit: 10_000 })).ok).toBe(false);
    expect((await o.calls["observe.requests"]({ min_status: "500" })).ok).toBe(false);
    expect((await o.calls["observe.doctor"]({ run: "yes" })).ok).toBe(false);
    expect((await o.calls["observe.services"]({ unit: "x" })).ok).toBe(false);
    expect((await o.calls["observe.export"]({ to: "s3" })).ok).toBe(false);
    const r = await o.calls["observe.traces"]({ outcome: "failed" });
    expect(r.ok).toBe(true);
    const d = (r as { data: { traces: { slug: string }[]; ledger: { verified: boolean }; semconv: string; ledger_rows: { seq: number }[] } }).data;
    expect(d.traces.map((t) => t.slug).sort()).toEqual(["ci-doctor", "dependency-watcher"]);
    expect(d.ledger.verified).toBe(true);
    expect(d.semconv).toBe(SEMCONV_VERSION);
    expect(d.ledger_rows.length).toBeGreaterThan(0); // the drill-down to the ledger rows
  });
  it("an export path outside the home, into a hidden folder or not .json is refused", () => {
    const now = new Date(NOW);
    expect(exportPath("/home/owner", undefined, now)).toEqual({ ok: true, path: "/home/owner/Purser/Traces/traces-20261219T090000.otlp.json" });
    expect(exportPath("/home/owner", "~/Desktop/run.json", now)).toEqual({ ok: true, path: "/home/owner/Desktop/run.json" });
    for (const bad of ["../etc/x.json", "/etc/passwd.json", "~/.ssh/authorized_keys.json", ".config/purser/observe.json", "a/../../b.json", "notes.txt", "a;rm.json", 7]) expect(exportPath("/home/owner", bad, now).ok, String(bad)).toBe(false);
  });
});

describe("no network export unless configured", () => {
  it("collectorTarget: nothing configured, nothing sent; loopback allowed; another host only over HTTPS with allow_remote", () => {
    expect(collectorTarget(null).ok).toBe(false);
    expect(collectorTarget({ v: 1 }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://127.0.0.1:4318/v1/traces" })).toEqual({ ok: true, url: "http://127.0.0.1:4318/v1/traces" });
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://collector.example/v1/traces" }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "https://collector.example/v1/traces" }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "https://collector.example/v1/traces", allow_remote: true }).ok).toBe(true);
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://collector.example/v1/traces", allow_remote: true }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://u:p@127.0.0.1:4318/v1/traces" }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://127.0.0.1:4318/v1/traces?token=x" }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "file:///etc/v1/traces" }).ok).toBe(false);
    expect(collectorTarget({ v: 1, otlp_endpoint: "http://127.0.0.1:4318/v1/traces", extra: true }).ok).toBe(false);
  });
  it("export to the collector without configuration is refused and posts nothing; a file export posts nothing either", async () => {
    const d = deps();
    const o = observeOps(d);
    const r = await o.calls["observe.export"]({ to: "collector" });
    expect(r).toMatchObject({ ok: false, code: "not_configured" });
    expect((await o.calls["observe.export"]({})).ok).toBe(true);
    expect(d.posts).toEqual([]);
    const text = [...d.written.values()][0]!;
    const parsed = OtlpExport.parse(JSON.parse(text));
    expect(parsed.resourceSpans[0]!.scopeSpans[0]!.schemaUrl).toBe(SCHEMA_URL);
    expect(parsed.resourceSpans[0]!.scopeSpans[0]!.spans.length).toBeGreaterThan(20);
    // The same name again is refused: an export never overwrites a file.
    expect(await o.calls["observe.export"]({})).toMatchObject({ ok: false, code: "not_written" });
  });
  it("with a loopback collector configured, one POST of OTLP JSON to exactly that address", async () => {
    const d = deps({ config: () => ({ v: 1, otlp_endpoint: "http://127.0.0.1:4318/v1/traces" }) });
    const r = await observeOps(d).calls["observe.export"]({ to: "collector", query: { outcome: "failed" } });
    expect(r.ok).toBe(true);
    expect(d.posts).toHaveLength(1);
    expect(d.posts[0]).toMatch(/^http:\/\/127\.0\.0\.1:4318\/v1\/traces \d+$/);
  });
  it("a real file export lands new, 0600, inside the home", async () => {
    const home = temp();
    const o = observeOps(deps({ home, writeNew: (p, t) => { writeFileSync(p, t, { flag: "wx", mode: 0o600 }); } }));
    writeFileSync(join(home, "taken.json"), "{}");
    expect(await o.calls["observe.export"]({ path: "taken.json" })).toMatchObject({ ok: false, code: "not_written" });
    expect(readFileSync(join(home, "taken.json"), "utf8")).toBe("{}");
    expect((await o.calls["observe.export"]({ path: "runs.json", query: { agent: "reader" } })).ok).toBe(true);
    expect(existsSync(join(home, "runs.json"))).toBe(true);
    expect(statSync(join(home, "runs.json")).mode & 0o777).toBe(0o600);
    expect(OtlpExport.safeParse(JSON.parse(readFileSync(join(home, "runs.json"), "utf8"))).success).toBe(true);
  });
});

describe("the desk's request log: method, route, status, duration; no body, no query", () => {
  it("routes are fixed shapes: a token in a URL or an odd path never lands in the log", () => {
    expect(routeOf("/api/read/state?x=1")).toBe("/api/read/state");
    expect(routeOf(`/api/call?token=${CANARY_SK}`)).toBe("/api/call");
    expect(routeOf(`/${CANARY_SK}`)).toBe("(other)");
    expect(routeOf("/api/read/../../etc/passwd")).toBe("/api/(other)");
    expect(routeOf("/observe.js")).toBe("/observe.js");
    const log = createRequestLog(3);
    for (let i = 0; i < 5; i++) log.record({ method: "GET", url: `/api/read/state?k=${CANARY_SK}`, status: 200, ms: i });
    log.record({ method: "BREW", url: "/", status: 999, ms: -4 });
    expect(log.list()).toHaveLength(3);
    expect(log.list()[0]).toMatchObject({ method: "OTHER", status: 0, ms: 0 });
    expect(JSON.stringify(log.list())).not.toContain(CANARY_SK);
  });
  it("through the real server: each request is logged with its call id, and the console reads it", async () => {
    const log = createRequestLog();
    const server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW), port: 0, requestLog: log });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    server.close();
    const s2 = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW), port, requestLog: log });
    await new Promise<void>((r) => s2.listen(port, "127.0.0.1", r));
    const post = (body: unknown) => new Promise<Record<string, unknown>>((resolve) => { const t = JSON.stringify(body); const r = request({ host: "127.0.0.1", port, path: "/api/call?secret=1", method: "POST", headers: { host: `127.0.0.1:${port}`, "x-purser-desk": "1", origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(JSON.parse(b) as Record<string, unknown>)); }); r.end(t); });
    const r = await post({ id: "observe.traces", body: { q: CANARY_SK } });
    expect(r.ok).toBe(true);
    await post({ id: "observe.resources", body: {} });
    s2.close();
    const entries = log.list();
    expect(entries.map((e) => `${e.method} ${e.route} ${e.status} ${e.call}`)).toEqual(["POST /api/call 200 observe.resources", "POST /api/call 200 observe.traces"]);
    expect(JSON.stringify(entries)).not.toMatch(/secret|canary/);
    expect(log.stats().routes[0]).toMatchObject({ route: "/api/call", count: 2, errors: 0 });
  });
});

describe("the machine: units, resources, the doctor's history", () => {
  it("units from systemctl show: restarts, memory, CPU; a missing unit is said, not invented", () => {
    const out = ["Id=a.service", "LoadState=loaded", "ActiveState=active", "SubState=running", "Result=success", "NRestarts=5", "MainPID=42", "MemoryCurrent=52428800", "CPUUsageNSec=1500000000", "ActiveEnterTimestamp=Sat 2026-12-19 08:00:00 UTC", "", "Id=b.socket", "LoadState=loaded", "ActiveState=failed", "MemoryCurrent=18446744073709551615", "NRestarts=x"].join("\n");
    const [a, b, c] = serviceRows(out, ["a.service", "b.socket", "c.timer"], "system");
    expect(a).toMatchObject({ restarts: 5, pid: 42, memory_mb: 50, cpu_s: 1.5, level: "warn" });
    expect(b).toMatchObject({ active: "failed", memory_mb: null, restarts: null, level: "bad" });
    expect(c).toMatchObject({ load: "not-found", level: "bad" });
  });
  it("GPU and battery from /sys; what a driver does not say is null", () => {
    expect(readGpus(SAMPLE_SYSFS)).toEqual([{ card: "card0", vendor: "Intel", busy_percent: null, vram_used_mb: null, vram_total_mb: null, freq_mhz: 650, max_freq_mhz: 1300 }]);
    expect(readBattery(SAMPLE_SYSFS)).toEqual({ name: "BAT0", percent: 82, status: "Discharging", power_w: 7.42, health_percent: 89.7 });
    const none: SysFs = { read: () => "", list: () => [] };
    expect(readGpus(none)).toEqual([]);
    expect(readBattery(none)).toBeNull();
  });
  it("the doctor's history keeps each new result once and skips a line that does not parse", () => {
    const lines: string[] = ["garbage", JSON.stringify({ at: "x", nope: 1 })];
    const latest = { at: "2026-12-19T08:00:00Z", as: "user", overall: "warn" as const, summary: { ok: 40, warn: 1, bad: 0 }, problems: [{ id: "cred.x", group: "credentials" as const, level: "warn" as const, label: "X", detail: "d" }] };
    const h1 = doctorHistory({ lines: () => lines, append: (l) => lines.push(l), latest });
    const h2 = doctorHistory({ lines: () => lines, append: (l) => lines.push(l), latest });
    expect(h1).toHaveLength(1);
    expect(h2).toHaveLength(1);
    expect(lines).toHaveLength(3);
    expect(h2[0]!.problems).toEqual([{ id: "cred.x", level: "warn", label: "X" }]);
  });
});

describe("the console in the registry, the page and both backends", () => {
  it("one app, every view a call (so the palette reaches each), handled by the sample backend", async () => {
    expect(APPS).toContain("observe");
    for (const c of OBSERVE_CALLS) { expect(CALL_IDS).toContain(c); expect(ACTIONS.find((a) => a.id === `call.${c}`)!.gate).toBe("none"); }
    const desk = readFileSync(join(WS, "ui/desk.js"), "utf8"), page = readFileSync(join(WS, "ui/observe.js"), "utf8"), html = readFileSync(join(WS, "ui/index.html"), "utf8");
    expect(desk).toMatch(/\["observe", viewObserve\]/);
    expect(html).toContain('<script src="/observe.js" defer></script>');
    expect(page).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    for (const c of OBSERVE_CALLS) expect(page).toContain(`"${c}"`);
    expect(page).toMatch(/k\.act\("call\." \+ v\[2\]/);
    const b = sampleBackend(NOW);
    for (const c of OBSERVE_CALLS) expect((await b.calls[c]({}, { role: "operator" })).ok, c).toBe(true);
    const res = await b.calls["observe.resources"]({}, { role: "operator" });
    expect((res as { data: { gpu: unknown[]; battery: unknown; sample: boolean } }).data).toMatchObject({ sample: true, battery: { name: "BAT0" } });
  });
});
