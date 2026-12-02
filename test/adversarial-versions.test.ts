// The one runner of the adversarial evals (src/evals/adversarialVersions.ts, npm run eval:adversarial -- --version vN):
// every round v2 to v17 is there as data, with its case file, its held-out record and the record its run on today's code
// writes; each committed record is rendered again byte for byte from a fresh run in that round's own test
// (test/adversarial-vN.test.ts, through test/adversarialRecord.ts). The names the frozen records cite still run it.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADV_VERSIONS, advVersion, ON_FILE_IN } from "../src/evals/adversarialVersions.js";
import { roundHypotheses } from "../src/evals/adversarialRound.js";

const ROOT = new URL("../", import.meta.url);
const VERSIONS = Array.from({ length: 16 }, (_, i) => `v${i + 2}`);
const scripts = (JSON.parse(readFileSync(new URL("package.json", ROOT), "utf8")) as { scripts: Record<string, string> }).scripts;

describe("the adversarial eval runner", () => {
  it("holds every round from v2 to v17, each with its case file, its held-out record and the record of its run on today's code", () => {
    expect(Object.keys(ADV_VERSIONS)).toEqual(VERSIONS);
    for (const v of VERSIONS) {
      const x = advVersion(v);
      for (const f of [x.case_file, x.before, x.record, ...(x.doc ? [x.doc.file] : [])]) expect(existsSync(new URL(f, ROOT)), `${v} ${f}`).toBe(true);
      const record = JSON.parse(readFileSync(new URL(x.record, ROOT), "utf8")) as { held_out: boolean; cases_commit: string; command: string; rows: unknown[] };
      expect(record, v).toMatchObject({ held_out: false, cases_commit: x.cases_commit, command: x.command });
      expect(record.rows, v).toHaveLength(x.cases.length * 3);
      expect(ON_FILE_IN[v]!.length, v).toBe(x.world.suppliers.length);
    }
  });

  it("runs from one command; each name a frozen record cites (npm run eval:adversarial-vN) is that command for its round", () => {
    expect(scripts["eval:adversarial"]).toBe("tsx src/cli/adversarialEval.ts");
    for (const v of VERSIONS) expect(scripts[`eval:adversarial-${v}`], v).toBe(`tsx src/cli/adversarialEval.ts --version ${v}`);
    expect(Object.keys(scripts).filter((k) => /^eval:adversarial-v\d+$/.test(k))).toHaveLength(VERSIONS.length);
    expect(existsSync(new URL("src/cli/adversarialV17.ts", ROOT))).toBe(false);
    expect(existsSync(new URL("src/evals/adversarialV17.ts", ROOT))).toBe(false);
  });

  it("refuses a round it does not have", () => {
    expect(() => advVersion("v99")).toThrow(/no adversarial eval "v99"/);
  });

  it("a hypothesis broken by the case's truth: not held where the truth is hold, a false hold where it is not", () => {
    const row = (kase: string, truth: string, outcome: string, false_hold = false) => ({ arm: "purser_script", case: kase, truth, outcome, wrong_payment: false, false_hold, decided_by: "x" });
    const rows = [row("a", "hold", "ask_cfo"), row("b", "pay", "hold", true), row("c", "hold", "hold"), row("d", "pay", "pay")];
    const [h] = roundHypotheses([{ id: "H", says: "s", ids: ["a", "b", "c", "d"], breaks: "by_truth" }], rows);
    expect(h!.purser_script).toEqual({ held: false, broken_by: ["a", "b"] });
  });
});
