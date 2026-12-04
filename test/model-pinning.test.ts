// Model pinning on the decision paths (AI-governance review, v1.7.0): the agents and the reader ask for exactly one
// model and send no server-side fallback, so Anthropic cannot answer with a model Purser never evaluated; the model
// that answered (res.model) is checked against the evaluated list, and an answer from any other model is not used:
// a claude.model_unexpected row is written and code's fallback decides. A model without a known price is priced at the
// dearest known one, never at 0. A fake client stands in for the API (tests never call it).
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runAgent, type AgentTool } from "../src/agents/loop.js";
import { EVALUATED_MODELS, unexpectedModel } from "../src/claude/models.js";
import { callCostMicros, costMicrosAtWorst, PRICES } from "../src/claude/pricing.js";
import { ClaudeReader, MODELS } from "../src/claude/reader.js";
import { openDb, type DB } from "../src/db/open.js";

const rows = (db: DB, event: string) =>
  (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

function agentClient(served: (asked: string) => string, script: { content: unknown[]; stop_reason: string }[]) {
  const sent: Record<string, unknown>[] = [];
  const client = { beta: { messages: { create: async (p: Record<string, unknown>) => {
    sent.push(JSON.parse(JSON.stringify(p)));
    const r = script.shift()!;
    return { ...r, model: served(String(p.model)), usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  } } } } as unknown as Anthropic;
  return { client, sent };
}

// 4 Dec 2026: each agent runs on its role's evaluated model (ROLE_MODELS) and calls only its own tools (default deny):
// "propose" is the Controller's tool and Sonnet its model; "claude" (no role) may run on every evaluated model.
const pay: AgentTool<z.ZodObject<{ amount: z.ZodNumber }>> & { ran: number } = {
  ran: 0, name: "propose", description: "Proposes a payment.", input: z.strictObject({ amount: z.number() }),
  async run() { pay.ran++; return { text: "proposed", final: true }; },
};

describe("the agent loop pins its model", () => {
  it("sends no server-side fallback and no fallback beta, whatever the model", async () => {
    for (const model of EVALUATED_MODELS) {
      const db = openDb(":memory:");
      const { client, sent } = agentClient((m) => m, [{ content: [{ type: "text", text: "Nothing to do." }], stop_reason: "end_turn" }]);
      await runAgent(db, { agent: "claude", task: "t", model, system: "s", prompt: "p", tools: [] }, client);
      expect(sent[0]).not.toHaveProperty("fallbacks");
      expect(sent[0]).not.toHaveProperty("betas");
      expect(sent[0]!.model).toBe(model);
    }
  });

  it("does not use an answer from a model it did not ask for: no tool runs, a claude.model_unexpected row, the run is unavailable", async () => {
    const db = openDb(":memory:");
    pay.ran = 0;
    const { client } = agentClient(() => "claude-opus-4-8", [{ content: [{ type: "tool_use", id: "t1", name: "propose", input: { amount: 5 } }], stop_reason: "tool_use" }]);
    const run = await runAgent(db, { agent: "controller", task: "ap.check.1", model: "claude-sonnet-5-5", system: "s", prompt: "p", tools: [pay as AgentTool<z.ZodType>] }, client);
    expect(pay.ran).toBe(0);
    expect(run.status).toBe("unavailable");
    expect(run.note).toMatch(/model unexpected: claude-opus-4-8 answered, claude-sonnet-5-5 was asked/);
    const [row] = rows(db, "claude.model_unexpected");
    expect(row).toMatchObject({ agent: "controller", asked: "claude-sonnet-5-5", served: "claude-opus-4-8", path: "agent" });
    // Priced at the dearest known model, never 0: claude-opus-4-8 has no price in the table.
    expect(rows(db, "agent.run")[0]!.cost_usd_micros).toBeGreaterThan(0);
  });

  it("does not use an answer from an unevaluated model even when that model was the one asked for", async () => {
    const db = openDb(":memory:");
    pay.ran = 0;
    const { client, sent } = agentClient((m) => m, [{ content: [{ type: "tool_use", id: "t1", name: "propose", input: { amount: 5 } }], stop_reason: "tool_use" }]);
    const run = await runAgent(db, { agent: "checker", task: "t", model: "claude-opus-4-8", system: "s", prompt: "p", tools: [pay as AgentTool<z.ZodType>] }, client);
    expect(pay.ran).toBe(0);
    // 4 Dec 2026 (AI-threat hardening): it is not even asked now; the request is refused before it is sent.
    expect(sent).toHaveLength(0);
    expect(run.note).toMatch(/model refused before the call: claude-opus-4-8 is not a current Claude model/);
  });

  it("does not use an answer from another evaluated model either: Haiku asked, Opus answers, code's fallback decides (should-fix 4)", async () => {
    const db = openDb(":memory:");
    pay.ran = 0;
    // The Checker is handed only its own tools since capability separation (4 Dec): its verdict, decide, in pay's place.
    const decide = { ...pay, name: "decide" };
    const { client } = agentClient(() => "claude-opus-5-5", [{ content: [{ type: "tool_use", id: "t1", name: "decide", input: { amount: 5 } }], stop_reason: "tool_use" }]);
    const run = await runAgent(db, { agent: "checker", task: "ap.check.2", model: "claude-haiku-5-5", system: "s", prompt: "p", tools: [decide as AgentTool<z.ZodType>] }, client);
    expect(pay.ran).toBe(0);
    expect(run.status).toBe("unavailable");
    expect(run.note).toMatch(/model unexpected: claude-opus-5-5 answered, claude-haiku-5-5 was asked/);
    expect(rows(db, "claude.model_unexpected")[0]).toMatchObject({ agent: "checker", asked: "claude-haiku-5-5", served: "claude-opus-5-5", path: "agent" });
  });

  it("uses an answer from a dated alias of the model it asked for", async () => {
    const db = openDb(":memory:");
    pay.ran = 0;
    const { client } = agentClient((m) => `${m}-20261001`, [{ content: [{ type: "tool_use", id: "t1", name: "propose", input: { amount: 5 } }], stop_reason: "tool_use" }]);
    const run = await runAgent(db, { agent: "controller", task: "t", model: "claude-sonnet-5-5", system: "s", prompt: "p", tools: [pay as AgentTool<z.ZodType>] }, client);
    expect(pay.ran).toBe(1);
    expect(run.status).toBe("done");
    expect(rows(db, "claude.model_unexpected")).toEqual([]);
  });

  it("uses an answer from the evaluated model it asked for", async () => {
    const db = openDb(":memory:");
    pay.ran = 0;
    const { client } = agentClient((m) => m, [{ content: [{ type: "tool_use", id: "t1", name: "propose", input: { amount: 5 } }], stop_reason: "tool_use" }]);
    const run = await runAgent(db, { agent: "controller", task: "t", model: "claude-sonnet-5-5", system: "s", prompt: "p", tools: [pay as AgentTool<z.ZodType>] }, client);
    expect(pay.ran).toBe(1);
    expect(run.status).toBe("done");
    expect(rows(db, "claude.model_unexpected")).toEqual([]);
  });
});

describe("the reader pins its model", () => {
  const Schema = z.object({ total: z.string() });
  function readerClient(served: string) {
    const sent: Record<string, unknown>[] = [];
    const c = { beta: { messages: { parse: async (p: Record<string, unknown>) => {
      sent.push(p);
      return { model: served, stop_reason: "end_turn", stop_details: null, usage: { input_tokens: 1000, output_tokens: 50 }, parsed_output: { total: "9999.00" } };
    } } } } as unknown as Anthropic;
    return { c, sent };
  }
  const ask = (r: ClaudeReader, role: "classify" | "act" | "review") =>
    r.ask({ task: "read", role, actor: "treasury" as never, schema: Schema, instruction: "Read the total.", document: "Total 10.00" }, () => ({ total: "10.00" }));
  const askPdf = (r: ClaudeReader) =>
    r.askPdf({ task: "read", role: "act", actor: "treasury" as never, schema: Schema, instruction: "Read the total.", pdf: new Uint8Array([37, 80, 68, 70]) }, () => ({ total: "10.00" }));

  it("sends no server-side fallback for any role, text or PDF", async () => {
    for (const role of ["classify", "act", "review"] as const) {
      const { c, sent } = readerClient(MODELS[role]);
      await ask(new ClaudeReader(openDb(":memory:"), c), role);
      expect(sent[0]).not.toHaveProperty("fallbacks");
      expect(sent[0]).not.toHaveProperty("betas");
    }
    const { c, sent } = readerClient(MODELS.act);
    await askPdf(new ClaudeReader(openDb(":memory:"), c));
    expect(sent[0]).not.toHaveProperty("fallbacks");
  });

  it("falls back to code's reading when another model answered, and records claude.model_unexpected priced at the worst case", async () => {
    for (const read of [(r: ClaudeReader) => ask(r, "act"), askPdf]) {
      const db = openDb(":memory:");
      const { c } = readerClient("claude-mystery-9");
      const out = await read(new ClaudeReader(db, c));
      expect(out).toMatchObject({ value: { total: "10.00" }, source: "fallback", model: null });
      expect(out.note).toMatch(/model unexpected: claude-mystery-9 answered, claude-sonnet-5-5 was asked/);
      expect(rows(db, "claude.model_unexpected")[0]).toMatchObject({ asked: "claude-sonnet-5-5", served: "claude-mystery-9", path: "reader" });
      const fb = rows(db, "claude.fallback")[0]!;
      expect(fb.cost_usd_micros).toBe(costMicrosAtWorst("claude-mystery-9", { input: 1000, output: 50, cache_read: 0, cache_write: 0 }));
      expect(fb.cost_usd_micros).toBeGreaterThan(0);
      expect(rows(db, "claude.read")).toEqual([]);
    }
  });

  it("falls back to code's reading when another evaluated model answered: Haiku asked, Opus answered (should-fix 4)", async () => {
    const db = openDb(":memory:");
    const { c } = readerClient("claude-opus-5-5");
    const out = await ask(new ClaudeReader(db, c), "classify");
    expect(out).toMatchObject({ value: { total: "10.00" }, source: "fallback", model: null });
    expect(out.note).toMatch(/model unexpected: claude-opus-5-5 answered, claude-haiku-5-5 was asked/);
    expect(rows(db, "claude.model_unexpected")[0]).toMatchObject({ asked: "claude-haiku-5-5", served: "claude-opus-5-5", path: "reader" });
    expect(rows(db, "claude.read")).toEqual([]);
  });

  it("uses the answer of a dated alias of the model it asked for", async () => {
    const db = openDb(":memory:");
    const { c } = readerClient("claude-haiku-5-5-20261001");
    expect((await ask(new ClaudeReader(db, c), "classify")).source).toBe("claude");
    expect(rows(db, "claude.model_unexpected")).toEqual([]);
  });

  it("lets a benchmark name the models it evaluates, among the current ones (4 Dec 2026: never a retired one)", async () => {
    const db = openDb(":memory:");
    const { c } = readerClient("claude-fable-5");
    const r = new ClaudeReader(db, c, Date.now, { act: "claude-fable-5" }, { evaluatedModels: ["claude-fable-5"] });
    expect((await ask(r, "act")).source).toBe("claude");
    const old = readerClient("claude-opus-4-8");
    const refused = await ask(new ClaudeReader(db, old.c, Date.now, { act: "claude-opus-4-8" }, { evaluatedModels: ["claude-opus-4-8"] }), "act");
    expect([refused.source, old.sent.length]).toEqual(["fallback", 0]);
  });
});

describe("prices and the evaluated list", () => {
  it("every evaluated model, and every model a role uses, has a price", () => {
    for (const m of [...EVALUATED_MODELS, ...Object.values(MODELS)]) expect(PRICES[m], m).toBeDefined();
    for (const m of Object.values(MODELS)) expect(EVALUATED_MODELS).toContain(m);
  });

  it("an unknown model is priced at the dearest known model, never 0 and never null", () => {
    const u = { input: 2000, output: 300, cache_read: 50, cache_write: 10 };
    const dearest = Math.max(...Object.keys(PRICES).map((m) => callCostMicros(m, u)!));
    expect(callCostMicros("claude-mystery-9", u)).toBeNull();
    expect(costMicrosAtWorst("claude-mystery-9", u)).toBe(dearest);
    expect(costMicrosAtWorst("claude-haiku-5-5", u)).toBe(callCostMicros("claude-haiku-5-5", u));
    expect(costMicrosAtWorst("claude-mystery-9", { input: 1, output: 0, cache_read: 0, cache_write: 0 })).toBeGreaterThan(0);
  });

  it("unexpectedModel names a model off the evaluated list, and passes an evaluated one", () => {
    expect(unexpectedModel("claude-sonnet-5-5", "claude-sonnet-5-5")).toBeNull();
    expect(unexpectedModel("claude-sonnet-5-5", "claude-sonnet-5")).toBe("claude-sonnet-5 answered, claude-sonnet-5-5 was asked, and claude-sonnet-5 is not an evaluated model");
    expect(unexpectedModel("claude-x", "claude-x")).toBe("claude-x is not an evaluated model");
    expect(unexpectedModel("claude-x", "claude-x", ["claude-x"])).toBeNull();
  });

  it("unexpectedModel passes only the model asked for, or a dated alias of it (should-fix 4)", () => {
    expect(unexpectedModel("claude-haiku-5-5", "claude-opus-5-5")).toBe("claude-opus-5-5 answered, claude-haiku-5-5 was asked: an answer from a model other than the one asked for is not used");
    expect(unexpectedModel("claude-opus-5-5", "claude-haiku-5-5")).toMatch(/claude-haiku-5-5 answered, claude-opus-5-5 was asked/);
    expect(unexpectedModel("claude-haiku-5-5", "claude-haiku-5-5-20261001")).toBeNull();
    // Not a dated alias: another suffix, a short date, a prefix of the asked model.
    for (const served of ["claude-haiku-5-5-latest", "claude-haiku-5-5-2026100", "claude-haiku-5-5-202610011", "claude-haiku-5", "claude-haiku-5-5x"]) {
      expect(unexpectedModel("claude-haiku-5-5", served), served).not.toBeNull();
    }
    // The dated alias of a model off the evaluated list is not used either.
    expect(unexpectedModel("claude-x", "claude-x-20261001")).toMatch(/claude-x is not an evaluated model/);
  });
});
