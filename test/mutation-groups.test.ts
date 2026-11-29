// The mutation groups of the two split files (stryker.config.mjs): src/policy/approvals.ts and
// src/executors/invoicePayment.ts each run in three parts. 29 Nov (the owner's run): the parts were fixed line numbers of
// 20 November, and both files had grown since, so the last 118 and 53 lines (the second half of the execution guard,
// the close, the fee ceiling, the sandbox settle) were in no group and never mutated. The parts now start at named
// functions; this holds that together they cover every line of each file once, in order, with nothing left over.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const saved = { group: process.env.MUTATION_GROUP, tests: process.env.MUTATION_TESTS };
afterAll(() => {
  for (const [k, v] of [["MUTATION_GROUP", saved.group], ["MUTATION_TESTS", saved.tests]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const lineCount = (f: string) => { const s = readFileSync(f, "utf8"); return s.split("\n").length - (s.endsWith("\n") ? 1 : 0); };

describe("the mutation groups of the split files", () => {
  for (const [file, names] of [["src/policy/approvals.ts", ["approval-decide", "approval-alone", "approval-guard"]], ["src/executors/invoicePayment.ts", ["executor-checks", "executor-payout", "executor-fee"]]] as const) {
    it(`${file}: its three parts cover every line once, in order`, async () => {
      const { GROUPS } = (await import(pathToFileURL(resolve("stryker.config.mjs")).href)) as { GROUPS: Record<string, { mutate: string[] }> };
      const parts = names.map((n) => GROUPS[n]!.mutate.filter((m) => m.startsWith(`${file}:`)).map((m) => /:(\d+)-(\d+)$/.exec(m)!.slice(1).map(Number) as [number, number]));
      for (const p of parts) expect(p).toHaveLength(1);
      const spans = parts.map((p) => p[0]!);
      expect(spans[0]![0]).toBe(1);
      for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBe(spans[i - 1]![1] + 1);
      for (const [a, b] of spans) expect(a).toBeLessThanOrEqual(b);
      expect(spans.at(-1)![1]).toBe(lineCount(file));
    });
  }
});
