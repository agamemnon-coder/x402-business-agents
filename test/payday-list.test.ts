// The list of the payment day (src/payouts/paydayList.ts): what is never in it, then what can be paid now, what can wait and
// what a person looks at first, on fixed days with the closed days of the euro's settlement system. Pure; no network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nextPaydayAfter, PAYDAY_FIRST, paydayList, paydayOf, paydayOnOrBefore, type PaydayInvoice } from "../src/payouts/paydayList.js";

const FRIDAY = 5;
const inv = (id: string, o: Partial<PaydayInvoice> = {}): PaydayInvoice => ({ id, status: "ready", vendor: "Zeeland Verpakkingen B.V.", invoice_no: `Z-${id}`, currency: "EUR", total: "100.00", due_date: "2026-11-12", findings: [], ...o });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const at = (today: string, weekday: number | null, ...xs: PaydayInvoice[]) => paydayList(xs, today, weekday);
/** Where one ready invoice with this due date lands. */
const one = (today: string, weekday: number | null, due: string, o: Partial<PaydayInvoice> = {}) => { const l = at(today, weekday, inv("A", { due_date: due, ...o })); return l.now[0] ? { in: "now", ...l.now[0] } : { in: "later", ...l.later[0]! }; };

describe("what is never in 'pay now'", () => {
  it("a held one, a credit note, an own bill, a practice copy, one at the own bank and one that waits already", () => {
    const l = at("2026-11-13", FRIDAY,
      inv("HELD", { status: "blocked", findings: [{ level: "block", code: "bank_details_changed" }] }), inv("REVIEW", { status: "needs_review" }), inv("NEW", { status: "needs_vendor", findings: [{ level: "block", code: "new_supplier" }] }),
      inv("CREDIT", { credit_note: { of: "Z-1" } }), inv("CREDIT-HELD", { status: "needs_review", credit_note: { of: "Z-1" } }),
      inv("OWN", { status: "blocked", findings: [{ level: "block", code: "sandbox_real_iban" }] }), inv("COPY", { practice_copy: { of: "OWN" } }), inv("OWN-BANK", { own_bank: { state: "filed" } }), inv("OWN-BANK-HELD", { status: "needs_review", own_bank: { state: "check" } }),
      inv("WAITS", { status: "waiting_cfo" }), inv("PAID", { status: "paid" }), inv("NO", { status: "rejected" }), inv("FILE", { status: "bank_file" }), inv("ELSEWHERE", { status: "paid_elsewhere" }));
    expect([l.now, l.later, l.totals]).toEqual([[], [], []]);
    expect(ids(l.first)).toEqual(["HELD", "NEW", "REVIEW"]);
    expect(l.first_all).toBe(3);
  });

  it("the invoice a practice copy was made of is the company's own bill, and its copy stays out; one Purser made itself is in", () => {
    const l = at("2026-11-13", FRIDAY, inv("MADE", { practice: true }), inv("COPY", { practice_copy: { of: "X" } }));
    expect(ids(l.now)).toEqual(["MADE"]);
  });

  it("at most ten to look at first, and how many there are", () => {
    const l = at("2026-11-13", FRIDAY, ...Array.from({ length: 14 }, (_, i) => inv(`H-${String(i).padStart(2, "0")}`, { status: "needs_review" })));
    expect([l.first.length, l.first_all, PAYDAY_FIRST]).toEqual([10, 14, 10]);
  });
});

describe("what gets no tick", () => {
  it("a ready one that a check noted something about", () => {
    const l = at("2026-11-13", FRIDAY, inv("FINE", { findings: [{ level: "info", code: "bank_on_file" }] }), inv("NOTED", { findings: [{ level: "warn", code: "overdue" }] }), inv("TWIN", { same_invoice: { held: true } }), inv("DEBIT", { debit_hold: { notice: "n" } }));
    expect(l.now.map((r) => [r.id, r.tick])).toEqual([["DEBIT", false], ["FINE", true], ["NOTED", false], ["TWIN", false]]);
  });

  it("what an owner carried on over is decided and has its tick; another note beside it takes the tick away again", () => {
    const over = [{ level: "warn", code: "rejected_before", cleared: true }, { level: "warn", code: "cleared_by_person" }];
    expect(at("2026-11-13", FRIDAY, inv("OVER", { findings: over }), inv("ALSO", { findings: [...over, { level: "warn", code: "unusual_amount" }] })).now.map((r) => [r.id, r.tick])).toEqual([["ALSO", false], ["OVER", true]]);
  });

  it("one of which a payment may be out is in a group of its own: not to pay now, not waiting, in no total, and never 'nothing is due'", () => {
    const l = at("2026-11-13", FRIDAY, inv("OUT", { uncertain: true, due_date: "2027-02-01" }), inv("LINE", { unmatched_lines: [{}] }), inv("FINE"));
    expect([ids(l.maybe), ids(l.now), ids(l.later), l.totals]).toEqual([["LINE", "OUT"], ["FINE"], [], [{ currency: "EUR", total: "100.00" }]]);
    expect(at("2026-11-13", FRIDAY, inv("OUT", { uncertain: true, due_date: "2027-02-01" })).quiet).toBe(false);
  });

  it("nothing is due only when no last bank day falls in the days it looks at, whatever the due date says", () => {
    // Friday 13 November 2026: what is due on Saturday the 21st has to leave on Friday the 20th, the seventh day.
    const waits = (due: string) => inv("W", { status: "waiting_cfo", due_date: due });
    expect([at("2026-11-13", null, waits("2026-11-21")).quiet, at("2026-11-13", null, waits("2026-11-22")).quiet, at("2026-11-13", null, waits("2026-11-23")).quiet]).toEqual([false, false, true]);
    expect(at("2026-11-13", null, inv("R", { due_date: "2026-11-22" })).quiet).toBe(false);
    // With a fixed day: due on Christmas Saturday, it has to leave on the 24th, which is the payment day itself.
    expect(at("2026-12-18", 4, waits("2026-12-26")).quiet).toBe(true); expect(at("2026-12-18", 5, waits("2026-12-23")).quiet).toBe(false);
  });

  it("a stopped one whose supplier has to answer is not one to look at first, and then it is never said that nothing is due", () => {
    const l = at("2026-11-13", FRIDAY, inv("ASKED", { status: "blocked", with_supplier: "2026-11-12T09:00:00.000Z", due_date: "2027-02-01" }), inv("HELD", { status: "blocked" }), inv("READY", { with_supplier: "2026-11-12T09:00:00.000Z" }));
    expect([ids(l.asked), ids(l.first), l.first_all, ids(l.now)]).toEqual([["ASKED"], ["HELD"], 1, ["READY"]]);
    expect(at("2026-11-13", FRIDAY, inv("ASKED", { status: "blocked", with_supplier: "x", due_date: "2027-02-01" })).quiet).toBe(false);
  });

  it("no due date, or one that is no day: in 'pay now', last, without a tick", () => {
    const l = at("2026-11-11", FRIDAY, inv("NONE", { due_date: "" }), inv("ODD", { due_date: "2026-02-30" }), inv("WORDS", { due_date: "asap" }), inv("DUE", { due_date: "2026-11-12" }));
    expect(l.now.map((r) => [r.id, r.why, r.tick, r.due, r.last])).toEqual([["DUE", "due", true, "2026-11-12", "2026-11-12"], ["NONE", "no_date", false, null, null], ["ODD", "no_date", false, null, null], ["WORDS", "no_date", false, null, null]]);
  });
});

describe("the last day, with the days a payment does not run", () => {
  it("due on a Saturday or a Sunday: the Friday before", () => {
    expect(one("2026-11-13", FRIDAY, "2026-11-14")).toMatchObject({ in: "now", why: "due", due: "2026-11-14", last: "2026-11-13", tick: true });
    expect(one("2026-11-13", FRIDAY, "2026-11-15")).toMatchObject({ in: "now", last: "2026-11-13" });
  });
  it.each([
    ["Good Friday", "2027-03-22", "2027-03-26", "2027-03-25"], ["Easter Monday", "2027-03-22", "2027-03-29", "2027-03-25"], ["1 May, a Saturday", "2027-04-26", "2027-05-01", "2027-04-30"],
    ["25 December", "2026-12-21", "2026-12-25", "2026-12-24"], ["26 December", "2026-12-21", "2026-12-26", "2026-12-24"], ["1 January", "2026-12-28", "2027-01-01", "2026-12-31"], ["27 April runs", "2027-04-26", "2027-04-27", "2027-04-27"],
  ])("due on %s", (_n, today, due, last) => { expect(one(today, null, due)).toMatchObject({ in: "now", last }); });
  it("overdue, or its last day gone while it is not due yet", () => {
    expect(one("2026-11-13", FRIDAY, "2026-11-02")).toMatchObject({ in: "now", why: "late" });
    expect(one("2026-11-14", FRIDAY, "2026-11-15")).toMatchObject({ in: "now", why: "late", last: "2026-11-13" });
  });
});

describe("the payment day", () => {
  it("is the chosen weekday, or the bank day before it when that is closed", () => {
    expect(nextPaydayAfter("2026-11-11", FRIDAY)).toBe("2026-11-13");
    expect(nextPaydayAfter("2026-11-13", FRIDAY)).toBe("2026-11-20");
    expect(nextPaydayAfter("2026-12-21", FRIDAY)).toBe("2026-12-24");
    // On the Thursday that takes the place of the closed Friday, the next one is not that Friday again.
    expect(nextPaydayAfter("2026-12-24", FRIDAY)).toBe("2026-12-31");
    expect(nextPaydayAfter("2026-12-31", FRIDAY)).toBe("2027-01-08");
    expect(nextPaydayAfter("2027-03-23", 1)).toBe("2027-03-25");
    expect([paydayOf("2026-12-24", FRIDAY), paydayOf("2026-12-25", FRIDAY), paydayOf("2026-12-17", FRIDAY), paydayOf("2027-03-25", 1), paydayOf("2027-03-29", 1), paydayOf("2026-11-13", null)]).toEqual([true, false, false, true, false, false]);
    expect(paydayOnOrBefore("2026-12-27", FRIDAY)).toBe("2026-12-24");
  });
  it("in every week of five years, whatever the weekday, there is one, on a bank day, and never two on one day", () => {
    for (let w = 1; w <= 5; w++) { let day = "2026-01-01", n = 0; const seen = new Set<string>();
      while (day < "2031-01-01") { day = nextPaydayAfter(day, w); expect(paydayOf(day, w), day).toBe(true); expect(seen.has(day)).toBe(false); seen.add(day); n++; }
      expect(n).toBeGreaterThanOrEqual(260); expect(n).toBeLessThanOrEqual(262); }
  });
  it("what is due on or after the next one can wait, with the last payment day it can wait for", () => {
    expect(one("2026-11-13", FRIDAY, "2026-11-19")).toMatchObject({ in: "now" });
    expect(one("2026-11-13", FRIDAY, "2026-11-20")).toMatchObject({ in: "later", waits_until: "2026-11-20" });
    expect(one("2026-11-13", FRIDAY, "2026-12-10")).toMatchObject({ in: "later", waits_until: "2026-12-04" });
    expect(one("2026-12-18", FRIDAY, "2026-12-27")).toMatchObject({ in: "later", last: "2026-12-24", waits_until: "2026-12-24" });
  });
  it("without a fixed day, a week ahead counts as now, and the rest waits until its own last day", () => {
    const l = at("2026-11-11", null, inv("A", { due_date: "2026-11-17" }), inv("B", { due_date: "2026-11-22" }));
    expect([l.next, ids(l.now), ids(l.later), l.later[0]!.waits_until]).toEqual([null, ["A"], ["B"], "2026-11-20"]);
  });
  it("the days on which the clock changes are days like the others", () => {
    expect(nextPaydayAfter("2027-03-26", 1)).toBe("2027-04-05");
    expect(nextPaydayAfter("2026-10-23", FRIDAY)).toBe("2026-10-30");
    expect(one("2026-10-23", FRIDAY, "2026-10-25")).toMatchObject({ in: "now", last: "2026-10-23" });
  });
});

describe("a discount the supplier prints", () => {
  const d = (until: string) => ({ printed_discount: { until, purser_pays_all: true } });
  it("that ends before the next payment day puts it in 'pay now'; one that lasts does not", () => {
    expect(one("2026-11-13", FRIDAY, "2026-12-11", d("2026-11-18"))).toMatchObject({ in: "now", why: "discount", discount: { until: "2026-11-18", pays_all: true }, tick: true });
    expect(one("2026-11-13", FRIDAY, "2026-12-11", d("2026-11-20"))).toMatchObject({ in: "later" });
    // A Sunday: the money has to leave on the Friday.
    expect(one("2026-11-13", FRIDAY, "2026-12-11", d("2026-11-22"))).toMatchObject({ in: "later" });
    expect(one("2026-11-13", FRIDAY, "2026-11-16", d("2026-11-18"))).toMatchObject({ in: "now", why: "due", discount: { until: "2026-11-18" } });
  });
});

describe("the order and the totals", () => {
  it("earliest last day first, then the id; currencies are never added up", () => {
    const l = at("2026-11-13", FRIDAY, inv("C", { due_date: "2026-11-18", currency: "USD", total: "2100.50" }), inv("B", { due_date: "2026-11-15" }), inv("A", { due_date: "2026-11-13", total: "0.10" }), inv("D", { due_date: "2026-11-01", total: "0.20" }));
    expect(ids(l.now)).toEqual(["D", "A", "B", "C"]);
    expect(l.totals).toEqual([{ currency: "EUR", total: "100.30" }, { currency: "USD", total: "2100.50" }]);
  });
  it("twenty-one are all there; the page files twenty at a time", () => {
    const l = at("2026-11-13", FRIDAY, ...Array.from({ length: 21 }, (_, i) => inv(`AP-${1000 + i}`)));
    expect([l.now.length, l.totals]).toEqual([21, [{ currency: "EUR", total: "2100.00" }]]);
  });
});

describe("whether nothing is due", () => {
  const quiet = (weekday: number | null, ...xs: PaydayInvoice[]) => at("2026-11-13", weekday, ...xs).quiet;
  it("not while anything open is due in those seven days, the seventh included, whatever its state; a day nobody read is not known", () => {
    expect([quiet(null), quiet(null, inv("A", { due_date: "2026-11-23" }))]).toEqual([true, true]);
    for (const due of ["2026-11-20", "2026-11-13", "2026-11-01", ""]) for (const status of ["ready", "waiting_cfo", "needs_review", "blocked"]) expect(quiet(null, inv("A", { due_date: due, status })), `${due} ${status}`).toBe(false);
    expect(quiet(null, inv("OWN", { own_bank: { state: "filed" }, due_date: "2026-11-16" }))).toBe(false);
    expect(quiet(null, inv("HELD", { status: "needs_review", due_date: "2026-12-30" })), "a stopped one, due later").toBe(false);
    expect(quiet(null, ...["paid", "paid_elsewhere", "rejected"].map((status) => inv(status, { status })), inv("C", { credit_note: { of: "Z" } }), inv("P", { practice_copy: { of: "X" } }))).toBe(true);
  });
  it("with a payment day: until that day", () => {
    expect([quiet(FRIDAY, inv("A", { due_date: "2026-11-20" })), quiet(FRIDAY, inv("A", { status: "waiting_cfo", due_date: "2026-11-19" }))]).toEqual([true, false]);
  });
});

it("neither the list nor the clock has a call that proposes, files, approves or pays", () => {
  for (const f of ["src/payouts/paydayList.ts", "cloud/src/payday.ts"]) {
    const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code, f).not.toMatch(/\.\s*(?:propose\w*|\w*[bB]atch\w*|approve\w*|pay\w*|retry|sign\w*|release\w*)\s*\(/);
    expect(code, f).not.toMatch(/\/v1\/engine\/(?:batch|proposals|invoices)/);
  }
  const type = /export type PaydayEngine = ([^;]+);/.exec(readFileSync("cloud/src/payday.ts", "utf8"))![1];
  expect(type).toBe('Pick<EngineApi, "invoices" | "sync">');
});

it("a made-up month of forty invoices: how often a person presses and signs, in three ways", () => {
  // Ten a week, due 14 or 30 days later; every Friday what cannot wait is paid. An invoice at a time: a press and a signature
  // each. Pay selected: a tick each, a press and a signature for each batch. This page: the ticks are there.
  const all = Array.from({ length: 40 }, (_, n) => { const came = Date.parse("2026-11-02T00:00:00Z") + Math.floor(n / 10) * 7 * 86_400_000 + (n % 5) * 86_400_000; return inv(`AP-${1000 + n}`, { due_date: new Date(came + (n % 2 ? 14 : 30) * 86_400_000).toISOString().slice(0, 10) }); });
  const gone = new Set<string>(); let batches = 0;
  for (let day = "2026-11-06"; gone.size < 40; day = nextPaydayAfter(day, FRIDAY)) {
    const now = at(day, FRIDAY, ...all.filter((i) => !gone.has(i.id))).now; expect(now.every((r) => r.tick && r.last! >= day)).toBe(true);
    batches += Math.ceil(now.length / 20); for (const r of now) gone.add(r.id);
  }
  console.log(`MONTH invoices 40: one at a time ${40} presses and ${40} signatures; Pay selected ${40 + batches} presses and ${batches} signatures; this page ${batches} presses and ${batches} signatures`);
  expect(batches).toBeLessThan(10);
});
