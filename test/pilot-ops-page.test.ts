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
