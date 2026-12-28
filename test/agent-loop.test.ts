// The agent loop: Claude picks tools, code runs them through its own checks. A fake client stands in for the API
// (tests never call it). What matters: a tool only runs on input that fits its schema, a check that blocks is
// logged with its name, every call lands in the audit chain without secrets, and any failure leaves the caller's
// deterministic fallback in charge.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";
import { actionBudget, budgetedClient } from "../src/engine/budget.js";
import { AGENT_KILLED, AGENT_TIME_CEILING_MS, agentsOn, apiInputSchema, killSwitch, RUN_CAP_MICROS, runAgent, type AgentTool } from "../src/agents/loop.js";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
type Reply = { content: Block[]; stop_reason: string; stop_details?: unknown };

/** A client whose answers come from `script`, one per call; it records what it was sent. */
function fake(script: (Reply | Error)[]): { client: Anthropic; sent: unknown[] } {
  const sent: unknown[] = [];
  let i = 0;
  const client = {
    beta: {
      messages: {
        create: async (params: unknown) => {
          sent.push(JSON.parse(JSON.stringify(params)));
          const r = script[i++];
          if (!r) throw new Error("the fake ran out of answers");
          if (r instanceof Error) throw r;
          // The fake answers as the model asked for (an answer from another model is not used: test/model-pinning.test.ts).
          return { ...r, model: String((params as { model: unknown }).model), usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, sent };
}

// The tools are named as the Checker's own (src/policy/principals.ts HELPER_AGENT_TOOLS): since 4 Dec 2026 a tool not on
// the agent's list is refused (default deny), whatever code hands it.
const add: AgentTool<z.ZodObject<{ a: z.ZodNumber; b: z.ZodNumber }>> = {
  name: "verify_totals", description: "Adds two numbers.", input: z.strictObject({ a: z.number(), b: z.number() }),
  run: async ({ a, b }) => ({ text: String(a + b) }),
};
// Since capability separation (4 Dec, src/agentSeparation/capabilities.ts) the Checker, which reads untrusted text, may
// give its lookups no input; the tests of a tool run with input use the Payer (a planner) and one of its own lookups.
const payerAdd: AgentTool<z.ZodObject<{ a: z.ZodNumber; b: z.ZodNumber }>> = { ...add, name: "policy_limits" };
const spec = (tools: AgentTool<z.ZodType>[], extra: Partial<Parameters<typeof runAgent>[1]> = {}) =>
  // "claude-test" is the fake's model: the run is told it may use it (the loop holds every other run to EVALUATED_MODELS).
  ({ agent: "checker" as const, task: "test", model: "claude-test", system: "You add numbers.", prompt: "What is 2 + 3?", tools, evaluatedModels: ["claude-test"], ...extra });
const use = (id: string, name: string, input: unknown): Reply => ({ content: [{ type: "tool_use", id, name, input }], stop_reason: "tool_use" });
const say = (text: string): Reply => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });

describe("who decided a money movement a tool starts (D24)", () => {
  it("records the agent, the model, the request that asked for the tool and the run, on the movement itself", async () => {
    const db = openDb(":memory:");
    const sweep: AgentTool<z.ZodObject<Record<string, never>>> = {
      name: "sweep", description: "Sweeps.", input: z.strictObject({}),
      run: async () => { audit(db, "treasury", "sweep.paid", "sweep-1", { amount: "0.09", tx: "0xabc" }); return { text: "swept" }; },
    };
    const { client } = fake([{ ...use("t1", "sweep", {}), _request_id: "req_42" } as Reply, say("Swept.")]);
    await runAgent(db, spec([sweep as AgentTool<z.ZodType>], { agent: "treasury" }), client);
    const row = (event: string) => JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").get(event) as { payload_json: string }).payload_json) as Record<string, unknown>;
    const run = row("agent.run");
    expect(row("sweep.paid").origin).toEqual({ actor: "agent", agent: "treasury", model: "claude-test", request_id: "req_42", run_id: run.run_id });
    expect(run.run_id).toMatch(/^run-treasury-\d+-[0-9a-f]{6}$/);
  });

  it("a movement outside any tool call (code after the run) carries no agent origin", async () => {
    const db = openDb(":memory:");
    const { client } = fake([say("Nothing to do.")]);
    await runAgent(db, spec([add]), client);
    audit(db, "treasury", "sweep.paid", "sweep-2", { amount: "0.09", tx: "0xabc" });
    expect(JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'sweep.paid'").get() as { payload_json: string }).payload_json).origin).toBeNull();
  });
});

describe("the agent loop", () => {
  it("is unavailable without a client, and runs no tool", async () => {
    const db = openDb(":memory:");
    let ran = false;
    const r = await runAgent(db, spec([{ ...add, run: async () => { ran = true; return { text: "" }; } }]), null);
    expect(r.status).toBe("unavailable");
    expect(ran).toBe(false);
  });

  it("runs a tool Claude asks for, sends the result back, and finishes with Claude's words", async () => {
    const db = openDb(":memory:");
    const { client, sent } = fake([use("t1", "policy_limits", { a: 2, b: 3 }), say("2 + 3 is 5.")]);
    const r = await runAgent(db, spec([payerAdd], { agent: "payer" }), client);
    expect(r.status).toBe("done");
    expect(r.calls).toEqual([{ tool: "policy_limits", input: { a: 2, b: 3 }, text: "5" }]);
    expect(r.text).toBe("2 + 3 is 5.");
    const second = sent[1] as { messages: { role: string; content: unknown }[] };
    expect(second.messages.at(-1)).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "5" }] });
    const rows = db.prepare("SELECT event FROM audit_log ORDER BY seq").all() as { event: string }[];
    expect(rows.map((x) => x.event)).toEqual(["agent.tool", "agent.run"]);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it("sends each tool as a strict schema", async () => {
    const db = openDb(":memory:");
    const { client, sent } = fake([say("done")]);
    await runAgent(db, spec([add]), client);
    const tools = (sent[0] as { tools: { name: string; strict: boolean; input_schema: { additionalProperties: boolean } }[] }).tools;
    expect(tools[0]).toMatchObject({ name: "verify_totals", strict: true, input_schema: { additionalProperties: false } });
  });

  it("never runs a tool on input that does not fit its schema; Claude gets the reason", async () => {
    const db = openDb(":memory:");
    let ran = 0;
    const counting = { ...payerAdd, run: async (i: { a: number; b: number }) => { ran++; return add.run(i); } };
    const { client, sent } = fake([use("t1", "policy_limits", { a: "2", b: 3 }), say("I could not add them.")]);
    const r = await runAgent(db, spec([counting], { agent: "payer" }), client);
    expect(ran).toBe(0);
    expect(r.calls[0]).toMatchObject({ tool: "policy_limits", blocked: "schema" });
    const result = (sent[1] as { messages: { content: { is_error?: boolean; content: string }[] }[] }).messages.at(-1)!.content[0]!;
    expect(result.is_error).toBe(true);
    expect(result.content).toMatch(/does not fit/);
  });

  it("refuses a tool it does not have", async () => {
    const db = openDb(":memory:");
    const { client } = fake([use("t1", "pay_anyone", { to: "0xdead" }), say("ok")]);
    const r = await runAgent(db, spec([add]), client);
    expect(r.calls[0]).toMatchObject({ tool: "pay_anyone", blocked: "unknown tool" });
  });

  it("logs which check blocked a call", async () => {
    const db = openDb(":memory:");
    const guarded: AgentTool<z.ZodType> = { ...add, name: "refund", run: async () => ({ text: "refused: over the mandate's cap", blocked: "mandate cap" }) };
    const { client } = fake([use("t1", "refund", { a: 1, b: 1 }), say("It was refused.")]);
    const r = await runAgent(db, spec([guarded], { agent: "support" }), client); // refund is the Support agent's tool (default deny, 4 Dec 2026)
    expect(r.calls[0]).toMatchObject({ blocked: "mandate cap" });
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.tool'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ tool: "refund", blocked_by: "mandate cap" });
  });

  it("stops at a final tool without asking Claude again", async () => {
    const db = openDb(":memory:");
    const submit: AgentTool<z.ZodType> = { ...add, name: "decide", run: async () => ({ text: "accepted", final: true }) };
    const { client, sent } = fake([use("t1", "decide", { a: 1, b: 1 })]);
    const r = await runAgent(db, spec([submit]), client);
    expect(r.status).toBe("done");
    expect(sent).toHaveLength(1);
  });

  it("gives up after its turn limit, and says so", async () => {
    const db = openDb(":memory:");
    const { client } = fake([use("t1", "verify_totals", { a: 1, b: 1 }), use("t2", "verify_totals", { a: 1, b: 1 }), use("t3", "verify_totals", { a: 1, b: 1 })]);
    const r = await runAgent(db, spec([add], { maxTurns: 2 }), client);
    expect(r.status).toBe("incomplete");
  });

  it("is unavailable when the API fails or refuses", async () => {
    const db = openDb(":memory:");
    expect((await runAgent(db, spec([add]), fake([new Error("socket hang up")]).client)).status).toBe("unavailable");
    const refused = await runAgent(db, spec([add]), fake([{ content: [], stop_reason: "refusal", stop_details: { category: "cyber" } }]).client);
    expect(refused).toMatchObject({ status: "unavailable", note: expect.stringMatching(/refused/) });
  });

  it("keeps secrets out of the audit log", async () => {
    const db = openDb(":memory:");
    const secret = "https://rpc-testnet.metalntwx.com/v1/abcdefghijklmnopqrstuvwxyz";
    const echo: AgentTool<z.ZodType> = { name: "note", description: "Notes text.", input: z.strictObject({ text: z.string() }), run: async () => ({ text: `noted ${secret}` }) };
    const { client } = fake([use("t1", "note", { text: `call ${secret}` }), say(`done ${secret}`)]);
    await runAgent(db, spec([echo]), client);
    const all = (db.prepare("SELECT payload_json FROM audit_log").all() as { payload_json: string }[]).map((r) => r.payload_json).join("\n");
    expect(all).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });

  it("keeps secrets out of the prompt it sends", async () => {
    const db = openDb(":memory:");
    const { client, sent } = fake([say("ok")]);
    await runAgent(db, spec([add], { prompt: "see https://rpc-testnet.metalntwx.com/v1/abcdefghijklmnopqrstuvwxyz" }), client);
    expect(JSON.stringify(sent[0])).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });

  it("counts what the run cost, for the dashboard", async () => {
    const db = openDb(":memory:");
    const { client } = fake([use("t1", "verify_totals", { a: 2, b: 3 }), say("5")]);
    const r = await runAgent(db, spec([add], { model: "claude-haiku-5-5", evaluatedModels: ["claude-haiku-5-5"] }), client);
    expect(r.turns).toBe(2);
    const run = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.run'").get() as { payload_json: string }).payload_json);
    expect(run).toMatchObject({ agent: "checker", status: "done", turns: 2, tools: ["verify_totals"] });
    expect(typeof run.latency_ms).toBe("number");
  });

  it("decides nothing unless KIT11_AGENTS=on: off, every flow runs code's fixed decisions", () => {
    expect(agentsOn({})).toBe(false);
    expect(agentsOn({ KIT11_AGENTS: "1" })).toBe(false);
    expect(agentsOn({ KIT11_AGENTS: "on" })).toBe(true);
  });
});

describe("apiInputSchema (dry-96: Haiku refused a strict tool with integer bounds)", () => {
  it("drops the number bounds strict tools do not accept, keeps the rest, and says the bounds in words", () => {
    const s = apiInputSchema(z.strictObject({ n: z.number().int().min(0).max(300), price: z.string().regex(/^\d+\.\d{2}$/).nullable() }));
    const props = s.properties as Record<string, Record<string, unknown>>;
    expect(props.n!.minimum).toBeUndefined();
    expect(props.n!.maximum).toBeUndefined();
    expect(props.n!.type).toBe("integer");
    expect(String(props.n!.description)).toMatch(/0.*300/);
    expect(JSON.stringify(props.price!)).toContain("pattern");
    expect(s.additionalProperties).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(/"(minimum|maximum|exclusiveMinimum|exclusiveMaximum|multipleOf)"/);
  });

  it("also drops string and list bounds", () => {
    const s = apiInputSchema(z.strictObject({ name: z.string().min(1).max(40), tags: z.array(z.string()).min(2).max(5) }));
    expect(JSON.stringify(s)).not.toMatch(/"(minLength|maxLength|minItems|maxItems)"/);
  });

  it("keeps a field that happens to be called maximum", () => {
    const s = apiInputSchema(z.strictObject({ maximum: z.number().max(5) }));
    const props = s.properties as Record<string, Record<string, unknown>>;
    expect(props.maximum!.type).toBe("number");
    expect(props.maximum!.maximum).toBeUndefined();
    expect(s.required).toEqual(["maximum"]);
  });
});

// X-591-008: every agent run obeys one kill switch (the CFO's emergency stop, or the agent paused) before each turn and
// before each tool call, and no spec lifts the turns', tokens' or time's ceilings.
describe("the kill switch and the budgets every agent run is held to", () => {
  const set = (db: ReturnType<typeof openDb>, key: string, value: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(key, value, new Date().toISOString());
  const use = (name: string): Reply => ({ content: [{ type: "tool_use", id: `tu-${name}`, name, input: {} }], stop_reason: "tool_use" });
  const killedRows = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(AGENT_KILLED) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

  for (const [what, pull] of [["the emergency stop", (db: ReturnType<typeof openDb>) => set(db, "freeze", "on")], ["the agent paused", (db: ReturnType<typeof openDb>) => set(db, "pause.sourcing", "on")]] as const) {
    it(`${what}: a run asks the model nothing and runs no tool`, async () => {
      const db = openDb(":memory:");
      pull(db);
      let ran = false;
      const tool: AgentTool<z.ZodType> = { name: "market", description: "x", input: z.strictObject({}), run: async () => { ran = true; return { text: "ok" }; } };
      const { client, sent } = fake([use("market")]);
      const run = await runAgent(db, { agent: "sourcing", task: "t.kill", model: "claude-haiku-5-5", system: "s", prompt: "p", tools: [tool], retryDelayMs: 0 }, client);
      expect({ status: run.status, asked: sent.length, ran }).toEqual({ status: "unavailable", asked: 0, ran: false });
      expect(run.note).toMatch(/^kill switch: /);
      expect(killedRows(db)).toMatchObject([{ agent: "sourcing", stage: "turn" }]);
    });
  }

  it("pulled inside a run: the tool the model asked for next does not run, and the model is not asked again", async () => {
    const db = openDb(":memory:");
    const ran: string[] = [];
    // The first tool pulls the stop (as the CFO would, from the phone, while the agent works); the second never runs.
    const first: AgentTool<z.ZodType> = { name: "market", description: "x", input: z.strictObject({}), run: async () => { ran.push("market"); set(db, "freeze", "on"); return { text: "ok" }; } };
    const second: AgentTool<z.ZodType> = { name: "send_message", description: "x", input: z.strictObject({}), run: async () => { ran.push("send_message"); return { text: "sent" }; } };
    const { client, sent } = fake([{ content: [{ type: "tool_use", id: "a", name: "market", input: {} }, { type: "tool_use", id: "b", name: "send_message", input: {} }], stop_reason: "tool_use" }, use("send_message")]);
    const run = await runAgent(db, { agent: "sourcing", task: "t.kill.mid", model: "claude-haiku-5-5", system: "s", prompt: "p", tools: [first, second], retryDelayMs: 0 }, client);
    expect({ status: run.status, asked: sent.length, ran }).toEqual({ status: "unavailable", asked: 1, ran: ["market"] });
    expect(killedRows(db)).toMatchObject([{ stage: "tool" }]);
  });

  it("the control: with neither switch pulled, the same run goes on", async () => {
    const db = openDb(":memory:");
    set(db, "freeze", "off");
    const { client, sent } = fake([{ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" }]);
    const run = await runAgent(db, { agent: "sourcing", task: "t.kill.off", model: "claude-haiku-5-5", system: "s", prompt: "p", tools: [], retryDelayMs: 0 }, client);
    expect({ status: run.status, asked: sent.length }).toEqual({ status: "done", asked: 1 });
    expect(killSwitch(db, "sourcing")).toBeNull();
  });

  it("no spec lifts the time ceiling: a run told it has a day stops at ten minutes", async () => {
    const db = openDb(":memory:");
    let now = 0;
    const tool: AgentTool<z.ZodType> = { name: "market", description: "x", input: z.strictObject({}), run: async () => { now += AGENT_TIME_CEILING_MS; return { text: "ok" }; } };
    const { client, sent } = fake([use("market"), use("market")]);
    const run = await runAgent(db, { agent: "sourcing", task: "t.time", model: "claude-haiku-5-5", system: "s", prompt: "p", tools: [tool], retryDelayMs: 0, timeoutMs: 86_400_000 }, client, () => now);
    expect(sent.length).toBe(1);
    expect(run.status).toBe("unavailable");
    expect(run.note).toMatch(/timeout: the run's 600000 ms are used up/);
  });
});

// 24 Dec 2026: a cut-off answer ended the run.
describe("a cut-off answer is asked for once more", () => {
  const cut: Reply = { content: [{ type: "text", text: "Let me look at" }, { type: "tool_use", id: "t0", name: "verify_totals", input: {} }], stop_reason: "max_tokens" };
  it("the second answer is used, and nothing of the cut-off one is run", async () => {
    const db = openDb(":memory:");
    const { client, sent } = fake([cut, say("5")]);
    const run = await runAgent(db, spec([add]), client);
    expect(run).toMatchObject({ status: "done", text: "5", calls: [], turns: 2 });
    expect((sent[1] as { messages: { role: string; content: unknown }[] }).messages.map((m) => m.role)).toEqual(["user", "user"]);
    expect(JSON.stringify(sent[1])).not.toContain("t0");
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'agent.cut_off'").get()).toEqual({ n: 1 });
  });
  it("an outage after a cut-off answer is not an outage from the start: the model had begun to answer", async () => {
    const gone = () => ({ beta: { messages: { create: async () => { throw new Error("529 overloaded"); } } } }) as unknown as Parameters<typeof runAgent>[2];
    const { client } = fake([cut]);
    let asked = 0;
    const once = { beta: { messages: { create: async (...a: unknown[]) => { if (asked++) throw new Error("529 overloaded"); return (client as unknown as { beta: { messages: { create(...a: unknown[]): Promise<unknown> } } }).beta.messages.create(...a); } } } } as unknown as Parameters<typeof runAgent>[2];
    const run = await runAgent(openDb(":memory:"), { ...spec([add]), retryDelayMs: 0 }, once);
    expect(run.status).toBe("unavailable");
    expect(run.down).toBeUndefined();
    expect((await runAgent(openDb(":memory:"), { ...spec([add]), retryDelayMs: 0 }, gone())).down).toBe(true);
  });
  it("a second cut-off ends the run: never a third call", async () => {
    const { client, sent } = fake([cut, cut, say("5")]);
    expect(await runAgent(openDb(":memory:"), spec([add]), client)).toMatchObject({ status: "incomplete", note: "the answer was cut off twice" });
    expect(sent).toHaveLength(2);
  });
  it("no second call without room for it in the action's budget: it is never sent, and the run ends without an answer", async () => {
    const run = async (micros: number) => {
      const { client, sent } = fake([cut, say("5")]), budget = actionBudget(micros);
      const out = await runAgent(openDb(":memory:"), spec([add], { model: "claude-haiku-5-5", evaluatedModels: ["claude-haiku-5-5"] }), budgetedClient(client, budget));
      return { out, sent, used: micros - budget.left() };
    };
    const both = await run(1_000_000);
    expect(both.out.status).toBe("done");
    const short = await run(Math.floor(both.used * 0.75));
    expect(short.out).toMatchObject({ status: "unavailable", note: expect.stringMatching(/action_budget/) });
    expect(short.sent).toHaveLength(1);
  });
});

describe("the cap of all agents together", () => {
  const spend = (db: ReturnType<typeof openDb>, micros: number, at: string) => audit(db, "support", "agent.run", "x", { cost_usd_micros: micros }, new Date(at));
  const at = (iso: string) => () => Date.parse(iso);
  const warned = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT json_extract(payload_json, '$.percent') AS p FROM audit_log WHERE event = 'agent.cost_warning' AND json_extract(payload_json, '$.cap') = 'all' ORDER BY seq").all() as { p: number }[]).map((r) => r.p);

  // The review of 24 Dec 2026: a new month gave a new cap, a looser limit that only the owner may decide.
  it("a new month gives no new cap: what was spent before still counts", async () => {
    const db = openDb(":memory:");
    spend(db, RUN_CAP_MICROS, "2026-11-30T23:59:00Z");
    const { client, sent } = fake([say("5")]);
    expect(await runAgent(db, spec([add]), client, at("2027-02-01T00:01:00Z"))).toMatchObject({ status: "unavailable", note: expect.stringMatching(/^cost cap: the agents spent 8\.0000 USD on Claude in this world \(cap 8\.00\)/) });
    expect(sent).toEqual([]);
  });
  it("warns once at 80 percent and once at the cap; at the cap no call is made", async () => {
    const db = openDb(":memory:");
    spend(db, RUN_CAP_MICROS * 0.8, "2026-12-02T10:00:00Z");
    const one = fake([say("5"), say("5")]);
    for (let i = 0; i < 2; i++) expect((await runAgent(db, spec([add]), one.client, at("2026-12-10T10:00:00Z"))).status).toBe("done");
    expect(warned(db)).toEqual([80]);
    spend(db, RUN_CAP_MICROS * 0.2, "2026-12-11T10:00:00Z");
    const two = fake([say("5")]);
    for (let i = 0; i < 2; i++) expect(await runAgent(db, spec([add]), two.client, at("2026-12-12T10:00:00Z"))).toMatchObject({ status: "unavailable" });
    expect(two.sent).toEqual([]);
    expect(warned(db)).toEqual([80, 100]);
  });
});
