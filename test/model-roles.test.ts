// Models bound to roles (4 Dec 2026, AI-threat hardening): the evaluated list was one flat list, so any agent could run
// on any evaluated model, including one its eval never measured (the Checker on Opus, the Treasury agent on Haiku). Now
// each role runs only on the model(s) its eval measured (src/claude/models.ts ROLE_MODELS, held equal here to
// docs/evals/manifest.json), checked before the request is sent and again on the answer.
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { measuringModels, runAgent } from "../src/agents/loop.js";
import { EVALUATED_MODELS, modelsFor, ROLE_MODELS } from "../src/claude/models.js";
import { ClaudeReader, MODELS } from "../src/claude/reader.js";
import { openDb } from "../src/db/open.js";
import { CHECKER_MODEL } from "../src/ap/checkerCore.js";
import { PAYER_MODEL } from "../src/ap/payerCore.js";
import { CODER_MODEL } from "../src/ap/coderCore.js";
import { TIMING_MODEL } from "../src/agents/timingCore.js";

const manifest = JSON.parse(readFileSync(new URL("../docs/evals/manifest.json", import.meta.url), "utf8")) as { agents: Record<string, { model: string }> };

function client() {
  const sent: string[] = [];
  const c = { beta: { messages: { create: async (p: { model: string }) => { sent.push(p.model); return { model: p.model, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "ok" }] }; } } } } as unknown as Anthropic;
  return { c, sent };
}

describe("each role runs only on a model its eval measured", () => {
  it("each agent job's models are the manifest's; the reader's roles were each measured on every evaluated model", () => {
    for (const [job, a] of Object.entries(manifest.agents)) {
      if (job.startsWith("reader.")) expect({ job, models: ROLE_MODELS[job] }).toEqual({ job, models: EVALUATED_MODELS });
      else expect({ job, models: ROLE_MODELS[job] }).toEqual({ job, models: [a.model] });
    }
    expect(Object.keys(ROLE_MODELS).sort()).toEqual(Object.keys(manifest.agents).sort());
    for (const m of Object.values(ROLE_MODELS).flat()) expect(EVALUATED_MODELS).toContain(m);
  });

  it("the code's own models are its roles' models", () => {
    expect([CHECKER_MODEL, PAYER_MODEL, CODER_MODEL, TIMING_MODEL]).toEqual([ROLE_MODELS.checker![0], ROLE_MODELS.payer![0], ROLE_MODELS.coder![0], ROLE_MODELS.timing![0]]);
    expect(modelsFor("nobody")).toBe(EVALUATED_MODELS);
    expect(modelsFor("constructor")).toBe(EVALUATED_MODELS);
  });

  it("the Checker on Opus, or the Treasury agent's price plan on Haiku, is refused before the call", async () => {
    for (const [agent, model, role] of [["checker", MODELS.review, undefined], ["payer", MODELS.act, undefined], ["treasury", MODELS.classify, undefined], ["treasury", MODELS.review, "coder"], ["sourcing", MODELS.review, "rails"]] as const) {
      const db = openDb(":memory:");
      const { c, sent } = client();
      const run = await runAgent(db, { agent, ...(role ? { role } : {}), task: "t", model, system: "s", prompt: "p", tools: [] }, c);
      expect({ agent, role, model, sent: sent.length, status: run.status }).toEqual({ agent, role, model, sent: 0, status: "unavailable" });
      expect(run.note).toMatch(/model refused before the call: .* is not on this run's list of models/);
    }
  });

  it("each role on its own model is asked", async () => {
    for (const [agent, model, role] of [["checker", CHECKER_MODEL, undefined], ["treasury", MODELS.review, undefined], ["treasury", CODER_MODEL, "coder"], ["treasury", MODELS.act, "schedule"], ["support", MODELS.act, undefined]] as const) {
      const db = openDb(":memory:");
      const { c, sent } = client();
      await runAgent(db, { agent, ...(role ? { role } : {}), task: "t", model, system: "s", prompt: "p", tools: [] }, c);
      expect({ agent, role, sent }).toEqual({ agent, role, sent: [model] });
    }
  });

  it("an eval that says it is measuring models may run a role on another evaluated model, never on a retired one", async () => {
    const asked = await measuringModels(EVALUATED_MODELS, async () => {
      const { c, sent } = client();
      await runAgent(openDb(":memory:"), { agent: "checker", task: "t", model: MODELS.review, system: "s", prompt: "p", tools: [] }, c);
      return sent;
    });
    expect(asked).toEqual([MODELS.review]);
    const retired = await measuringModels(["claude-sonnet-4-5"], async () => {
      const { c, sent } = client();
      await runAgent(openDb(":memory:"), { agent: "checker", task: "t", model: "claude-sonnet-4-5", system: "s", prompt: "p", tools: [] }, c);
      return sent;
    });
    expect(retired).toEqual([]);
    // Outside the measurement, the role's own model again.
    const { c, sent } = client();
    await runAgent(openDb(":memory:"), { agent: "checker", task: "t", model: MODELS.review, system: "s", prompt: "p", tools: [] }, c);
    expect(sent).toEqual([]);
  });

  it("the reader's roles take every evaluated model (the benchmark measured each), and nothing else", async () => {
    const db = openDb(":memory:");
    const sent: string[] = [];
    const c = { beta: { messages: { parse: async (p: { model: string }) => { sent.push(p.model); return { model: p.model, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { x: "y" } }; } } } } as unknown as Anthropic;
    for (const m of EVALUATED_MODELS) await new ClaudeReader(db, c, Date.now, { act: m }).ask({ task: "t", role: "act", actor: "treasury", schema: z.object({ x: z.string() }), instruction: "i", document: "d" }, () => ({ x: "f" }));
    expect(sent).toEqual([...EVALUATED_MODELS]);
  });
});
