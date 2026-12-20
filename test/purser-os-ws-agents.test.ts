// Purser OS Workstation, the agent army (appliance/workstation/ROADMAP-AGENTS.md P0): the registry is the one source of
// truth and an agent outside it cannot start; every run is a row of an append-only, hash-chained (and signed) ledger
// that finds a changed or removed line; the kill switch refuses new runs and stops running ones until the owner resumes
// through the gate (PIN and key); no agent tool, call or page reaches an approval or a payment; and what an agent wrote
// is shown as text, never as markup. Success and refusal, for each.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { CURRENT_MODELS } from "../src/claude/models.js";
import { ACTIONS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import { AGENT_CONTROL_FILE, OPEN, lift, loadControl, mayRun, onlyTightens, pause, resume, type ControlState } from "../appliance/workstation/src/agentControl.js";
import { hashPin } from "../appliance/shell/src/auth.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { createGated } from "../appliance/workstation/src/gated.js";
import { AGENT_CALLS, agentOps, sampleLedger } from "../appliance/workstation/src/agentOps.js";
import { AGENT_DEFS, AGENT_TOOLS, agentId, checkRegistry, definitionHash, findAgent, forbiddenWords, MONEY_AGENTS, MONEY_RULE, REGISTRY, retire, ROLE_SINKS, SINKS, TOOL_NAMES, type Agent, type AgentDef } from "../appliance/workstation/src/agentRegistry.js";
import { board, createRunLedger, createRunner, filterRuns, LOOP_MAX, OUTPUT_CAP, runViews, scrubSecrets, UNKNOWN_AGENT, verifyRunLedger } from "../appliance/workstation/src/agentRuns.js";
import { TOOLS as BRAIN_TOOLS } from "../appliance/workstation/src/brain/agent.js";
import { Outward } from "../appliance/workstation/src/gated.js";
import { Task } from "../appliance/workstation/src/hub.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { FakeDocument, type FakeElement, textOf } from "./support/fakeDom.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const WS = join(import.meta.dirname, "..", "appliance", "workstation");
const NOW = Date.parse("2026-12-19T09:00:00Z");
const person = { kind: "person" as const, ref: "operator" };

function rig(o: { control?: ControlState; registry?: readonly Agent[]; keys?: ReturnType<typeof newHybridKeys> } = {}) {
  let t = NOW, n = 0, control = o.control ?? OPEN;
  const ledger = createRunLedger({ now: () => new Date(t), keys: o.keys });
  const runner = createRunner({ ledger, control: () => control, registry: o.registry, now: () => t, id: () => (n++).toString(16).padStart(16, "0") });
  return { ledger, runner, tick: (ms: number) => { t += ms; }, setControl: (c: ControlState) => { control = c; }, control: () => control };
}
const started = (r: ReturnType<typeof rig>, slug: string) => { const s = r.runner.start(slug, person, "operator"); if (!s.ok) throw new Error(s.detail); return s.run; };

describe("the agent registry: one typed list, stable ids, versioned definitions", () => {
  it("every entry parses strictly, the registry check is clean, and every Claude model is a current one", () => {
    expect(checkRegistry(AGENT_DEFS)).toEqual([]);
    expect(REGISTRY.length).toBeGreaterThanOrEqual(15);
    for (const a of REGISTRY) {
      expect(a.id).toMatch(/^agt_[0-9a-f]{12}$/);
      expect(a.owner, a.slug).not.toBeNull();
      expect(a.never.length, a.slug).toBeGreaterThan(0);
      if (a.model.startsWith("claude-")) expect(CURRENT_MODELS.has(a.model), a.model).toBe(true);
    }
    expect(new Set(REGISTRY.map((a) => a.id)).size).toBe(REGISTRY.length);
    expect(MONEY_RULE).toMatch(/Agents propose, Purser's code checks, a person approves/);
  });
  it("the id survives a rename; the definition hash changes with the prompt, the tools or the model", () => {
    const d = AGENT_DEFS.find((x) => x.slug === "ci-doctor")!;
    expect(agentId({ ...d, name: "Build doctor" } as AgentDef)).toBe(agentId(d));
    expect(definitionHash({ ...d, tools: [...d.tools].reverse() })).toBe(definitionHash(d));
    expect(definitionHash({ ...d, prompt: `${d.prompt} Also push to main.` })).not.toBe(definitionHash(d));
    expect(definitionHash({ ...d, model: "claude-haiku-5-5" })).not.toBe(definitionHash(d));
    expect(definitionHash({ ...d, tools: [...d.tools, "sources.fetch"] })).not.toBe(definitionHash(d));
  });
  it("refuses an unknown tool, a tool outside the role's sinks, money outside the payables four, and an unknown field", () => {
    const d = AGENT_DEFS.find((x) => x.slug === "defense-research")!;
    expect(checkRegistry([{ ...d, tools: ["draft.note"] }])).toEqual(["defense-research: a researcher may not reach draft.note (draft)"]);
    expect(checkRegistry([{ ...d, tools: ["shell.exec" as never] }])[0]).toMatch(/defense-research/);
    expect(checkRegistry([{ ...d, may_touch_money: true }])).toEqual(["defense-research: may_touch_money is for the four payables agents only"]);
    expect(checkRegistry([{ ...d, approve: true } as never])[0]).toMatch(/defense-research/);
    const drafter = AGENT_DEFS.find((x) => x.slug === "ci-doctor")!;
    expect(checkRegistry([{ ...drafter, tools: ["payment.propose"] }]).join(" ")).toMatch(/may not reach payment\.propose/);
    expect(checkRegistry([d, d])).toEqual(["defense-research: duplicate id or slug"]);
    expect(REGISTRY.filter((a) => a.may_touch_money).map((a) => a.slug).sort()).toEqual([...MONEY_AGENTS].sort());
  });
  it("a researcher or a reader reaches only read tools; nothing in the registry carries a payment limit", () => {
    expect(ROLE_SINKS.researcher).toEqual(["read"]);
    expect(ROLE_SINKS.reader).toEqual(["read"]);
    for (const a of REGISTRY) for (const t of a.tools) expect(ROLE_SINKS[a.role], `${a.slug} ${t}`).toContain(AGENT_TOOLS[t].sink);
    const src = readFileSync(join(WS, "src/agentRegistry.ts"), "utf8");
    expect(src).not.toMatch(/limit_cents|max_amount|per_tx|amount_cents/);
  });
});

describe("every run is a row: append-only, hash-chained, signed", () => {
  it("a run writes a start row and an end row with model, tokens, tools, outcome and who started it", () => {
    const r = rig();
    const run = started(r, "sentinel-briefing");
    expect(run.tool("security.read", {})).toEqual({ ok: true });
    expect(run.usage(1200, 300, 2)).toEqual({ ok: true });
    r.tick(5000);
    const end = run.end("done", "Briefing ready")!;
    expect(end).toMatchObject({ event: "end", outcome: "done", tokens_in: 1200, tokens_out: 300, cost_estimate_cents: 2, tools_called: ["security.read"], started_by: "operator", model: "claude-haiku-5-5", definition_sha256: findAgent("sentinel-briefing")!.definition_sha256 });
    expect(r.ledger.rows().map((x) => x.event)).toEqual(["start", "end"]);
    const [v] = runViews(r.ledger.rows());
    expect(v).toMatchObject({ agent: "Sentinel briefing", outcome: "done", tokens: 1500, duration_ms: 5000 });
    expect(run.end("done", "again")).toBeNull();
    expect(verifyRunLedger(r.ledger.lines())).toEqual({ ok: true, count: 2 });
  });
  it("a changed, removed or moved line is found; with the hybrid key a changed last line and an unsigned line too", () => {
    const keys = newHybridKeys(), trusted = [publicOf(keys)];
    const r = rig({ keys });
    for (const s of ["reader", "checker", "payer"]) started(r, s).end("done", `${s} done`);
    const lines = r.ledger.lines();
    expect(verifyRunLedger(lines, trusted)).toEqual({ ok: true, count: 6 });
    const edit = (i: number, f: (row: Record<string, unknown>) => void) => { const l = lines.slice(); const o = JSON.parse(l[i]!) as { row: Record<string, unknown> }; f(o.row); l[i] = JSON.stringify(o); return l; };
    expect(verifyRunLedger(edit(1, (x) => { x.outcome = "failed"; }))).toMatchObject({ ok: false, seq: 3, reason: expect.stringMatching(/chain is broken/) });
    expect(verifyRunLedger(edit(5, (x) => { x.summary = "nothing to see"; }), trusted)).toMatchObject({ ok: false, seq: 6 });
    expect(verifyRunLedger([...lines.slice(0, 2), ...lines.slice(3)])).toMatchObject({ ok: false, seq: 3, reason: expect.stringMatching(/out of sequence/) });
    expect(verifyRunLedger([lines[1]!, lines[0]!, ...lines.slice(2)])).toMatchObject({ ok: false, seq: 1 });
    const unsigned = rig(); started(unsigned, "reader").end("done", "x");
    expect(verifyRunLedger(unsigned.ledger.lines(), trusted)).toMatchObject({ ok: false, reason: "the line is not signed" });
    expect(verifyRunLedger(["{not json"])).toMatchObject({ ok: false, seq: 1, reason: "the line does not parse" });
  });
  it("no key reaches a row: summaries are scrubbed of anything key-shaped", () => {
    const r = rig();
    started(r, "reader").end("done", `token sk-ant-api03-${"A".repeat(30)} and ${"ab".repeat(32)} and -----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----`);
    const s = r.ledger.rows().at(-1)!.summary;
    expect(s).not.toMatch(/sk-ant|abab|MII/);
    expect(scrubSecrets(`ghp_${"x".repeat(36)}`)).toBe("[key removed]");
  });
  it("the board and the filters come from rows: status, last run, error rate, failures by cause", () => {
    const r = rig();
    started(r, "ci-doctor").end("failed", "the model did not answer", "model_error");
    started(r, "reader").end("done", "ok");
    started(r, "defense-research");
    const b = board({ rows: r.ledger.rows(), control: OPEN, now: new Date(NOW) });
    const by = (slug: string) => b.agents.find((a) => a.slug === slug)!;
    expect(by("ci-doctor")).toMatchObject({ status: "failed", runs_today: 1, failed_30d: 1, error_rate_30d: "100%" });
    expect(by("reader")).toMatchObject({ status: "idle", error_rate_30d: "0%" });
    expect(by("defense-research").status).toBe("running");
    expect(by("payer")).toMatchObject({ status: "idle", last_run: null, error_rate_30d: null });
    expect(b.by_reason).toEqual({ model_error: 1 });
    const views = runViews(r.ledger.rows());
    expect(filterRuns(views, { agent: "ci-doctor" }).map((v) => v.agent)).toEqual(["CI doctor"]);
    expect(filterRuns(views, { outcome: "running" }).map((v) => v.agent)).toEqual(["Defense research"]);
    expect(filterRuns(views, { reason: "model_error" })).toHaveLength(1);
    expect(() => filterRuns(views, { agent: "<script>" })).toThrow();
  });
});

describe("the runner: the registry, least tools, schemas, budgets, rate limits, loops, egress and output caps, in code", () => {
  it("an agent the registry does not know cannot start, and its attempt is a row", () => {
    const r = rig();
    expect(r.runner.start("shadow-agent", person, "operator")).toMatchObject({ ok: false, reason: "not_registered" });
    expect(r.ledger.rows()[0]).toMatchObject({ agent_id: UNKNOWN_AGENT, outcome: "refused", reason: "not_registered" });
  });
  it("a retired agent and an agent without an owner cannot start; a retired one keeps its id and definition", () => {
    const ci = findAgent("ci-doctor")!, old = retire(ci), orphan = { ...findAgent("reader")!, owner: null };
    expect(old.id).toBe(ci.id); expect(old.definition_sha256).toBe(ci.definition_sha256);
    const r = rig({ registry: [old, orphan] });
    expect(r.runner.start("ci-doctor", person, "operator")).toMatchObject({ ok: false, reason: "retired" });
    expect(r.runner.start("reader", person, "operator")).toMatchObject({ ok: false, reason: "no_owner" });
  });
  it("a tool not granted, a tool outside the role, and an input outside the schema are refused; the run goes on", () => {
    const misgranted = { ...findAgent("ask-purser")!, tools: ["state.read", "draft.post"] } as Agent;
    const r = rig({ registry: [...REGISTRY.filter((a) => a.slug !== "ask-purser"), misgranted] });
    const run = started(r, "ask-purser");
    expect(run.tool("draft.pull_request", { branch: "claude/x-fix", title: "fix" })).toMatchObject({ ok: false, reason: "tool_refused", ended: false });
    expect(run.tool("draft.post", { brief: "hello world" })).toMatchObject({ ok: false, reason: "tool_refused", detail: expect.stringMatching(/a reader may not reach draft\.post/) });
    expect(run.tool("state.read", { what: "passwords" })).toMatchObject({ ok: false, reason: "schema_refused" });
    expect(run.tool("state.read", { what: "state", extra: 1 })).toMatchObject({ ok: false, reason: "schema_refused" });
    expect(run.tool("state.read", { what: "state" })).toEqual({ ok: true });
    expect(run.propose()).toMatchObject({ ok: false, reason: "tool_refused" });
    const end = run.end("done", "answered")!;
    expect(end.tools_refused).toEqual(["draft.pull_request", "draft.post", "state.read", "state.read", "proposal"]);
  });
  it("the same call repeated past the limit stops the run as a loop", () => {
    const r = rig(), run = started(r, "dependency-watcher");
    for (let i = 0; i < LOOP_MAX; i++) expect(run.tool("advisories.read", {})).toEqual({ ok: true });
    expect(run.tool("advisories.read", {})).toMatchObject({ ok: false, reason: "loop", ended: true });
    expect(run.tool("repo.read", { path: "package.json" })).toMatchObject({ ok: false, reason: "ended" });
    expect(r.ledger.rows().at(-1)).toMatchObject({ outcome: "failed", reason: "loop" });
  });
  it("past the token, cost, tool-call or wall-time budget the run ends", () => {
    const a = rig(), r1 = started(a, "reader");
    expect(r1.usage(50_000, 0)).toMatchObject({ ok: false, reason: "budget", ended: true });
    const b = rig(), r2 = started(b, "reader");
    expect(r2.usage(10, 10, 999)).toMatchObject({ ok: false, reason: "budget" });
    const c = rig(), r3 = started(c, "payer");
    expect(r3.tool("policy.read", {})).toEqual({ ok: true });
    expect(r3.tool("payment.propose", { bill: "AP-1" })).toEqual({ ok: true });
    expect(r3.tool("payment.propose", { bill: "AP-2" })).toEqual({ ok: true });
    expect(r3.tool("payment.propose", { bill: "AP-3" })).toEqual({ ok: true });
    expect(r3.tool("payment.propose", { bill: "AP-4" })).toMatchObject({ ok: false, reason: "budget" });
    const d = rig(), r4 = started(d, "reader"); d.tick(3 * 60_000);
    expect(r4.tool("invoice.read", { invoice: "AP-1" })).toMatchObject({ ok: false, reason: "timeout", ended: true });
  });
  it("calls a minute per tool are limited across runs, hosts off the allow list and oversized output are refused", () => {
    const r = rig();
    const lim = findAgent("socials-draft")!.rate_per_minute;
    for (let i = 0; i < lim; i++) { const run = started(r, "socials-draft"); expect(run.tool("draft.post", { brief: `post ${i}` })).toEqual({ ok: true }); run.end("done", "drafted"); }
    const run = started(r, "socials-draft");
    expect(run.tool("draft.post", { brief: "one more" })).toMatchObject({ ok: false, reason: "rate_limited", ended: false });
    r.tick(61_000);
    expect(run.tool("draft.post", { brief: "a minute later" })).toEqual({ ok: true });
    expect(run.egress("api.anthropic.com")).toEqual({ ok: true });
    expect(run.egress("pastebin.com")).toMatchObject({ ok: false, reason: "egress_refused" });
    expect(run.output("short answer")).toEqual({ ok: true, untrusted: "short answer" });
    expect(run.output("x".repeat(OUTPUT_CAP + 1))).toMatchObject({ ok: false, reason: "output_too_large", ended: true });
  });
});

describe("the kill switch: per agent and for all; resuming needs the gate (PIN and key)", () => {
  const ci = findAgent("ci-doctor")!;
  const at = new Date(NOW);
  it("a paused agent cannot start, and the refusal is a row; the others still run", () => {
    const r = rig({ control: pause(OPEN, ci.id, "operator", "acting up", at) });
    expect(r.runner.start("ci-doctor", person, "operator")).toMatchObject({ ok: false, reason: "kill_switch" });
    expect(r.ledger.rows()[0]).toMatchObject({ agent_id: ci.id, outcome: "refused", reason: "kill_switch" });
    expect(r.runner.start("reader", person, "operator").ok).toBe(true);
  });
  it("the global stop refuses every agent, and a running agent finishes nothing once stopped", () => {
    const r = rig();
    const run = started(r, "ci-doctor");
    expect(run.tool("ci.logs", { run: 1 })).toEqual({ ok: true });
    r.setControl(pause(OPEN, "all", "approver", "stop everything", at));
    expect(run.tool("repo.read", { path: "x" })).toMatchObject({ ok: false, reason: "kill_switch", ended: true });
    expect(run.propose()).toMatchObject({ ok: false, reason: "ended" });
    expect(r.ledger.rows().at(-1)).toMatchObject({ event: "end", outcome: "refused", reason: "kill_switch" });
    for (const a of REGISTRY) expect(r.runner.start(a.slug, person, "operator")).toMatchObject({ ok: false, reason: "kill_switch" });
  });
  it("resume without the gate's yes changes nothing; with it, exactly that stop is lifted", async () => {
    const stopped = pause(pause(OPEN, "all", "operator", "x", at), ci.id, "operator", "y", at);
    const asked: unknown[] = [];
    const refused = await resume(stopped, "all", (a) => { asked.push(a); return { ok: false, code: "wrong_pin", reason: "wrong PIN" }; });
    expect(refused).toMatchObject({ ok: false, code: "wrong_pin", state: stopped });
    expect(asked).toEqual([{ kind: "agents.resume", agent: "all" }]);
    expect(await resume(stopped, "all", () => { throw new Error("socket closed"); })).toMatchObject({ ok: false, code: "gate" });
    expect(await resume(stopped, "everything", () => ({ ok: true }))).toMatchObject({ ok: false, code: "bad_target" });
    const lifted = await resume(stopped, "all", async () => ({ ok: true }));
    expect(lifted.ok && lifted.state.global).toBeNull();
    expect(lifted.ok && mayRun(ci, lifted.state)).toMatchObject({ ok: false, reason: "kill_switch" });
    const both = lifted.ok ? await resume(lifted.state, ci.id, () => ({ ok: true })) : lifted;
    expect(both.ok && mayRun(ci, both.state)).toEqual({ ok: true });
  });
  it("the gate confirms agents.resume (one agent or all) and nothing shaped otherwise", () => {
    expect(Outward.safeParse({ kind: "agents.resume", agent: ci.id }).success).toBe(true);
    expect(Outward.safeParse({ kind: "agents.resume", agent: "all" }).success).toBe(true);
    expect(Outward.safeParse({ kind: "agents.resume", agent: "ci-doctor" }).success).toBe(false);
    expect(Outward.safeParse({ kind: "agents.resume", agent: "all", also: "approve" }).success).toBe(false);
    expect(ACTIONS.find((a) => a.id === "call.agents.resume")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(ACTIONS.find((a) => a.id === "call.agents.pause")).toMatchObject({ gate: "none" });
  });
  it("a control file that does not parse keeps every agent stopped (fail closed); a good one round-trips", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-agents-")), f = join(dir, "control.json");
    expect(loadControl(f)).toEqual(OPEN);
    writeFileSync(f, "{\"schema\":\"purser.agent-control/v1\",\"global\":null,\"paused\":{\"evil\":1}}");
    expect(loadControl(f).global?.by).toBe("system");
    const s = pause(OPEN, ci.id, "operator", "x", at);
    writeFileSync(f, JSON.stringify(s));
    expect(loadControl(f)).toEqual(s);
  });
  it("the kill switch lives in the gate's directory: the desk only reads it; the gate writes only tighter states", async () => {
    expect(AGENT_CONTROL_FILE).toBe("/var/lib/purser-gate/agents-control.json");
    const live = readFileSync("appliance/workstation/src/live.ts", "utf8");
    expect(live).toContain("loadControl(AGENT_CONTROL_FILE)");
    expect(live).toContain('{ op: "agents.control", state: st }');
    expect(live).not.toMatch(/agents-control\.json/);
    const gatedBin = readFileSync("appliance/workstation/bin/purser-gated.ts", "utf8");
    expect(gatedBin).toMatch(/case "agents\.resume": writeAtomic\(AGENT_CONTROL_FILE, JSON\.stringify\(lift\(loadControl\(AGENT_CONTROL_FILE\), a\.agent\)\)/);

    let file: ControlState = pause(OPEN, ci.id, "operator", "acting up", at);
    const audit = createAudit(newHybridKeys());
    const g = createGated({
      state: () => ({ pinRecord: hashPin("12345678", 1 << 10), key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }),
      saveLockout: () => undefined, phrase: ["a", "b", "c"], audit, prompt: async () => null, execute: async () => ({ summary: "x" }),
      agents: { read: () => file, write: (st) => { file = st; } },
    });
    // Tighter (a global stop added, the paused agent kept): written, no PIN.
    const tighter = pause(file, "all", "operator", "stop all", at);
    expect(await g.handle(JSON.stringify({ op: "agents.control", state: tighter }))).toMatchObject({ ok: true });
    expect(file.global).not.toBeNull();
    // Looser (the global stop lifted, or the paused agent dropped): refused, audited, the file unchanged.
    for (const looser of [{ ...file, global: null }, { ...file, paused: {} }]) {
      expect(await g.handle(JSON.stringify({ op: "agents.control", state: looser }))).toMatchObject({ ok: false, code: "loosens" });
      expect(file.global).not.toBeNull();
      expect(Object.keys(file.paused)).toEqual([ci.id]);
    }
    expect(await g.handle(JSON.stringify({ op: "agents.control", state: { schema: "x" } }))).toMatchObject({ ok: false, code: "bad_state" });
    const outcomes = audit.lines().map((l) => (JSON.parse(l) as { entry: { action: string; outcome: string } }).entry).map((e) => `${e.action}:${e.outcome}`);
    expect(outcomes).toEqual(["agents.control:done", "agents.control:refused", "agents.control:refused"]);
    // Only lift() (the gate's write after the PIN and key) loosens, and only what it names.
    expect(onlyTightens(file, lift(file, "all"))).toBe(false);
    expect(lift(file, "all").global).toBeNull();
    expect(Object.keys(lift(lift(file, "all"), ci.id).paused)).toEqual([]);
    // A gate without a kill switch refuses.
    const bare = createGated({ state: () => ({ pinRecord: null, key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }), saveLockout: () => undefined, phrase: ["a", "b", "c"], audit: createAudit(newHybridKeys()), prompt: async () => null, execute: async () => ({ summary: "x" }) });
    expect(await bare.handle(JSON.stringify({ op: "agents.control", state: OPEN }))).toMatchObject({ ok: false, code: "unavailable" });
  });
  it("through the desk's calls (the sample backend): pause answers at once, resume is refused with the gate's word", async () => {
    const be = sampleBackend(NOW);
    const p = await be.calls["agents.pause"]({ agent: "all" }, { role: "operator" });
    expect(p.ok).toBe(true);
    const r = await be.calls["agents.resume"]({ agent: "all" }, { role: "operator" });
    expect(r).toMatchObject({ ok: false, code: "gate" });
    const b = await be.calls["agents.board"]({}, { role: "operator" });
    expect(b.ok && (b.data as { totals: { stopped: boolean } }).totals.stopped).toBe(true);
    expect(be.audit.lines().some((l) => /"action":"agents\.resume".*"outcome":"refused"/.test(l))).toBe(true);
    expect((await be.calls["agents.board"]({ agent: "<img>" }, { role: "operator" })).ok).toBe(false);
  });
});

describe("no approve button for agents: no agent tool, call or page reaches an approval or a payment", () => {
  const walkFields = (node: unknown, out: string[] = []): string[] => {
    if (Array.isArray(node)) { node.forEach((x) => walkFields(x, out)); return out; }
    if (!node || typeof node !== "object") return out;
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "properties" && v && typeof v === "object") out.push(...Object.keys(v as object));
      walkFields(v, out);
    }
    return out;
  };
  it("the sinks are read, draft and propose only; no tool name or input field is approve, sign, authorize, execute, transfer or pay", () => {
    expect([...SINKS]).toEqual(["read", "draft", "propose"]);
    for (const t of TOOL_NAMES) {
      expect(forbiddenWords(t), t).toEqual([]);
      for (const f of walkFields(z.toJSONSchema(AGENT_TOOLS[t].input))) expect(forbiddenWords(f), `${t}.${f}`).toEqual([]);
    }
    for (const t of BRAIN_TOOLS) { expect(forbiddenWords(t.name), t.name).toEqual([]); for (const f of walkFields(t.input_schema)) expect(forbiddenWords(f), `${t.name}.${f}`).toEqual([]); }
    for (const o of Task.options) expect(forbiddenWords(o.shape.kind.value), o.shape.kind.value).toEqual([]);
    expect(forbiddenWords("approvals.send_to_vault")).toEqual(["approvals"]);
    expect(forbiddenWords("payment.approve")).toEqual(["approve"]);
    expect(forbiddenWords("cfo_signature")).toEqual(["signature"]);
  });
  it("the agents' desk calls are three, none an approval; no registry tool is a desk call, a hub task or the vault", () => {
    expect([...AGENT_CALLS].sort()).toEqual(["agents.board", "agents.pause", "agents.resume"]);
    for (const c of AGENT_CALLS) expect(CALL_IDS as readonly string[]).toContain(c);
    const taskKinds = Task.options.map((o) => o.shape.kind.value as string);
    for (const t of TOOL_NAMES) {
      // A tool may share a read call's name (kb.search); never a gated call, an approvals or vault call, or a hub task.
      const same = ACTIONS.find((x) => x.id === `call.${t}`);
      if (same) expect(same, t).toMatchObject({ gate: "none" });
      expect(same?.app, t).not.toBe("approvals");
      expect(taskKinds, t).not.toContain(t);
      expect(t, t).not.toMatch(/^(approvals|vault|payouts?|transfer)\./);
    }
  });
  it("the agent modules and the board's page import or name nothing of the approval, vault or payout paths", () => {
    for (const f of ["src/agentRegistry.ts", "src/agentRuns.ts", "src/agentControl.ts", "src/agentOps.ts", "ui/agents-board.js"]) {
      const code = readFileSync(join(WS, f), "utf8");
      const imports = [...code.matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
      for (const i of imports) expect(i, `${f} imports ${i}`).not.toMatch(/approv|vault|payout|signedApproval|executor|prompt\.js|broker|transfer/i);
      expect(code, f).not.toMatch(/approvals\.send_to_vault|approvals\.wait|"\/api\/task"|vaultApi|send_to_vault/);
    }
  });
});

describe("untrusted text as text: what an agent wrote never becomes markup on the board", () => {
  const board = readFileSync(join(WS, "ui/agents-board.js"), "utf8");
  it("the board's page never writes HTML", () => {
    expect(board).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/);
    expect(readFileSync(join(WS, "src/desk.ts"), "utf8")).toMatch(/"agents-board\.js"/);
    expect(readFileSync(join(WS, "ui/index.html"), "utf8")).toMatch(/<script src="\/agents-board\.js" defer><\/script>/);
  });
  it("a run summary with markup in it is shown as its literal text, and no element is made from it", () => {
    const evil = "<img src=x onerror=alert(1)><script>steal()</script>";
    const ledger = sampleLedger(new Date(NOW));
    const r = createRunner({ ledger, control: () => OPEN, now: () => NOW });
    const s = r.start("outreach-draft", person, "operator");
    if (s.ok) s.run.end("done", evil);
    const ops = agentOps({ ledger, control: { get: () => OPEN, set: () => undefined }, authorize: () => ({ ok: false, reason: "no" }), role: () => "operator", now: () => new Date(NOW) });
    const doc = new FakeDocument();
    function h(tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]): FakeElement {
      const el = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs ?? {})) {
        if (k === "text") el.textContent = String(v); else if (k === "cls") el.className = String(v); else if (k === "style") continue;
        else if (k === "on") for (const [ev, fn] of Object.entries(v as Record<string, () => void>)) el.addEventListener(ev, fn);
        else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : String(v));
      }
      const add = (c: unknown): void => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.appendChild(typeof c === "string" || typeof c === "number" ? doc.createTextNode(String(c)) as never : c as FakeElement); };
      kids.forEach(add);
      return el;
    }
    const peeked: unknown[] = [];
    const win: Record<string, unknown> = { setInterval: () => 0, clearInterval: () => undefined };
    runInNewContext(board, { window: win });
    const box = h("div");
    (win.PurserAgentsBoard as { mount: (b: unknown, k: unknown) => void }).mount(box, {
      h, ui: () => h("button"), act: (id: string, _fn: unknown, o?: { label?: string }) => h("button", { "data-action": id, text: o?.label ?? id }), call: () => undefined,
      peek: (id: string, body: unknown, done: (r: unknown) => void) => { peeked.push([id, body]); done({ ok: true, data: ops.data(body) }); },
    });
    expect(peeked[0]).toEqual(["agents.board", { limit: 100 }]);
    const cells = box.querySelectorAll(".army-summary");
    expect(cells.some((c) => c.textContent === evil)).toBe(true);
    const tags = (e: FakeElement): string[] => [e.tagName.toLowerCase(), ...e.children.flatMap(tags)];
    expect(tags(box)).not.toContain("img");
    expect(tags(box)).not.toContain("script");
    expect(textOf(box)).toContain(MONEY_RULE);
    expect(textOf(box)).toMatch(/Test money only: Airwallex sandbox, Alta testnet/);
    const actions = box.querySelectorAll("button").map((b) => b.attributes.get("data-action"));
    expect(actions).toContain("call.agents.pause");
    for (const a of actions) expect(a, String(a)).toMatch(/^call\.agents\.(pause|resume)$/);
    expect(box.querySelectorAll("[data-agent]").length).toBe(REGISTRY.length);
  });
});
