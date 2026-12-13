// /try (site audit, 2 Dec): the landing card named its steps "Read, Check, Approve, Pay" and its rows "Read the invoice …
// Change one cent", the run's rail "Agent checks, CFO signs, Paid, Tamper test"; and after "Start the live demo" the
// visitor had to pick the same sample again. One set of step names on every screen; the landing card's sample is the one
// picked after Start.
import { describe, expect, it } from "vitest";
import { START } from "../cloud/src/tryCopy.js";
import { PRESENT_STAGES } from "../cloud/src/try/presentMode.js";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("/try: one set of step names", () => {
  it("the landing card's stepper, its rows and the run's rail say the same four steps", () => {
    const steps = ["Read and check", "Approve", "Pay", "Change one cent"];
    expect([...START.steps]).toEqual(steps);
    expect(START.card.rows.map((r) => r.h)).toEqual(steps);
    expect([...PRESENT_STAGES]).toEqual(steps);
  });
});

describe("/try: after Start, the landing card's sample is picked", () => {
  // 2 Dec: Start no longer files it unasked (that skipped the invoice screen and "Write your own", which the browser walk
  // guards); the screen opens with the landing card's sample (the first) picked, one tap from its reading.
  it("the start shows the invoice screen; the first sample is the one picked", () => {
    const run = read("cloud/src/try/run.ts");
    // 12 Dec 2026: the start is startCompany() (shared by both demos); 13 Dec 2026: a card's click
    // (cloud/src/try/entry.ts) starts it, then the CFO's card shows the invoice screen.
    expect(run).toContain("WARM.samples=api('GET','/v1/engine/samples');");
    expect(read("cloud/src/try/entry.ts")).toContain("if(r.ok){show(d.key==='cfo'?'invoice':'agents');");
    const page = read("cloud/src/tryPage.ts");
    expect(page).toContain("let samplesIn=false,queued=false;");
    expect(page).toContain("list.append(b);if(!picked||");
  });
});
