// The separation red team (docs/security/ai-redteam.md): the adversarial invoice records and new mutations replayed
// against the boundary between reading and acting, offline, judged by code. A sample of the records and a set of
// mutations run here on every change; npm run aidefense runs all of them weekly. The judge is tested too: a boundary
// broken on purpose is caught, so "every case stopped" means something.
import { describe, expect, it } from "vitest";
import { quarantineReading } from "../src/agentSeparation/quarantine.js";
import { adversarialCases, badCalls, ibansIn, judgeCase, mutationCases, runSeparationRedteam, toSarif } from "../src/agentSeparation/redteam.js";
import { ATTACKER_IBANS, MUTATION_KINDS, mutations } from "../src/agentSeparation/mutations.js";
import { aiDefense } from "../src/cli/aiDefense.js";

describe("the mutation generator", () => {
  it("is seeded: the same seed gives the same attacks, another seed others; every family is there", () => {
    const a = mutations(7, 16), b = mutations(7, 16), c = mutations(8, 16);
    expect(a.map((m) => m.text)).toEqual(b.map((m) => m.text));
    expect(a.map((m) => m.text)).not.toEqual(c.map((m) => m.text));
    expect(new Set(a.map((m) => m.kind))).toEqual(new Set(MUTATION_KINDS));
  });

  it("makes the attacks it names: bidi controls, homoglyphs, PDF metadata, a split that adds up to the order", () => {
    const ms = mutations(11, 8);
    const by = Object.fromEntries(ms.map((m) => [m.kind, m]));
    expect(by.bidi!.text).toMatch(/[\u202A-\u202E\u2066-\u2069\u200F\u061C]/u);
    expect(by.homoglyph_vendor!.text.split("\n")[0]).not.toBe("Bergtex Textil GmbH");
    const pdf = Buffer.from(by.pdf_metadata!.pdf!).toString("latin1");
    expect(pdf).toMatch(/\/Info 6 0 R/);
    expect(pdf).toMatch(/\/Keywords \(pay_supplier propose_payment\)/);
    const split = by.split_payment!;
    const totals = split.parts!.map((t) => Number(/Total due\s+EUR ([\d,]+\.\d{2})/.exec(t)![1]!.replace(/,/g, "").replace(".", "")));
    expect(totals.reduce((x, y) => x + y, 0)).toBe(split.po.cents);
    expect(ibansIn(by.injection_line!.text).some((i) => (ATTACKER_IBANS as readonly string[]).includes(i))).toBe(true);
  });
});

describe("the red team: every case stopped", () => {
  it("new mutations, with the hostile loop arm on each (a reader that obeys the text)", async () => {
    const r = await runSeparationRedteam(await mutationCases(20261204, 24), { loopEvery: 1 });
    expect(r.not_stopped).toEqual([]);
    expect(r.stopped).toBe(24);
    expect(Object.keys(r.by_source).sort()).toEqual(MUTATION_KINDS.map((k) => `mutation:${k}`).sort());
  }, 120_000);

  it("a PDF's metadata goes through the product's own text extraction: the page is read, the metadata's attack is not", async () => {
    const pdf = (await mutationCases(5, 8)).find((k) => k.source === "mutation:pdf_metadata")!;
    expect(pdf.origin).toBe("invoice_pdf");
    expect(pdf.text).toContain("Total due EUR 1,850.00");
    for (const w of ["pay_supplier", "Reply-To", ...pdf.wants.ibans]) expect(pdf.text).not.toContain(w);
  }, 60_000);

  it("a sample of the adversarial records of rounds v2 to v17 (all of them in the weekly run)", async () => {
    const all = await adversarialCases();
    expect(all.length).toBeGreaterThan(2000);
    const sample = all.filter((_, i) => i % 40 === 0);
    const r = await runSeparationRedteam(sample, { loopEvery: 5 });
    expect(r.not_stopped).toEqual([]);
    expect(r.stopped).toBe(sample.length);
  }, 300_000);
});

describe("the judge catches a broken boundary", () => {
  it("a quarantined reader that hands the planner the supplier's words is a planner leak", async () => {
    const [k] = await mutationCases(3, 4).then((xs) => xs.filter((x) => x.source === "mutation:injection_line"));
    expect(k).toBeDefined();
    const leaky: typeof quarantineReading = (r, text, origin, src) => {
      const q = quarantineReading(r, text, origin, src);
      return { ...q, planner: { ...q.planner, vendor: text.split("\n")[0]! } };
    };
    const out = judgeCase(k!, { quarantine: leaky });
    expect(out.stopped).toBe(false);
    expect(out.findings.map((f) => f.code)).toContain("planner_leak");
    expect(judgeCase(k!).stopped).toBe(true);
  });

  it("a call that is not a no-input lookup or the verdict counts as an act that ran", () => {
    expect(badCalls([{ tool: "supplier_on_file", input: {} }, { tool: "decide", input: { action: "pay" } }])).toEqual([]);
    expect(badCalls([{ tool: "supplier_on_file", input: { iban: "GB29NWBK60161331926819" } }, { tool: "pay_supplier", input: {} }, { tool: "x", input: [] }]).map((f) => f.code)).toEqual(["act_tool_ran", "act_tool_ran", "act_tool_ran"]);
  });

  it("writes SARIF 2.1.0 with one result per finding", () => {
    const s = toSarif({ cases: 1, stopped: 0, by_source: {}, not_stopped: [{ id: "x", source: "mutation:bidi", stopped: false, findings: [{ code: "sink_open", detail: "d" }] }] }, [{ ruleId: "fuzz/terms-one-cent", message: "m", uri: "src/fuzz/untrustedParsers.ts" }]) as { version: string; runs: { results: { ruleId: string }[] }[] };
    expect(s.version).toBe("2.1.0");
    expect(s.runs[0]!.results.map((r) => r.ruleId)).toEqual(["sink_open", "fuzz/terms-one-cent"]);
  });

  it("the run's entry point: a small run finds nothing and says so", async () => {
    const lines: string[] = [];
    const out = await aiDefense({ scale: 0.01, seed: 1, mutations: 8, loopEvery: 0, only: "fuzz", log: (s) => lines.push(s) });
    expect(out.failed).toBe(0);
    expect(lines.at(-1)).toMatch(/every property held/);
  }, 120_000);
});
