// The first steps of a sandbox company (cloud/src/consoleWelcome.ts), the payment's trail (consoleTrace.ts) and what the
// pages say about them: the rules that need no browser. The whole walk is test/browser/pilot-welcome.check.ts.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TRACE_WORDS } from "../cloud/src/consoleTrace.js";
import { STEPS_DONE_JS, WELCOME_WORDS } from "../cloud/src/consoleWelcome.js";

type Steps = Record<"time" | "get" | "small" | "held" | "sign" | "saved", boolean>;
const stepsDone = runInNewContext(STEPS_DONE_JS) as (x: { told: boolean; items: object[]; alone: number; signed: number; marks: object }) => Steps;
const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });

describe("the first steps of a sandbox company", () => {
  it("has the same words in both languages, and none is empty", () => {
    for (const w of [WELCOME_WORDS, TRACE_WORDS]) {
      expect(Object.keys(w.nl)).toEqual(Object.keys(w.en));
      for (const v of [...Object.values(w.en), ...Object.values(w.nl)]) expect(String(v).length).toBeGreaterThan(0);
    }
  });

  it("counts a step from what happened, never from having opened the page", () => {
    const none = { told: false, items: [], alone: 0, signed: 0, marks: { held: true, saved: true } };
    expect(Object.values(stepsDone(none))).toEqual([false, false, false, false, false, false]);
    const items = [{ status: "ready", small: true }, { status: "ready", big: true }, { status: "needs_review", held: true }];
    const got = { told: true, items, alone: 0, signed: 0, marks: {} };
    expect(stepsDone(got)).toMatchObject({ time: true, get: true, small: false, held: false, sign: false, saved: false });
    expect(stepsDone({ ...got, alone: 2 })).toMatchObject({ small: true, sign: false });
    expect(stepsDone({ ...got, alone: 2, signed: 1, marks: { held: true } })).toMatchObject({ small: true, held: true, sign: true, saved: false });
    // The page holds this very text, whatever built it.
    expect(page).toContain(`const stepsDone=${STEPS_DONE_JS};`);
  });

  it("hides Request a pilot for a company that is in one, and keeps no reset on the Sandbox page", () => {
    expect(page).toContain("inSandbox(ME)");
    expect(page).not.toMatch(/sandbox\/reset|cs\.sbx\.reset/);
    expect(page).toContain("'/welcome'");
  });

  it("follows a payment only from the company's own register, by the invoice's own id", () => {
    expect(page).toMatch(/traceRow=\(id,rows\)=>\(rows\|\|\[\]\)\.find\(\(x\)=>x\.moved&&x\.direction==='out'&&x\.invoice&&x\.invoice\.ap_id===id\)/);
  });
});
