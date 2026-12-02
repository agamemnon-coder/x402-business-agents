// /try (site audit, 2 Dec): the landing card named its steps "Read, Check, Approve, Pay" and its rows "Read the invoice …
// Change one cent", the run's rail "Agent checks, CFO signs, Paid, Tamper test"; and after "Start the live demo" the
// visitor had to pick the same sample again. One set of step names on every screen, and Start files the landing card's
// sample (the first, picked) and goes straight to its reading.
import { describe, expect, it } from "vitest";
import { START } from "../cloud/src/tryCopy.js";
import { PRESENT_STAGES, PRESENT_STAGES_SHORT } from "../cloud/src/try/presentMode.js";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("/try: one set of step names", () => {
  it("the landing card's stepper, its rows and the run's rail say the same four steps", () => {
    const steps = ["Read and check", "Approve", "Pay", "Change one cent"];
    expect([...START.steps]).toEqual(steps);
    expect(START.card.rows.map((r) => r.h)).toEqual(steps);
    expect([...PRESENT_STAGES]).toEqual(steps);
    expect([...PRESENT_STAGES_SHORT]).toEqual(steps);
  });
});

describe("/try: Start goes straight to reading the landing card's sample", () => {
  it("the start shows the invoice screen asking it to file the picked sample as soon as the samples are in", () => {
    const run = read("cloud/src/try/run.ts");
    expect(run).toContain("WARM.samples=api('GET','/v1/engine/samples');show('invoice',{autoFile:true});return;");
    const page = read("cloud/src/tryPage.ts");
    // The same path as a tap kept while the samples load: once they are in, file() sends the picked (first) one.
    expect(page).toContain("let samplesIn=false,queued=!!(arg&&arg.autoFile);");
    expect(page).toContain("if(queued){queued=false;gate();file()}");
  });
});
