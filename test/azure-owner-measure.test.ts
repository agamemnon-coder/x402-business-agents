// `owner.sh measure`: what it costs is said first, nothing is asked or opened without a yes, and what was opened is shut. On the stand-in of ./support/azureOwner.ts. No network.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FROM, ME, owner, toolsOf, RUNS } from "./support/azureOwner.js";

describe("the owner's steps for Azure's parts: a measurement", { timeout: 150_000 }, () => {
  it("measure: nothing is asked and nothing is opened without readers, without a yes, or for an amount that is none", () => {
    for (const [more, typed] of [[{}, "\nyes\n"], [RUNS, ""], [RUNS, "\n\n"], [RUNS, "\ny\n"], [RUNS, "\nno\n"], [RUNS, "0\nyes\n"], [RUNS, "0.00\nyes\n"], [RUNS, "500\nyes\n"], [RUNS, "-1\nyes\n"], [RUNS, "five\nyes\n"]] as const) {
      const tools = toolsOf(), r = owner(more, ["measure"], typed, tools);
      expect([typed, r.status, r.world.asked, r.calls.includes("network-rule"), r.calls.includes("assignment create"), existsSync(join(r.at, "azure-readers.json"))]).toEqual([typed, 1, undefined, false, false, false]);
      expect(r.said).toContain("nothing was spent");
    }
  });

  it("measure: after the yes the models let this shell in, for no more than was said, and are shut after it", () => {
    const tools = toolsOf(), r = owner({ ...RUNS, busy: 2 }, ["measure"], "\nyes\n", tools);
    expect([r.status, r.world.asked]).toEqual([0, "tsx src/cli/azureReadersEval.ts --yes --max-usd 1 | 1 open, 2 rights"]);
    expect(r.said).toMatch(/made-up bills[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.world.readersOpen, r.world.rights, r.world.open, r.left, readFileSync(join(r.at, "azure-readers.json"), "utf8")]).toEqual([[], [], [], "", '{"made":"up"}']);
    expect(r.calls).toContain("accounts/purser-openai-tail "); expect(r.calls).not.toContain("accounts/purser-documents-tail"); expect(r.calls).not.toContain("made-up-token");
    expect(owner(RUNS, ["measure"], "2.50\nyes\n", tools).world.asked).toContain("--max-usd 2.50 ");
    // A door and a right that were there before are somebody's own, and stay.
    const own = { readersOpen: [`purser-openai-tail ${FROM}`], rights: [`${ME} /subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-openai-tail Cognitive Services OpenAI User`] };
    expect(owner({ ...RUNS, ...own }, ["measure"], "\nyes\n", tools).world).toMatchObject(own);
  });

  it("measure scans, measure agents: what it costs is said first and proposed as the most; the agents are let in at the models alone", () => {
    const r = owner(RUNS, ["measure", "scans"], "\nyes\n", toolsOf());
    expect(r.said).toMatch(/80 made-up bills as scans, half of them never seen before[^\n]* About \d\.\d{3} USD a scan, so about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.status, r.world.asked, readFileSync(join(r.at, "azure-scans.json"), "utf8")]).toEqual([0, expect.stringMatching(/^tsx src\/cli\/azureScansEval\.ts --yes --max-usd [1-9]\d? \| 2 open, 3 rights$/) as string, '{"made":"up"}']);
    const a = owner(RUNS, ["measure", "agents"], "\nyes\n", toolsOf());
    expect(a.said).toMatch(/made-up cases[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([a.status, a.world.asked, a.world.readersOpen, a.world.rights]).toEqual([0, expect.stringMatching(/azureAgentsEval\.ts --yes --max-usd [1-9]\d? \| 1 open, 2 rights$/) as string, [], []]);
    for (const what of ["scans", "agents"]) expect(owner({}, ["measure", what], "\nyes\n", toolsOf())).toMatchObject({ status: 1, said: expect.stringContaining("nothing was spent") as string });
  });
});
