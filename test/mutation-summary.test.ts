// The mutation run's summary (scripts/mutation.ts summarise): it reads what Stryker writes for each group, the JSON
// reporter's reports/mutation/<group>.report.json (stryker.config.mjs), and counts its mutants. 29 Nov: it read
// <group>.json, the incremental file, written only with MUTATION_INCREMENTAL=1, and so said "0 mutants" after a run of 71.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarise } from "../scripts/mutation.js";

const mutant = (status: string) => ({ status, mutatorName: "EqualityOperator", location: { start: { line: 1 } } });

describe("the mutation summary", () => {
  it("counts the mutants of each group's JSON report", () => {
    const dir = mkdtempSync(join(tmpdir(), "mutation-summary-"));
    writeFileSync(join(dir, "hashfirst.report.json"), JSON.stringify({ files: { "src/policy/hashFirst.ts": { mutants: [mutant("Killed"), mutant("Killed"), mutant("Survived")] } } }));
    const s = summarise(["hashfirst", "saga"], dir) as { stryker: { all: { total: number; killed: number; survived: number } } };
    expect(s.stryker.all).toMatchObject({ total: 3, killed: 2, survived: 1 });
    expect(JSON.parse(readFileSync(join(dir, "summary.json"), "utf8"))).toEqual(s);
  });
});
