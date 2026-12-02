// Demo dates (site audit, 2 Dec): Home's Workflow card showed "due 2026-11-30" (in the past) beside /try's sample of the
// same invoice due later. The card is a recorded run: it says so first, with the run's day, and the due date as it was in
// that run ("due 30 Nov 2026 in that run"), so it never reads as today's invoice; /try's live sample keeps its own date.
import { describe, expect, it } from "vitest";
import { workflowHtml, RUN_DAY } from "../src/redesign/heroWave.js";
import { FLOW } from "../src/redesign/heroFlow.js";

const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Home's Workflow card dates", () => {
  it("names the recorded run first, then the invoice due date as it was in that run", () => {
    const f = FLOW;
    const due = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${f.due}T12:00:00Z`));
    const small = text(/<div class="wf-inv">[\s\S]*?<small>([\s\S]*?)<\/small>/.exec(workflowHtml())![1]!);
    expect(small).toBe(`Recorded run of ${RUN_DAY} · ${f.number}, due ${due} in that run`);
    expect(small).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
