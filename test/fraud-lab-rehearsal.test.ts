// The rehearsal of the fraud lab (scripts/fraud-lab-rehearsal.ts): its page (infra/azure/services/fraudLab.md) says no figure of it that
// the committed record does not hold, the record adds up, and the script that is named as its maker makes such a record.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { TRICK_NAMES } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { NIGHTS_AGO, PAGE, placed, RECORD, rehearse, Rehearsal, seedOf, sum, words } from "../scripts/fraud-lab-rehearsal.js";

const record = Rehearsal.parse(JSON.parse(readFileSync(RECORD, "utf8"))), page = readFileSync(PAGE, "utf8");

describe("the rehearsal on the fraud lab's page", () => {
  it("is the record's own words, figure by figure; another record makes another page", () => {
    expect(page).toContain(words(record));
    expect(placed(page, record)).toBe(page);
    const other = { ...record, nights: record.nights.slice(1) };
    expect(page).not.toContain(words(other));
    expect(() => placed("no place in here", record)).toThrow("no place for the rehearsal");
  });
  it("and nowhere else on the page does a figure lean on it", () => {
    const rest = page.replace(words(record), "");
    expect(rest).not.toMatch(/fraudLab-rehearsal\.json/);
    for (const line of rest.split("\n")) if (/rehears|trial|developer's machine/i.test(line)) expect(line).not.toMatch(/\d/);
  });
  it("the record adds up: every invoice stands once in its night and in its way or its layout, and every trick is there", () => {
    const forged = sum(record.nights.map((n) => n.forged)), honest = sum(record.nights.map((n) => n.honest));
    expect(sum(record.ways)).toEqual(forged);
    expect(sum(record.honest_by_layout)).toEqual(honest);
    for (const c of [...record.nights.flatMap((n) => [n.forged, n.honest]), ...record.ways, ...record.honest_by_layout]) expect(c.seen + c.other + c.passed + c.unknown).toBe(c.sent);
    expect(record.list.invoices).toBe(forged.sent + honest.sent);
    expect(new Set(record.ways.map((w) => w.trick))).toEqual(new Set(TRICK_NAMES));
    expect(record.nights.map((n) => n.seed)).toEqual(NIGHTS_AGO.map(seedOf));
  });
  it("its script runs the same nights through the engine and counts them as the record does", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const one = await rehearse(record.made, NIGHTS_AGO.slice(0, 1)), was = record.nights[0]!;
    // What was held is the record's of its own day: a check that is made better later does not make that untrue.
    expect(one.nights).toEqual([{ night: was.night, seed: was.seed, forged: expect.objectContaining({ sent: was.forged.sent, unknown: 0 }) as object, honest: expect.objectContaining({ sent: was.honest.sent, unknown: 0 }) as object }]);
    expect(sum(one.ways)).toEqual(one.nights[0]!.forged);
    expect(sum(one.honest_by_layout)).toEqual(one.nights[0]!.honest);
    expect(one.list.invoices).toBe(20);
  }, 120_000);
});
