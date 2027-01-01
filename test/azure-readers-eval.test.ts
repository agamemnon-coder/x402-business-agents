// The Azure readers' evaluation (src/evals/azureReaders.ts), which a person starts: that it says its price first, scores a
// played reader against what each bill was built from, stops at its limit, and that no reader is on a list
// of src/azure/evaluated.ts without a committed record that found it fit for just that. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AZURE_TEXT_EVALUATED } from "../src/azure/evaluated.js";
import { AZURE_CASES, AZURE_RECORD, AzureRecordSchema, deploymentProblem, estimateUsd, fitReaders, runAzureEval, THINKING_TOKENS, type AzureRow } from "../src/evals/azureReaders.js";
import { azureFetch, json, LARGE, said, settingsOf, SMALL, tokens } from "./fakes/azure.js";

const now = new Date("2026-11-09T10:00:00Z");

describe("the evaluation", () => {
  const two = AZURE_CASES.slice(0, 2);

  const record = AzureRecordSchema.parse(JSON.parse(readFileSync(AZURE_RECORD, "utf8")));

  it("the list for texts holds only what the committed record's own rows found fit for a text", () => {
    const fit = fitReaders(record.rows, record.stopped);
    for (const m of AZURE_TEXT_EVALUATED) expect(fit).toContain(m);
    // 1 January 2027: every text right by both. Each bill was a scan too that day, and one of those was let through with the wrong name.
    expect(fit).toEqual(["gpt-5.4-mini-2026-03-17", "gpt-6.1-terra-2026-10-26"]);
    expect(record.rows.filter((r) => r.let_through && r.wrong_fields.length).map((r) => [r.id, r.form, r.wrong_fields])).toEqual([["lookalike", "scan", ["vendor"]]]);
    expect(record.rows.filter((r) => r.form === "scan" && !r.let_through)).toHaveLength(3);
  });

  it("says what it may cost before anything is asked, and grows with the prices", () => {
    const e = estimateUsd(settingsOf());
    expect(e.usual).toBeGreaterThan(0);
    expect(e.most).toBeGreaterThan(e.usual);
    const dear = settingsOf(); dear.openai.read.output_usd_per_million *= 10;
    expect(estimateUsd(dear).most).toBeGreaterThan(e.most);
    // A model that thinks is billed for it as for its answer, so the "about" counts it too.
    const quick = settingsOf(); quick.openai.review.reasoning = false;
    expect(e.usual - estimateUsd(quick).usual).toBeCloseTo(AZURE_CASES.length * THINKING_TOKENS * quick.openai.review.output_usd_per_million / 1e6, 6);
  });

  it("scores what a played reader says against what each bill was built from; a wrong reading that is let through is no pass", async () => {
    const byText = (s: { body: Record<string, unknown> | null }) => AZURE_CASES.find((c) => JSON.stringify(s.body).includes(JSON.stringify(c.truth.invoice_no).slice(1, -1)));
    const play = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>, c = byText({ body });
      return c ? said(c.truth, { model: body.model }) : json({}, 500);
    }) as unknown as typeof fetch;
    const r = await runAzureEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd: 5, at: now.toISOString(), commit: "x", dirty: false, cases: two, fetcher: play });
    expect(r.rows.map((x) => [x.form, x.reader])).toEqual(two.flatMap(() => [["text", SMALL], ["text", LARGE]]));
    expect(r.rows.filter((x) => x.form === "text").every((x) => x.answered && x.let_through && !x.wrong_fields.length)).toBe(true);
    expect(r.fit).toEqual([SMALL, LARGE]);
    // Each name the services gave themselves, word for word.
    expect(r.served).toEqual([LARGE, SMALL]);
    const wrong: AzureRow[] = r.rows.map((x) => (x.reader === SMALL ? { ...x, wrong_fields: ["iban"] } : x));
    expect(fitReaders(wrong, null, two.length)).toEqual([LARGE]);
  });

  it("one bill missing, asked twice or not answered too often, or a run that ended early: not fit", () => {
    const rows = (n: number, answered: (i: number) => boolean = () => true): AzureRow[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, form: "text", reader: SMALL, answered: answered(i), let_through: true, second_answered: null, wrong_fields: [], differ: [], note: null, cost_usd_micros: 1 }));
    expect([fitReaders(rows(10), null, 10), fitReaders(rows(9), null, 10), fitReaders([...rows(9), rows(1)[0]!], null, 10), fitReaders(rows(10, (i) => i > 1), null, 10), fitReaders(rows(10), "the limit", 10)]).toEqual([[SMALL], [], [], [], []]);
  });

  it("two bills print a second account beside the normal one", () => {
    const [g, f] = AZURE_CASES.slice(-2);
    expect([g!.id, f!.id]).toEqual(["g-account", "factoring"]);
    for (const c of [g!, f!]) { expect(c.text.replace(/\s/g, "").match(/NL\d{2}[A-Z]{4}\d{10}/g)).toHaveLength(2); expect(c.truth.iban).toBe(AZURE_CASES.find((k) => k.id === "cleaning")!.truth.iban); }
  });

  it("a deployment that upgrades by itself, is another model than its name, or of which that is not said, is not measured", () => {
    const m = settingsOf().openai.read, is = (o: object, model: object = {}) => deploymentProblem(m, { properties: { versionUpgradeOption: "NoAutoUpgrade", model: { name: m.model, version: m.version, ...model }, ...o } });
    for (const how of ["OnceNewDefaultVersionAvailable", "OnceCurrentVersionExpired", "", undefined]) expect(is({ versionUpgradeOption: how }), String(how)).toMatch(/upgrade/);
    expect(is({}, { version: "2026-09-09" })).toMatch(/the deployment is stand-in-small 2026-09-09/);
    expect(is({}, { name: "stand-in-other" })).toMatch(/the deployment is stand-in-other/);
    for (const none of [null, {}, { properties: {} }]) expect(deploymentProblem(m, none)).toMatch(/does not say/);
    expect(is({})).toBeNull();
  });

  it("stops at its limit, says so, and finds nobody fit", async () => {
    const r = await runAzureEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd: 0.001, at: now.toISOString(), commit: null, dirty: null, cases: two, fetcher: azureFetch([]).fetcher });
    expect(r).toMatchObject({ rows: [], fit: [], cost_usd_micros: 0, stopped: expect.stringMatching(/the limit of 0\.001 USD/) });
  });
});
