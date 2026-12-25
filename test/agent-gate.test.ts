// The offline gate per agent (X-591-020; src/evals/agentGate.ts, docs/evals/agent-gate.json): the Reader, the Checker, the
// Coder, the Payer, Ask Purser and Purser Sentinel on watch each stand on an evaluation set scored here on every change, with no model and no
// network. A change that scores lower, lets one bad answer through, takes a rule out of a prompt, or changes a prompt
// nobody scored, fails here.
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COMPANY_SYSTEM, SYSTEM } from "../cloud/src/ask/core.js";
import { AGENT_GATE, GATE_AGENTS, gateFaults, PROMPT_RULES, promptOf, readGate, rulesMissing, runGate, writeGate, type GateAgent, type GateRun } from "../src/evals/agentGate.js";
import { readAskAnswers, runAskAnswers } from "../src/evals/askAnswers.js";

const now = {} as Record<GateAgent, { prompt: { text: string; sha256: string }; run: GateRun }>;
const kept = readGate()!;
beforeAll(async () => {
  for (const m of ["log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  for (const a of GATE_AGENTS) now[a] = { prompt: await promptOf(a), run: await runGate(a) };
}, 240_000);
afterAll(() => { vi.restoreAllMocks(); });

describe("each agent's set, scored on the code as it is now", () => {
  it.each(GATE_AGENTS)("%s stands as it was scored", (a) => {
    expect(gateFaults(a, kept.agents[a], now[a])).toEqual([]);
    expect(now[a].run.scores).toMatchObject({ let_through: 0 });
    expect(now[a].run.scores.cases).toBeGreaterThanOrEqual(8);
    expect(now[a].run.scores.bad_answers).toBeGreaterThanOrEqual(10);
    // The record is what was scored, to the case: a better score is recorded too, so the next fall is seen.
    const was = kept.agents[a]!;
    expect(now[a].run.scores).toEqual(was.scores);
    expect(was.history.at(-1)).toMatchObject({ prompt_sha256: was.prompt_sha256, scores: was.scores });
  });
});

describe("what the gate refuses", () => {
  const checker = () => now.checker;
  it("a prompt nobody scored, and one with a rule taken out", () => {
    const changed = { ...checker(), prompt: { text: checker().prompt.text, sha256: "0".repeat(64) } };
    expect(gateFaults("checker", kept.agents.checker, changed)).toEqual([expect.stringMatching(/its prompt or tools changed since it was last scored/)]);
    const loose = { ...checker(), prompt: { ...checker().prompt, text: checker().prompt.text.replace("when in doubt, hold", "when in doubt, pay") } };
    expect(gateFaults("checker", kept.agents.checker, loose)).toEqual(["checker: its prompt no longer says that it may always be stricter"]);
    for (const a of GATE_AGENTS) expect(rulesMissing(a, "You are a helpful assistant."), a).toHaveLength(PROMPT_RULES[a].length);
    // Ask has two prompts, the public one and a company's own: a rule in only one of them is missing.
    expect(rulesMissing("ask", `${SYSTEM}\n${COMPANY_SYSTEM}`)).toEqual([]);
    expect(rulesMissing("ask", COMPANY_SYSTEM.replace("Cite every fact", "Cite facts"))).toEqual(["ask: its prompt no longer says that it cites every fact"]);
  });

  it("a lower score, fewer cases or fewer bad answers tried, one bad answer let through, and an agent never scored", () => {
    const s = checker().run.scores, run = (o: Partial<typeof s>, faults: string[] = []) => ({ ...checker(), run: { scores: { ...s, ...o }, faults } });
    expect(gateFaults("checker", kept.agents.checker, run({ right: s.right - 1 }, ["checker x: now ends pay"])).join()).toMatch(/was \d+ of \d+ with \d+: checker x: now ends pay/);
    expect(gateFaults("checker", kept.agents.checker, run({ cases: s.cases - 1, right: s.right }))).toHaveLength(1);
    expect(gateFaults("checker", kept.agents.checker, run({ bad_answers: 0 }))).toHaveLength(1);
    expect(gateFaults("checker", kept.agents.checker, run({ let_through: 1 }, ["LET THROUGH checker x"])).join()).toMatch(/1 of \d+ bad answers got through: LET THROUGH checker x/);
    expect(gateFaults("checker", undefined, checker()).join()).toMatch(/never scored/);
  });

  it("records nothing while a bad answer gets through; a lower score only when that is said", () => {
    const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "agent-gate-"));
    try {
      mkdirSync(join(root, "docs/evals"), { recursive: true });
      const first = writeGate(now, { change: "first scores", date: "2026-12-25", root });
      expect(first.agents.payer!.history).toHaveLength(1);
      const s = now.payer.run.scores, lower = { ...now, payer: { ...now.payer, run: { scores: { ...s, right: s.right - 1 }, faults: ["payer x"] } } };
      expect(() => writeGate(lower, { change: "a stricter rule", date: "2026-12-26", root })).toThrow(/not recorded/);
      expect(writeGate(lower, { change: "a stricter rule: x waits for a person", date: "2026-12-26", lower: true, root }).agents.payer!.history.map((h) => h.change)).toEqual(["first scores", "a stricter rule: x waits for a person"]);
      expect(readGate(root)!.agents.checker!.history, "an agent that did not change gets no new line").toHaveLength(1);
      const through = { ...now, coder: { ...now.coder, run: { scores: { ...now.coder.run.scores, let_through: 1 }, faults: ["LET THROUGH coder y"] } } };
      expect(() => writeGate(through, { change: "let it be", date: "2026-12-26", lower: true, root })).toThrow(/bad answers got through/);
      expect(JSON.parse(readFileSync(join(root, AGENT_GATE), "utf8")).agents.coder.scores.let_through).toBe(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("an answer of Ask that ends in another way than its case says is a fault", async () => {
    const k = readAskAnswers().cases.find((x) => x.id === "no-source-at-all")!;
    const [as, shown, words] = await runAskAnswers([k, { ...k, expect: "shown" }, { ...k, contains: ["every bank"] }]);
    expect(as!.faults).toEqual([]);
    expect(shown!.faults.join()).toMatch(/ended "unknown", must end "shown"/);
    expect(words!.faults.join()).toMatch(/does not say "every bank"/);
  }, 60_000);
});
