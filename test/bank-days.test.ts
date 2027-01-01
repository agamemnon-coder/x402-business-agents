// The days a euro transfer is settled (src/lib/bankDays.ts). The closed days of five years stand here in full, written out by
// hand from the euro system's own rule (weekends, 1 January, Good Friday, Easter Monday, 1 May, 25 and 26 December), so the
// code is held to a list and not to itself. No network.
import { describe, expect, it } from "vitest";
import { addBankDays, bankDayOnOrBefore, isBankDay } from "../src/lib/bankDays.js";

/** Good Friday and Easter Monday of each year. */
const EASTER: Record<number, [string, string]> = {
  2026: ["2026-04-03", "2026-04-06"], 2027: ["2027-03-26", "2027-03-29"], 2028: ["2028-04-14", "2028-04-17"], 2029: ["2029-03-30", "2029-04-02"], 2030: ["2030-04-19", "2030-04-22"],
};
const YEARS = Object.keys(EASTER).map(Number);
const days = (y: number): string[] => { const out: string[] = []; for (let t = Date.UTC(y, 0, 1); new Date(t).getUTCFullYear() === y; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

describe("what is no day is refused", () => {
  it.each(["", "2027-02-29", "2027-13-01", "2027-1-4", "04-01-2027", "2027-01-04T10:00:00Z", "tomorrow"])("%s", (bad) => {
    for (const f of [isBankDay, bankDayOnOrBefore, (d: string) => addBankDays(d, 1), (d: string) => addBankDays(d, 0)]) expect(() => f(bad)).toThrow(RangeError);
  });
  it("and so is a number of days that is not whole", () => {
    for (const n of [0.5, NaN, Infinity, 1e9]) expect(() => addBankDays("2027-01-04", n)).toThrow(RangeError);
  });
});

describe("five years, every day", () => {
  it.each(YEARS)("%i: closed on weekends and on the six days, open on every other", (y) => {
    const closed = new Set([`${y}-01-01`, ...EASTER[y]!, `${y}-05-01`, `${y}-12-25`, `${y}-12-26`]);
    for (const d of days(y)) expect([d, isBankDay(d)]).toEqual([d, weekday(d) !== 0 && weekday(d) !== 6 && !closed.has(d)]);
  });

  it.each([[2026, 256], [2027, 258], [2028, 255], [2029, 255], [2030, 255]])("%i has %i bank days: its weekdays less the closed days that fall on one", (y, n) => {
    expect(days(y).filter(isBankDay)).toHaveLength(n);
  });

  it("the day on or before a day is the nearest open one, never later", () => {
    for (const y of YEARS) for (const d of days(y)) {
      const b = bankDayOnOrBefore(d);
      expect(isBankDay(b) && b <= d, `${d} gave ${b}`).toBe(true);
      expect(isBankDay(d) ? b === d : days(y).filter((x) => x > b && x <= d).every((x) => !isBankDay(x)), d).toBe(true);
    }
  });

  it("a step forward and a step back meet again, over every weekend, holiday and year's end", () => {
    for (const y of YEARS) for (const d of days(y).filter(isBankDay)) for (const n of [1, 2, 5]) expect(addBankDays(addBankDays(d, n), -n), `${d} and ${n}`).toBe(d);
  });
});

describe("the days people ask about", () => {
  it.each([
    ["2026-12-31", "2026-12-31", "a Thursday"], ["2027-01-01", "2026-12-31", "New Year's Day"], ["2027-01-03", "2026-12-31", "the Sunday after it"],
    ["2027-03-26", "2027-03-25", "Good Friday"], ["2027-03-29", "2027-03-25", "Easter Monday"], ["2028-05-01", "2028-04-28", "1 May on a Monday"],
    ["2027-12-26", "2027-12-24", "Boxing Day on a Sunday"], ["2029-12-26", "2029-12-24", "both Christmas days in the week"], ["2027-04-27", "2027-04-27", "King's Day: a transfer runs"], ["2027-05-06", "2027-05-06", "Ascension Day: a transfer runs"],
  ])("a bill due on %s is paid by %s (%s)", (due, last) => { expect(bankDayOnOrBefore(due)).toBe(last); });

  it.each([
    ["2026-12-31", 1, "2027-01-04"], ["2026-12-23", 5, "2026-12-31"], ["2026-12-24", 5, "2027-01-04"], ["2027-01-02", 1, "2027-01-04"], ["2027-01-03", 1, "2027-01-04"], ["2027-03-25", 1, "2027-03-30"],
    ["2027-01-04", -1, "2026-12-31"], ["2027-01-03", -2, "2026-12-30"], ["2027-03-30", -2, "2027-03-24"], ["2027-01-02", 0, "2027-01-02"], ["2027-01-04", 0, "2027-01-04"],
  ])("%s and %i bank days is %s", (d, n, to) => { expect(addBankDays(d, n)).toBe(to); });
});
