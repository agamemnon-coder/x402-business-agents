// `owner.sh measure` stopped half-way, broken off or not let in, and `measure ask`. On the stand-in of ./support/azureOwner.ts. No network.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FROM, type Azure, owner, toolsOf, RUNS, ASK } from "./support/azureOwner.js";

describe("the owner's steps for Azure's parts: a measurement that ends early, and that of Ask", { timeout: 150_000 }, () => {
  it("measure ask: only that model is let in to, for no more than was said, and it is shut after it; without a yes, or without that part, nothing is asked", () => {
    for (const [env, typed] of [[RUNS.env, "\nyes\n"], [ASK, "\nno\n"], [ASK, "0\nyes\n"]] as const) {
      const r = owner({ env }, ["measure", "ask"], typed, toolsOf());
      expect([typed, r.status, r.world.asked, r.calls.includes("network-rule")]).toEqual([typed, 1, undefined, false]); expect(r.said).toContain("nothing was spent");
    }
    const r = owner({ env: ASK }, ["measure", "ask"], "1.50\nyes\n", toolsOf());
    expect([r.status, r.world.asked]).toEqual([0, "tsx src/cli/azureAskEval.ts --yes --max-usd 1.50 | 1 open, 2 rights"]);
    expect(r.said).toMatch(/questions about a made-up company[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.world.readersOpen, r.world.rights, readFileSync(join(r.at, "azure-ask.json"), "utf8")]).toEqual([[], [], '{"made":"up"}']);
    // Without a word, each of the two that the server has, one after the other and each with a yes of its own.
    const both = owner({ env: { ...RUNS.env, ...ASK } }, ["measure"], "\nyes\n2\nyes\n", toolsOf());
    expect([both.status, both.world.asked, both.world.readersOpen, both.world.rights]).toEqual([0, expect.stringMatching(/^tsx src\/cli\/azureAskEval\.ts --yes --max-usd 2 /) as string, [], []]);
    expect(existsSync(join(both.at, "azure-readers.json"))).toBe(true);
    expect(owner({ env: ASK }, ["measure", "copilot"], "", toolsOf()).status).toBe(1);
  });

  it("measure: a vault that does not say which address asked, or that lets this shell in as it is, ends it with words, and the small right goes again", () => {
    for (const [more, word] of [[{ mute: true }, "Caller is not authorized"], [{ open: [FROM] }, "does it let in everybody?"]] as [Partial<Azure>, string][]) {
      const r = owner({ ...RUNS, ...more }, ["measure"], "\nyes\n", toolsOf());
      expect([word, r.status, r.world.asked, r.world.readersOpen ?? [], r.world.rights, r.calls.includes("Key Vault Reader")]).toEqual([word, 1, undefined, [], [], true]);
      expect(r.said).toContain(word); expect(r.said).toContain("nothing was spent");
    }
  });

  it("measure: stopped half-way, broken off or never let in, both are shut all the same and no record is given; a door that stays open is said", () => {
    for (const more of [{ evalStops: true }, { evalFails: true }, { deaf: true }, { answerLost: true }]) {
      const r = owner({ ...RUNS, ...more }, ["measure"], "\nyes\n", toolsOf());
      expect([more, r.status === 0, r.world.readersOpen ?? [], r.world.rights, r.left, existsSync(join(r.at, "azure-readers.json"))]).toEqual([more, false, [], [], "", false]);
    }
    expect(owner({ ...RUNS, deaf: true }, ["measure"], "\nyes\n", toolsOf()).world.asked).toBeUndefined();
    expect(owner({ ...RUNS, shutFails: true }, ["measure", "scans"], "\nyes\n", toolsOf()).said).toContain(`purser-documents-tail may still let ${FROM} in`);
  });
});
