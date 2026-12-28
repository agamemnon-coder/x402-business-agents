// The model and prompt change gate (AI-governance review, v1.7.0): docs/evals/manifest.json, written by the eval
// scripts, holds per agent the model, effort, turns, tokens and SHA-256 of the system prompt and tool schemas its eval
// measured. Here the same are worked out from the code, offline (each agent's own eval case, with a client that refuses
// every call: no model, no network), and any difference fails: a change to an agent's request lands only with the eval
// run that measured it. Also: each agent.run and claude.read row carries the request's hashes, effort and commit, and
// replay-decision rebuilds a run's first request from them.
import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { sentPromptOf, runAgent, type AgentTool } from "../src/agents/loop.js";
import { EVALUATED_MODELS } from "../src/claude/models.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { eraseAuditText, isErasableRef, readAuditText } from "../src/audit/erasable.js";
import { openDb } from "../src/db/open.js";
import { askModelDiffs, CONTRACT_FIELDS, contractOf, gateDiffs, GATED, MANIFEST, readManifest, scoresOnRecord, type Manifest } from "../src/evals/manifest.js";
import { ASK_MODEL } from "../cloud/src/ask/model.js";
import { sha256Hex } from "../src/lib/terms.js";
import { replayDecision } from "../src/evals/replay.js";

const manifest = readManifest()!;

describe("the change gate", () => {
  it("has a manifest entry for every gated agent, written by an eval script, with its date, commit and scores", () => {
    expect(manifest, `${MANIFEST} is missing: npm run evals:manifest`).not.toBeNull();
    expect(Object.keys(manifest.agents).sort()).toEqual(GATED.map((g) => g.agent).sort());
    for (const [name, a] of Object.entries(manifest.agents)) {
      expect(a.eval.script, name).toMatch(/^npm run (ap-agent-evals|coder-evals|ledger-evals|agent-evals|model-bench)$/);
      expect(Date.parse(a.eval.ran_at), name).not.toBeNaN();
      expect(Object.keys(a.eval.scores).length, name).toBeGreaterThan(0);
      expect(["measured", "backfilled"]).toContain(a.eval.hashes);
      expect(EVALUATED_MODELS, name).toContain(a.model);
      expect(readFileSync(a.eval.record, "utf8").length, name).toBeGreaterThan(0);
    }
  });

  it("publishes the scores its records hold, and counts a Coder case only when account, VAT code and cost centre are all right", () => {
    const checked = Object.keys(manifest.agents).filter((n) => { const s = scoresOnRecord(n, manifest); if (s) expect(manifest.agents[n]!.eval.scores, `${n}: npm run evals:manifest -- --rescore`).toEqual(s); return s !== null; });
    expect(checked).toEqual(expect.arrayContaining(["coder", "checker", "payer"]));
    const coder = GATED.find((g) => g.agent === "coder")!, all = { account: true, vat_code: true, cost_centre: true };
    expect(coder.scores({ ran_at: "x", commit: "y", rows: [{ model: coder.model, correct: all }, { model: coder.model, correct: { ...all, vat_code: false } }] })!.scores).toMatchObject({ cases: 2, correct: 1, accuracy: 0.5, vat_code_right: 1 });
  });

  it("the code's model, effort, turns, tokens and prompt and tool hashes are the manifest's, for every agent", async () => {
    expect(await gateDiffs(manifest)).toEqual([]);
  }, 120_000);

  it("fails on a one-character change to a system prompt, a changed effort or a changed model", async () => {
    const g = GATED.find((x) => x.agent === "checker")!;
    const code = await contractOf(g);
    for (const f of ["system_sha256", "effort", "model"] as const) {
      const changed: Manifest = { ...manifest, agents: { ...manifest.agents, checker: { ...manifest.agents.checker!, [f]: f === "system_sha256" ? sha256Hex("x") : "other" } } };
      expect((await gateDiffs(changed)).join("\n")).toContain(`checker: ${f} is ${String(code[f])} in the code`);
    }
    expect(CONTRACT_FIELDS).toEqual(["model", "effort", "max_turns", "max_tokens", "system_sha256", "tools_sha256"]);
  }, 120_000);

  it("reads the same contract twice (the hashes depend on the code only)", async () => {
    const g = GATED.find((x) => x.agent === "payer")!;
    expect(await contractOf(g)).toEqual(await contractOf(g));
  }, 120_000);
});

// X-PLAN-115: Ask Purser (cloud/src/ask/model.ts ASK_MODEL) runs on the classifier's model, whose eval is the model
// benchmark (the manifest's reader.classify entry). A change of Ask's model lands only with that eval: the gate below
// refuses a model the manifest's reader.classify entry did not measure, or one modelRefused() would not send.
describe("Ask Purser's model, gated by the eval (X-PLAN-115)", () => {
  it("is the model the manifest's reader.classify eval measured", () => {
    expect(askModelDiffs(manifest, ASK_MODEL)).toEqual([]);
    expect(manifest.agents["reader.classify"]!.model).toBe(ASK_MODEL);
  });

  it("refuses a model change the eval did not measure, and a model Purser would not send", () => {
    expect(askModelDiffs(manifest, "claude-sonnet-5-5").join("\n")).toContain("ask: model is claude-sonnet-5-5 in the code, claude-haiku-5-5 in docs/evals/manifest.json (reader.classify; run npm run model-bench)");
    expect(askModelDiffs(manifest, "claude-3-haiku-20240307").join("\n")).toMatch(/ask: claude-3-haiku-20240307 may not be sent/);
    const unmeasured: Manifest = { ...manifest, agents: Object.fromEntries(Object.entries(manifest.agents).filter(([k]) => k !== "reader.classify")) };
    expect(askModelDiffs(unmeasured, ASK_MODEL)).toEqual([`ask: reader.classify is not in ${MANIFEST} (run npm run model-bench)`]);
  });
});

describe("the request's hashes in the audit rows (Art. 12)", () => {
  const add: AgentTool<z.ZodObject<{ a: z.ZodNumber }>> = { name: "add", description: "Adds.", input: z.strictObject({ a: z.number() }), run: async () => ({ text: "ok" }) };
  const fake = { beta: { messages: { create: async (p: { model: string }) => ({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", model: p.model, usage: { input_tokens: 1, output_tokens: 1 } }) } } } as unknown as Anthropic;

  it("agent.run carries the model, effort, turns, tokens, system, tools and prompt hashes, the commit and the prompt", async () => {
    const db = openDb(":memory:");
    await runAgent(db, { agent: "checker", task: "t", model: "claude-haiku-5-5", system: "You check.", prompt: "Check AP-1.", tools: [add as AgentTool<z.ZodType>], maxTurns: 5, effort: "low", maxTokens: 900 }, fake);
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.run'").get() as { payload_json: string }).payload_json);
    expect(row.request).toMatchObject({ model: "claude-haiku-5-5", effort: "low", max_turns: 5, max_tokens: 900, system_sha256: sha256Hex("You check."), prompt_sha256: sha256Hex("Check AP-1.") });
    expect(row.request.tools_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row.request.commit === null || /^[0-9a-f]{7,40}$/.test(row.request.commit)).toBe(true);
    // The prompt is sealed beside the chain (should-fix 5), its hash on it.
    expect(row).not.toHaveProperty("replay");
    expect(isErasableRef(row.replay_prompt)).toBe(true);
    expect(readAuditText(db, row.replay_prompt)).toBe("Check AP-1.");
  });

  it("claude.read carries the system and schema hashes, the effort and the commit", async () => {
    const db = openDb(":memory:");
    const c = { beta: { messages: { parse: async () => ({ model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { total: "1.00" } }) } } } as unknown as Anthropic;
    await new ClaudeReader(db, c).ask({ task: "read", role: "act", actor: "treasury" as never, schema: z.object({ total: z.string() }), instruction: "Read.", document: "1.00", effort: "medium" }, () => ({ total: "0" }));
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'claude.read'").get() as { payload_json: string }).payload_json);
    expect(row.request).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium", max_turns: null, max_tokens: 16000 });
    expect(row.request.system_sha256).toBe(manifest.agents["reader.act"]!.system_sha256);
    expect(row.request.tools_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("replay-decision", () => {
  it("rebuilds a run's first request from its stored prompt and the code, and says whether the hashes match", async () => {
    const db = openDb(":memory:");
    const g = GATED.find((x) => x.agent === "checker")!;
    const code = await contractOf(g);
    // A run as the runner would record it: the checker's request, hashed, with its prompt.
    const { audit } = await import("../src/audit/log.js");
    audit(db, "checker", "agent.run", "ap.check.AP-1", { agent: "checker", model: code.model, status: "done", run_id: "run-checker-1-abcdef", request: { ...code, prompt_sha256: sha256Hex("Invoice AP-1"), commit: "abc123def456" }, replay: { prompt: "Invoice AP-1" } });
    const out = await replayDecision(db, "run-checker-1-abcdef");
    expect(out.ok).toBe(true);
    expect(out.request).toMatchObject({ model: code.model, max_tokens: code.max_tokens, output_config: { effort: code.effort }, messages: [{ role: "user", content: "Invoice AP-1" }] });
    expect(sha256Hex((out.request as { system: { text: string }[] }).system[0]!.text)).toBe(code.system_sha256);
    expect(out.request).not.toHaveProperty("fallbacks");
    expect(out.lines.join("\n")).toMatch(/system prompt: matches/);
    expect(out.lines.join("\n")).toMatch(/recorded at commit abc123def456/);

    audit(db, "checker", "agent.run", "ap.check.AP-2", { agent: "checker", model: code.model, status: "done", run_id: "run-checker-2-abcdef", request: { ...code, system_sha256: sha256Hex("an older prompt"), prompt_sha256: sha256Hex("x"), commit: "0123456789ab" }, replay: { prompt: "x" } });
    const old = await replayDecision(db, "run-checker-2-abcdef");
    expect(old.ok).toBe(false);
    expect(old.lines.join("\n")).toMatch(/system prompt: DIFFERS.*check out 0123456789ab/);

    expect((await replayDecision(db, "run-nope")).lines.join("\n")).toMatch(/no agent\.run row/);
  }, 120_000);

  it("keeps the prompt off the chain (it may name a customer); replay still prints it, and says when it was erased (should-fix 5)", async () => {
    const db = openDb(":memory:");
    const email = "marit.jansen@example.test";
    const fake = { beta: { messages: { create: async (p: { model: string }) => ({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", model: p.model, usage: { input_tokens: 1, output_tokens: 1 } }) } } } as unknown as Anthropic;
    const prompt = `A dispute from ${email} about order 7.`;
    await runAgent(db, { agent: "checker", task: "t", model: "claude-haiku-5-5", system: "You check.", prompt, tools: [] }, fake);
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_log").all())).not.toContain(email);
    const row = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.run'").get() as { payload_json: string }).payload_json) as { run_id: string; request: { prompt_sha256: string }; replay_prompt: { erasable: string } };
    // Review (X-591-019): the hash and the replay are of the prompt as sent, minimised (the address does not reach the model).
    expect(row.request.prompt_sha256).toBe(sha256Hex(sentPromptOf(prompt)));
    const out = await replayDecision(db, row.run_id);
    expect(out.request).toMatchObject({ messages: [{ role: "user", content: sentPromptOf(prompt) }] });
    expect(out.lines.join("\n")).toMatch(/first user turn: matches/);

    eraseAuditText(db, { blob: row.replay_prompt.erasable }, { by: "owner", reason: "Art. 17 request" });
    const erased = await replayDecision(db, row.run_id);
    expect(erased.ok).toBe(false);
    expect(erased.request).toMatchObject({ messages: [{ role: "user", content: "[erased]" }] });
    expect(erased.lines.join("\n")).toMatch(/first user turn: \[erased\]/);
    expect(JSON.stringify(erased)).not.toContain(email);
  }, 120_000);
});
