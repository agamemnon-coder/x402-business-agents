// The scores the change gate and the system card publish (docs/evals/manifest.json) are what each agent's own eval record
// says, and a Coder answer counts as right only when the account, the VAT code and the cost centre are all right.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GATED, readManifest } from "../src/evals/manifest.js";

const manifest = readManifest()!;

describe("the scores in the manifest", () => {
  it.each(GATED.map((g) => [g.agent, g] as const))("%s: what its record gives", (name, g) => {
    const s = g.scores(JSON.parse(readFileSync(g.record, "utf8")) as Record<string, unknown>);
    expect(manifest.agents[name]!.eval.scores).toEqual(s!.scores);
  });

  it("a coding with one wrong field is not right", () => {
    const coder = GATED.find((g) => g.agent === "coder")!;
    const row = (account: boolean, vat_code: boolean, cost_centre: boolean) => ({ model: coder.model, correct: { account, vat_code, cost_centre } });
    expect(coder.scores({ ran_at: "2026-11-12T00:00:00Z", commit: "abc", rows: [row(true, true, true), row(true, false, true), row(false, true, true), row(true, true, false)] })!.scores)
      .toEqual({ cases: 4, account_right: 3, vat_code_right: 3, cost_centre_right: 3, correct: 1, accuracy: 0.25 });
  });
});
