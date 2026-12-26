// Least privilege, default deny (4 Dec 2026, AI-threat hardening, OWASP ASI03): toolRefusal (src/policy/principals.ts)
// let any agent id with no tool list call whatever tools its code handed it (the Checker, the Payer, the Controller, the
// Books agent, and any id nobody listed). Now an agent may call the tools on its list and its money actions, nothing
// else; an id on no list may call nothing. Each helper agent's list is held equal to the tools its code hands it.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runAgent, type AgentTool } from "../src/agents/loop.js";
import { booksInputs } from "../src/agents/booksCore.js";
import { controllerInputs } from "../src/agents/controllerCore.js";
import { checkerInputs } from "../src/ap/checkerCore.js";
import { payerInputs } from "../src/ap/payerCore.js";
import { MODELS } from "../src/claude/reader.js";
import { openDb, type DB } from "../src/db/open.js";
import { AGENT_TOOLS, DEFAULT_CAPABILITIES, HELPER_AGENT_TOOLS, TOOL_REFUSED, toolRefusal } from "../src/policy/principals.js";

const refusals = (db: DB) => (db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(TOOL_REFUSED) as { subject: string; payload_json: string }[])
  .map((r) => ({ subject: r.subject, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }) as { subject: string; tool?: unknown });
const via = { via: "test" };

describe("toolRefusal: default deny", () => {
  it("an agent id on no list asks for a payment tool and is refused, with an audit row", () => {
    const db = openDb(":memory:");
    for (const id of ["reader", "stranger", "constructor", "__proto__", ""]) {
      expect({ id, why: toolRefusal(db, id, "propose_payment", via) }).toEqual({ id, why: expect.stringMatching(/^tool_denied: .* may not call propose_payment$/) });
    }
    expect(refusals(db).map((r) => [r.subject, r.tool])).toEqual([["reader", "propose_payment"], ["stranger", "propose_payment"], ["constructor", "propose_payment"], ["__proto__", "propose_payment"], ["", "propose_payment"]]);
  });

  it("the Checker may not call the Payer's tools, nor the Payer the Checker's, nor either a principal's money tool", () => {
    const db = openDb(":memory:");
    expect(toolRefusal(db, "checker", "propose_payment", via)).toMatch(/tool_denied/);
    expect(toolRefusal(db, "payer", "decide", via)).toMatch(/tool_denied/);
    for (const id of ["checker", "payer", "controller", "books"]) for (const t of ["pay", "refund", "sweep_earnings", "plan_invoice"]) expect({ id, t, ok: toolRefusal(db, id, t, via) === null }).toEqual({ id, t, ok: false });
  });

  it("every real agent still gets exactly its tools, and its money actions", () => {
    const db = openDb(":memory:");
    for (const [id, list] of [...Object.entries(AGENT_TOOLS), ...Object.entries(HELPER_AGENT_TOOLS)]) {
      for (const t of list.split(" ").filter(Boolean)) expect({ id, t, why: toolRefusal(db, id, t, via) }).toEqual({ id, t, why: null });
    }
    for (const [id, caps] of Object.entries(DEFAULT_CAPABILITIES)) if (id !== "outside") for (const t of caps.tools) expect({ id, t, why: toolRefusal(db, id, t, via) }).toEqual({ id, t, why: null });
    expect(refusals(db)).toEqual([]);
  });

  it("each helper agent's list is the tools its code hands it, no more", () => {
    const keys = (o: object) => Object.keys(o).sort();
    expect(HELPER_AGENT_TOOLS.checker.split(" ").sort()).toEqual(keys(checkerInputs));
    expect(HELPER_AGENT_TOOLS.payer.split(" ").sort()).toEqual(keys(payerInputs));
    expect(HELPER_AGENT_TOOLS.controller.split(" ").sort()).toEqual(keys(controllerInputs));
    expect(HELPER_AGENT_TOOLS.books.split(" ").sort()).toEqual(keys(booksInputs));
    // The two advisory briefings hand their answer over with one tool, and nothing else.
    expect(HELPER_AGENT_TOOLS["crypto-steward"]).toBe("submit_briefing");
    // The Sentinel's briefing has that one too; on watch it opens what its own round computed (test/sentinel-watch.test.ts holds what its code hands it).
    expect(HELPER_AGENT_TOOLS["purser-sentinel"].split(" ")).toEqual(["submit_briefing", "open_finding", "open_layer", "past_proposals", "recent_changes", "submit_proposals"]);
  });

  it("in the agent loop: an unknown agent handed a payment tool by code gets nothing run", async () => {
    const db = openDb(":memory:");
    let ran = 0;
    const pay: AgentTool<z.ZodType> = { name: "propose_payment", description: "p", input: z.strictObject({}), run: async () => { ran++; return { text: "proposed", final: true }; } };
    const client = { beta: { messages: { create: async (p: { model: string }) => ({ model: p.model, stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: "t1", name: "propose_payment", input: {} }] }) } } } as unknown as Anthropic;
    const run = await runAgent(db, { agent: "reader" as never, task: "t", model: MODELS.classify, system: "s", prompt: "p", tools: [pay], maxTurns: 1 }, client);
    expect(ran).toBe(0);
    expect(run.calls[0]).toMatchObject({ tool: "propose_payment", blocked: "least privilege" });
  });
});
