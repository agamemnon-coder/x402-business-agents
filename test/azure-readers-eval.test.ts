// The Azure readers' evaluation (src/evals/azureReaders.ts), which a person starts: that it says its price first, scores a
// played reader against what each bill was built from, stops at its limit, and that no reader is on the evaluated list
// without a record that found it fit. It has not been run: no figure exists. No network.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AZURE_EVALUATED } from "../src/azure/evaluated.js";
import { AZURE_CASES, AZURE_RECORD, AzureRecordSchema, estimateUsd, fitReaders, runAzureEval, type AzureRow } from "../src/evals/azureReaders.js";
import { azureFetch, json, LARGE, said, settingsOf, SMALL, tokens } from "./fakes/azure.js";

const now = new Date("2026-11-09T10:00:00Z");

describe("the evaluation (not run: no figure exists)", () => {
  const two = AZURE_CASES.slice(0, 2);

  it("the evaluated list holds only what the committed record found fit; without a record it is empty", () => {
    const fit = existsSync(AZURE_RECORD) ? AzureRecordSchema.parse(JSON.parse(readFileSync(AZURE_RECORD, "utf8"))).fit : [];
    for (const m of AZURE_EVALUATED) expect(fit).toContain(m);
  });

  it("says what it may cost before anything is asked, and grows with the prices", () => {
    const e = estimateUsd(settingsOf());
    expect(e.usual).toBeGreaterThan(0);
    expect(e.most).toBeGreaterThan(e.usual);
    const dear = settingsOf(); dear.openai.read.output_usd_per_million *= 10;
    expect(estimateUsd(dear).most).toBeGreaterThan(e.most);
  });

  it("scores what a played reader says against what each bill was built from; a wrong reading that is let through is no pass", async () => {
    const byText = (s: { body: Record<string, unknown> | null }) => AZURE_CASES.find((c) => JSON.stringify(s.body).includes(JSON.stringify(c.truth.invoice_no).slice(1, -1)));
    const play = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>, c = byText({ body });
      return c ? said(c.truth, { model: body.model }) : json({}, 500);
    }) as unknown as typeof fetch;
    const r = await runAzureEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd: 5, at: now.toISOString(), commit: "x", dirty: false, cases: two, fetcher: play });
    expect(r.rows.map((x) => [x.form, x.reader])).toEqual(two.flatMap(() => [["text", SMALL], ["text", LARGE], ["scan", SMALL]]));
    expect(r.rows.filter((x) => x.form === "text").every((x) => x.answered && x.let_through && !x.wrong_fields.length)).toBe(true);
    // The scans were not answered: they are not measured, so the reader of scans and its second are not fit.
    expect(r.rows.filter((x) => x.form === "scan").some((x) => x.answered || x.let_through)).toBe(false);
    expect(r.fit).toEqual([LARGE]);
    const wrong: AzureRow[] = r.rows.map((x) => (x.reader === LARGE ? { ...x, wrong_fields: ["iban"] } : x));
    expect(fitReaders(wrong, settingsOf(), null, two.length)).toEqual([]);
  });

  it("stops at its limit, says so, and finds nobody fit", async () => {
    const r = await runAzureEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd: 0.001, at: now.toISOString(), commit: null, dirty: null, cases: two, fetcher: azureFetch([]).fetcher });
    expect(r).toMatchObject({ rows: [], fit: [], cost_usd_micros: 0, stopped: expect.stringMatching(/the limit of 0\.001 USD/) });
  });
});
