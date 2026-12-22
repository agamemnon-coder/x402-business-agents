// The words and the pure parts of cloud/src/consolePilotOps.ts: what the operator's limits form sends, and what it asks first.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { OPS_JS, OPS_WORDS } from "../cloud/src/consolePilotOps.js";

const load = (NL = false) => runInNewContext(`${OPS_JS};({opsLimits,opw})`, { NL }) as { opsLimits(now: object, f: object): { error?: string; field?: string; body?: Record<string, unknown> }; opw(k: string, v?: object): string };
const now = { invoice_max_eur: 5_000, day_eur: 20_000, month_eur: 100_000, budget_eur: 250_000, invoice_quota: 100 };
const typed = (o: object = {}) => ({ ...Object.fromEntries(Object.entries(now).map(([k, v]) => [k, String(v)])), reason: "", ...o });

describe("the limits form on the operator's page", () => {
  const { opsLimits } = load();
  it("asks why before it sends a limit that goes up", () => {
    expect(opsLimits(now, typed({ day_eur: "30000" }))).toEqual({ error: OPS_WORDS.en.e_reason, field: "reason" });
    expect(opsLimits(now, typed({ day_eur: "30000", reason: " x " })).field).toBe("reason");
    expect(opsLimits(now, typed({ day_eur: "30000", reason: " A busy week " })).body).toEqual({ day_eur: 30_000, reason: "A busy week" });
  });
  it("a limit that goes down is sent alone, without a reason", () => {
    expect(opsLimits(now, typed({ day_eur: "10000" })).body).toEqual({ day_eur: 10_000 });
  });
  it("sends nothing when nothing changed, or when a field is not a whole number of 1 or more", () => {
    expect(opsLimits(now, typed()).error).toBe(OPS_WORDS.en.e_same);
    for (const v of ["", "0", "-5", "1.5", "1e9", "20.000", "ten"]) expect(opsLimits(now, typed({ month_eur: v })), v).toMatchObject({ field: "month_eur" });
  });
  it("a company with no quota keeps none while the field is empty, and a quota typed there is no raise", () => {
    expect(opsLimits({ ...now, invoice_quota: null }, typed({ invoice_quota: "" })).error).toBe(OPS_WORDS.en.e_same);
    expect(opsLimits({ ...now, invoice_quota: null }, typed({ invoice_quota: "50" })).body).toEqual({ invoice_quota: 50 });
  });
});

describe("the words", () => {
  it("are there in both languages, with the same fields to fill in, and Dutch says je", () => {
    expect(Object.keys(OPS_WORDS.nl)).toEqual(Object.keys(OPS_WORDS.en));
    for (const k of Object.keys(OPS_WORDS.en) as (keyof typeof OPS_WORDS.en)[]) expect((OPS_WORDS.nl[k].match(/\{\w+\}/g) ?? []).sort(), k).toEqual((OPS_WORDS.en[k].match(/\{\w+\}/g) ?? []).sort());
    expect(JSON.stringify(OPS_WORDS.nl)).not.toMatch(/\bu\b|\buw\b/i);
    expect(load(true).opw("save")).toBe(OPS_WORDS.nl.save);
  });
});

describe("Try again on the payment's page", () => {
  const { opsAgain } = runInNewContext(`${OPS_JS};({opsAgain})`, { NL: false }) as { opsAgain(a: object | undefined, write: boolean, bank?: string | null): { h: string; b: string; why: string | null; go: string | null; who: string | null } | null };
  it("is offered only while nothing of the payment can have left, and only to who may ask", () => {
    for (const state of ["not_started", "stopped"]) {
      expect(opsAgain({ state }, true)!.go, state).toBe("retry");
      expect(opsAgain({ state }, false), state).toMatchObject({ go: null, who: OPS_WORDS.en.again_who });
    }
    for (const state of ["unknown", "mismatch", "dead"]) expect(opsAgain({ state }, true)!.go, state).toBeNull();
    expect(opsAgain({ state: "expired" }, true)!.go).toBe("free");
    for (const a of [undefined, {}, { state: "something new" }]) expect(opsAgain(a, true)).toBeNull();
  });
  it("shows the engine's reason, and says of an unknown answer that nothing is sent again", () => {
    expect(opsAgain({ state: "stopped", why: "the emergency stop is on" }, true)!.why).toBe("Why it stopped: the emergency stop is on");
    expect(opsAgain({ state: "unknown" }, true, "airwallex")!.b).toMatch(/Do not pay it another way.*Nothing is sent again/);
    // Only Airwallex is looked up by itself (cloud/src/engine, reconcile): the test bank is not, so the page does not say so.
    expect(opsAgain({ state: "unknown" }, true, null)!.b).toBe(OPS_WORDS.en.unk_test);
  });
  it("the page asks the engine's own route, with never_left, and no other way to pay is in the module", () => {
    expect([...OPS_JS.matchAll(/engineCall\('([^']+)'/g)].map((m) => m[1])).toEqual(["/v1/engine/sync", "/v1/engine/proposals/", "/v1/engine/proposals/"]);
    expect(OPS_JS).toMatch(/\+'\/retry',\{method:'POST',body:\{never_left:true\}\}/);
    expect(OPS_JS).not.toMatch(/\/pay'|\/approve'|\/release'/);
  });
});
