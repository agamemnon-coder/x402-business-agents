// What a supplier's earlier invoices say of this one (src/ap/patternChecks.ts, 1 Jan 2027): VAT it never charged, an amount or a line far above all it asked, the same lines again weeks
// later, and a fixed amount that comes as regularly as rent. Each on both sides: what has to wait for a person, and what an honest supplier sends.
import { describe, expect, it } from "vitest";
import { codeFindings, statusOf, type Finding, type HistoryInvoice, type InvoiceCase } from "../src/ap/checkerCore.js";
import { itemOf } from "../src/ap/patternChecks.js";
import { askedOtherwise } from "../src/ap/askedOtherwise.js";
import { headingRows } from "../src/ap/headingRows.js";
import { vatNotExpected, vatOf } from "../src/ap/vatExpected.js";
import { paidClaim } from "../src/policy/paidClaim.js";
import { itemLines, servicePeriods } from "../src/ap/period.js";
import { parseApFallback } from "../src/ap/reading.js";
import { CLEARABLE_HOLDS } from "../src/lib/holdClear.js";
import { findingLine } from "../src/ui/i18n.js";

const DAY = 86_400_000, on = (from: string, days: number): string => new Date(Date.parse(`${from}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10), m2 = (c: number): string => (c / 100).toFixed(2);
interface Bill { no: string; date: string; lines?: [words: string, n: number, each: number][]; rate?: number; vatId?: string; extra?: string[]; came?: string; total?: number }
const IBAN = "DE89370400440532013000", WHO = "Bergtex Textil GmbH";
const textOf = (b: Bill): string => {
  const lines = b.lines ?? [["Linen fabric", 10, 10_000]], net = b.total ?? lines.reduce((n, [, q, e]) => n + q * e, 0), vat = Math.round((net * (b.rate ?? 0)) / 100);
  return [WHO, "Textilweg 4, 72760 Reutlingen", ...(b.vatId === "" ? [] : [`VAT ID: ${b.vatId ?? "DE123456789"}`]), `INVOICE ${b.no}`, `Invoice date: ${b.date}`, `Due date: ${on(b.date, 30)}`, ...(b.total ? [] : lines.map(([w, q, e]) => `${w} ${q} ${m2(q * e)}`)), `Subtotal EUR ${m2(net)}`, `VAT ${b.rate ?? 0}% EUR ${m2(vat)}`, `Total due EUR ${m2(net + vat)}`, ...(b.extra ?? []), `IBAN: ${IBAN}`, "BIC: COBADEFFXXX"].join("\n");
};
const earlier = (b: Bill, state: HistoryInvoice["state"] = "paid"): HistoryInvoice => { const text = textOf(b), r = parseApFallback(text); return { id: `AP-${b.no}`, vendor: r.vendor, invoiceNo: r.invoice_no, total: r.total, currency: r.currency, issueDate: r.issue_date, ownIssueDate: r.issue_date, receivedAt: `${b.came ?? b.date}T09:00:00.000Z`, state, accountKey: IBAN, blockedAsDuplicate: false, rejectedWhy: null, period: servicePeriods(text), lines: itemLines(text), vat: vatOf(r) }; };
function check(b: Bill, history: HistoryInvoice[] = [], country: string | undefined = "NL", text = textOf(b)): Finding[] {
  const c: InvoiceCase = { invoice: { id: null, reading: parseApFallback(text), text, receivedAt: `${b.came ?? b.date}T09:00:00.000Z`, accountSha256: null }, company: { name: "Northwind Outdoor (test)", ...(country ? { country } : {}) }, policy: { aloneLimit: { currency: "EUR", amount: "1000000.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: [WHO], blocked: [] }, currencies: ["EUR"] },
    suppliers: [{ id: "ben", name: WHO, last4: "3000", bic: "COBADEFFXXX", currency: "EUR", bank: { country: "DE", currency: "EUR", accountName: WHO, iban: IBAN, swiftCode: "COBADEFFXXX" } }], history, alreadyInLedger: null, supplierRequest: null, clearedTwins: [], released: null, releasedDebit: null, expected: null, today: b.came ?? b.date };
  return codeFindings(c);
}
const held = (b: Bill, history: HistoryInvoice[] = [], country?: string): string[] => check(b, history, country).filter((f) => f.level !== "warn").map((f) => f.code);

describe("VAT that was never charged, or cannot be right", () => {
  const none = [1, 2, 3].map((n) => earlier({ no: `B-${n}`, date: on("2026-06-01", n * 31), lines: [["Linen fabric", n, 10_000]] })), DUTCH = { vatId: "NL001234567B01" };
  it("waits for a person: a supplier that never charged it, at home and abroad", () => {
    for (const vatId of ["DE123456789", "NL001234567B01", ""]) { const f = check({ no: "B-9", date: "2026-10-01", rate: 19, vatId }, none); expect([vatId, f.filter((x) => x.level !== "warn").map((x) => x.code)]).toEqual([vatId, ["vat_not_expected"]]); expect(statusOf(f)).toBe("needs_review"); const says = f.find((x) => x.code === "vat_not_expected")!.detail; expect(says).toContain("charges EUR 190.00 VAT"); expect(says).toContain("none on its 3 earlier bills"); }
  });
  it("says nothing of a first bill where the company is not known to be Dutch: a German company with ordinary German bills, and one whose country nobody recorded", () => {
    const german = [1, 2, 3].map((n) => earlier({ no: `B-${n}`, date: on("2026-06-01", n * 31), rate: 19, lines: [["Linen fabric", n, 10_000]] }));
    for (const country of ["DE", "BE", "US", ""]) for (const before of [[], german, german.map((x) => ({ ...x, state: "ready" as const }))]) expect([country, before.length, check({ no: "B-9", date: "2026-10-01", rate: 19, lines: [["Linen fabric", 2, 10_000]] }, before, country).map((f) => f.code).filter((x) => x === "vat_not_expected")]).toEqual([country, before.length, []]);
    for (const country of ["DE", "BE"]) expect(check({ no: "B-9", date: "2026-10-01", rate: 21, vatId: "NL001234567B01" }, [], country)).toEqual([]);
  });
  it("is said of a first bill with VAT from a supplier of another member state, which may have delivered there: a warning, and never paid by itself", () => { for (const rate of [19, 21]) expect(check({ no: "B-9", date: "2026-10-01", rate }).map((f) => [f.code, f.level])).toEqual([["vat_not_expected", "warn"]]); });
  it("does not wait: a Dutch supplier, one outside the EU, one that charged it before, and where it is not known what was charged or where the company is", () => {
    expect(held({ no: "B-9", date: "2026-10-01", rate: 21, ...DUTCH })).toEqual([]); expect(held({ no: "B-9", date: "2026-10-01", rate: 20, vatId: "GB123456789" })).toEqual([]); expect(held({ no: "B-9", date: "2026-10-01", rate: 19, vatId: "" })).toEqual([]);
    expect(held({ no: "B-9", date: "2026-10-01", rate: 19 }, [...none, earlier({ no: "B-5", date: "2026-09-20", rate: 19, lines: [["Linen fabric", 5, 10_000]] })])).toEqual([]);
    expect(held({ no: "B-9", date: "2026-10-01", rate: 19 }, [], undefined as unknown as string)).not.toContain("x"); expect(held({ no: "B-9", date: "2026-10-01", rate: 21, ...DUTCH }, none.map(({ vat: _v, ...x }) => x))).toEqual([]);
  });
  it("a bill that was refused or still waits says nothing of what a supplier charges", () => {
    for (const state of ["rejected", "blocked", "needs_review"] as const) { expect(held({ no: "B-9", date: "2026-10-01", rate: 21, ...DUTCH }, none.map((x) => ({ ...x, state })))).not.toContain("vat_not_expected"); expect(check({ no: "B-9", date: "2026-10-01", rate: 19 }, [earlier({ no: "B-5", date: "2026-07-20", rate: 19, lines: [["Linen fabric", 5, 10_000]] }, state)]).map((f) => f.code)).toContain("vat_not_expected"); }
  });
  it("one with VAT that came in and was not paid yet opens no door for the next: only a paid one says the supplier may charge it", () => {
    const first = (state: HistoryInvoice["state"]): HistoryInvoice => earlier({ no: "B-4", date: "2026-09-12", rate: 19, lines: [["Linen fabric", 5, 10_000]] }, state), next: Bill = { no: "B-9", date: "2026-10-01", rate: 19, lines: [["Linen fabric", 3, 10_500]] };
    for (const state of ["ready", "waiting_cfo"] as const) { expect([state, held(next, [...none, first(state)])]).toEqual([state, ["vat_not_expected"]]); expect(check(next, [first(state)]).map((f) => [f.code, f.level])).toEqual([["vat_not_expected", "warn"]]); }
    expect(held(next, [...none, first("paid")])).toEqual([]);
  });
  it("a word of a fair or a course that is not what is billed frees nothing", () => {
    for (const extra of ["Of course we are glad to help.", "Our stand in hall 4 is open.", "Visit us at the fair in Frankfurt", "Hotel Adler is our neighbour", "Train your team with us"]) expect([extra, check({ no: "B-9", date: "2026-10-01", rate: 19, extra: [extra] }).map((f) => f.code)]).toEqual([extra, expect.arrayContaining(["vat_not_expected"])]);
    for (const words of ["Stand-up desk", "Course fabric", "Salon table", "Fair trade cotton"]) expect([words, check({ no: "B-9", date: "2026-10-01", rate: 19, lines: [[words, 2, 10_000]] }).map((f) => f.code)]).toEqual([words, expect.arrayContaining(["vat_not_expected"])]);
  });
  it("VAT under a name its label list does not know is VAT all the same, where there was none before", () => {
    for (const label of ["Steuer 19%", "Belasting 19 %", "Steuersatz 19%", "Imposta 19%", "Impuesto 19%", "Taxe 19 %"]) {
      const b: Bill = { no: "B-9", date: "2026-10-01", rate: 19, lines: [["Linen fabric", 2, 10_000]] }, text = textOf(b).replace("VAT 19%", label), c = check(b, none, "NL", text); expect([label, c.filter((f) => f.level !== "warn").map((f) => f.code)]).toEqual([label, ["vat_not_expected"]]);
    }
  });
  it("does not wait for what is taxed where it happens: a hotel, a meal, a fair, a taxi, a hired car", () => { for (const words of ["Hotel room, 2 nights", "Übernachtung mit Frühstück", "Restaurant, dinner for four", "Messe Frankfurt, stand", "Taxi to the airport", "Mietwagen 3 Tage", "Seminar fee", "Diesel"]) expect([words, check({ no: "H-1", date: "2026-10-01", rate: 19, lines: [[words, 2, 10_000]] })]).toEqual([words, []]); });
});

describe("an amount, or one line of it, far above all before", () => {
  const few = (n: number, q = (i: number): number => 8 + (i % 5)): HistoryInvoice[] => Array.from({ length: n }, (_, i) => earlier({ no: `B-${i + 1}`, date: on("2026-01-05", i * 9), lines: [["Linen fabric", q(i), 10_000], ["Wool thread", 5 + (i % 3), 1_500]] }));
  it("waits for a person: ten times the quantity, and a total far above the largest", () => {
    for (const n of [5, 12, 30]) { const f = check({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 100, 10_000], ["Wool thread", 6, 1_500]] }, few(n)); expect([n, f.filter((x) => x.level === "review").map((x) => x.code)]).toEqual([n, ["far_above_usual"]]); }
    const f = check({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 9, 10_000], ["Wool thread", 60, 1_500]] }, few(12)).filter((x) => x.level === "review"); expect(f.map((x) => x.code)).toEqual(["far_above_usual"]); expect(f[0]!.detail).toContain('The line "wool thread" comes to EUR 900.00 for 60. On 12 earlier bills of Bergtex Textil GmbH it was never more than EUR 105.00 for 7.');
  });
  it("with many earlier lines a smaller step says more: twice the largest waits after twenty, and not after six", () => { const twice: Bill = { no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 24, 10_000]] }; expect(held(twice, few(25))).toEqual(["far_above_usual"]); expect(held(twice, few(6))).toEqual([]); });
  it("does not wait with too few before, for a thing that was not bought before, for a dearer piece, nor for a little more than ever", () => {
    expect(held({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 100, 10_000]] }, few(4))).toEqual([]); expect(held({ no: "B-99", date: "2026-12-20", lines: [["Cotton twill", 30, 10_000]] }, few(25))).toEqual([]);
    expect(held({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 12, 19_000]] }, few(25))).toEqual([]); expect(held({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 17, 10_000]] }, few(25))).toEqual([]);
  });
  it("one that is far above and not paid yet does not become the largest the next is measured against; a paid one does", () => {
    const big = (state: HistoryInvoice["state"]): HistoryInvoice => earlier({ no: "B-98", date: "2026-12-01", lines: [["Linen fabric", 90, 10_000]] }, state), next: Bill = { no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 100, 10_000]] };
    expect(held(next, [...few(12), big("ready")])).toEqual(["far_above_usual"]); expect(held(next, [...few(12), big("paid")])).toEqual([]);
  });
  it("with fewer than five paid, one that is far above the others and not paid is no measure either, for a line and for the total", () => {
    const ready = few(12).map((x) => ({ ...x, state: "ready" as const })), big = (words: string): HistoryInvoice => earlier({ no: "B-98", date: "2026-12-01", lines: [[words, 90, 10_000]] }, "ready");
    expect(held({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 100, 10_000]] }, [...ready, big("Linen fabric")])).toEqual(["far_above_usual"]); expect(held({ no: "B-99", date: "2026-12-20", lines: [["Silk", 100, 10_000]] }, [...ready, big("Velvet")])).toEqual(["far_above_usual"]);
    // And a line of a total that is ordinary: the same thing, 30 of it, where one unpaid bill had 40 and all others 2.
    const two = few(12, () => 2).map((x) => ({ ...x, state: "ready" as const })); expect(held({ no: "B-99", date: "2026-12-20", lines: [["Wool thread", 60, 1_500]] }, [...two, earlier({ no: "B-98", date: "2026-12-01", lines: [["Wool thread", 50, 1_500]] }, "ready")])).toEqual(["far_above_usual"]);
  });
  it("where five bills were paid, the usual is the middle of those alone: bills that only came in do not raise it", () => {
    const paid = few(6), raised = Array.from({ length: 12 }, (_, i) => earlier({ no: `C-${i + 1}`, date: on("2026-06-05", i * 9), lines: [["Linen fabric", 45, 10_000]] }, "ready"));
    expect(held({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 60, 10_000]] }, [...paid, ...raised])).toEqual(["far_above_usual"]); expect(held({ no: "B-99", date: "2026-12-20", lines: [["Silk", 60, 10_000]] }, [...paid, ...raised])).toEqual(["far_above_usual"]);
  });
  it("the warning stays what it was: twice the usual is said, and holds nothing by itself", () => { const f = check({ no: "B-99", date: "2026-12-20", lines: [["Linen fabric", 25, 10_000]] }, few(6)); expect(f.map((x) => [x.code, x.level])).toEqual([["unusual_amount", "warn"]]); });
});

describe("the same invoice again, weeks later and a little dearer", () => {
  const first: Bill = { no: "B-20", date: "2026-09-01", lines: [["Linen fabric", 12, 41_250], ["Wool thread", 4, 1_490]] };
  it("waits for a person: under another number, 3 weeks or 3 months later, a few euros dearer, its last line cut in two", () => {
    for (const days of [1, 21, 60, 118]) for (const lines of [[["Linen fabric", 12, 41_250], ["Wool thread", 3, 1_490], ["Wool thread", 1, 1_930]], [["Linen fabric", 11, 41_250], ["Linen fabric", 1, 41_650], ["Wool thread", 4, 1_490]], first.lines!, [["Wool thread", 4, 1_490], ["Linen fabric", 12, 41_250]]] as Bill["lines"][]) expect([days, lines, held({ no: "B-31", date: on("2026-09-01", days), lines: lines! }, [earlier(first)])]).toEqual([days, lines, ["possible_duplicate"]]);
    expect(held({ no: "B-31", date: "2026-09-05", lines: [["Linen fabric", 1, 4_489]] }, [earlier({ no: "B-20", date: "2026-09-01", lines: [["Linen fabric", 1, 4_440]] })])).toEqual(["possible_duplicate"]);
  });
  it("does not wait: another quantity, another price, another thing, much dearer, or long ago", () => {
    for (const [lines, date] of [[[["Linen fabric", 13, 41_250], ["Wool thread", 4, 1_490]], "2026-09-22"], [[["Linen fabric", 12, 41_280], ["Wool thread", 4, 1_500]], "2026-09-22"], [[["Linen fabric", 12, 41_250], ["Cotton thread", 4, 1_590]], "2026-09-22"], [[["Linen fabric", 12, 41_250], ["Wool thread", 4, 4_490]], "2026-09-22"], [first.lines!, "2027-02-01"]] as [Bill["lines"], string][]) expect([lines, held({ no: "B-31", date, lines: lines! }, [earlier(first)])]).toEqual([lines, []]);
  });
});

describe("a fixed amount that comes regularly", () => {
  const RENT: Bill["lines"] = [["Rent of the warehouse", 1, 185_000]];
  /** Months of it, taken one after the other; the dates a few days off, as an office works. */
  const series = (n: number, step: (i: number) => number, lines = RENT): Bill[] => Array.from({ length: n }, (_, i) => ({ no: `H-2026-${String(i + 101)}`, date: on("2026-01-02", step(i)), lines: lines! }));
  const run = (bills: readonly Bill[]): string[][] => { const h: HistoryInvoice[] = []; return bills.map((b) => { const was = held(b, [...h]); h.push(earlier(b, "paid")); return was; }); };
  it("a second one inside the same month waits, also with the next number and the next month's date, and so does one whose number does not go on", () => {
    const before = series(6, (i) => i * 30 + (i % 3)).map((b) => earlier(b)), last = series(6, (i) => i * 30 + (i % 3)).at(-1)!;
    expect(held({ no: "H-2026-107", date: on(last.date, 9), lines: RENT! }, before)).toEqual(["possible_duplicate", ...Array<string>(1).fill("possible_duplicate")]); expect(held({ no: "H-2026-107", date: on(last.date, 30), came: on(last.date, 2), lines: RENT! }, before)).toContain("possible_duplicate");
    expect(held({ no: "H-2026-077", date: on(last.date, 30), lines: RENT! }, before)).toContain("possible_duplicate"); expect(held({ no: "H-2026-107", date: on(last.date, 18), lines: RENT! }, before)).toContain("possible_duplicate");
    const after = [...before, earlier({ no: "H-2026-107", date: on(last.date, 30), lines: RENT! })]; expect(held({ no: "H-2026-108", date: on(last.date, 34), lines: RENT! }, after)).toContain("possible_duplicate");
  });
  it("one that prints the month of an earlier one waits, and one where an earlier one still waits or was refused is no series", () => {
    const named = series(4, (i) => i * 30).map((b, i) => ({ ...b, lines: [[`Rent ${["January", "February", "March", "April"][i]!} 2026`, 1, 185_000]] as Bill["lines"] })), h = named.map((b) => earlier(b as Bill));
    expect(held({ no: "H-2026-105", date: on("2026-01-02", 120), lines: [["Rent April 2026", 1, 185_000]] }, h)).toContain("possible_duplicate"); expect(held({ no: "H-2026-105", date: on("2026-01-02", 120), lines: [["Rent May 2026", 1, 185_000]] }, h)).toEqual([]);
    const plain = series(4, (i) => i * 30); expect(held({ no: "H-2026-105", date: on("2026-01-02", 120), lines: RENT! }, plain.map((b, i) => earlier(b, i === 3 ? "needs_review" : "paid")))).toContain("possible_duplicate");
  });
  it("from the third on none waits: every week, every month, every quarter; only the second is asked about", () => {
    for (const [what, step] of [["a week", (i: number) => i * 7], ["a month", (i: number) => i * 30.4 + (i % 3)], ["four weeks", (i: number) => i * 28]] as const) { const r = run(series(12, (i) => Math.round(step(i)))); expect([what, r.map((x) => x.length)]).toEqual([what, [0, 1, ...Array<number>(10).fill(0)]]); }
    expect(run(series(5, (i) => i * 91)).map((x) => x.length)).toEqual([0, 1, 0, 0, 0]);
  });
  it("also over the turn of the year, where the number begins anew", () => { const b = ["2026-10-01", "2026-11-02", "2026-12-01", "2027-01-04"].map((date, i): Bill => ({ no: i < 3 ? `2026-${110 + i}` : "2027-001", date, lines: RENT! })); expect(run(b).map((x) => x.length)).toEqual([0, 1, 0, 0]); });
});

describe("honest suppliers over two years, made up", () => {
  let seed = 7; const rnd = (): number => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  /** A supplier with a busy season: how often it sends, how much its orders vary, and how many times an ordinary month the busy one is. */
  const supplier = (every: number, peak: number): Bill[] => Array.from({ length: Math.floor(730 / every) }, (_, i) => { const date = on("2025-01-06", i * every), month = Number(date.slice(5, 7)), times = month === 12 ? peak : month === 11 ? 1 + (peak - 1) / 2 : 1, n = Math.max(1, Math.round(20 * times * (0.7 + rnd() * 0.6))); return { no: `S-${1000 + i}`, date, lines: [["Gift box", n, 2_450 + Math.floor(rnd() * 90)], ["Ribbon", 1 + Math.floor(rnd() * 9), 310 + Math.floor(rnd() * 9)]] }; });
  it("seasonal peaks: three times an ordinary month is asked about at most once a supplier, with a monthly bill never", () => {
    const count = (every: number, peak: number): number[] => Array.from({ length: 6 }, () => { const h: HistoryInvoice[] = []; return supplier(every, peak).reduce((n, b) => { const waits = held(b, [...h]).includes("far_above_usual"); h.push(earlier(b)); return n + Number(waits); }, 0); });
    for (const peak of [2, 3]) expect([peak, Math.max(...count(30, peak))]).toEqual([peak, 0]); expect(Math.max(...count(7, 2))).toBeLessThanOrEqual(1); expect(Math.max(...count(7, 3))).toBeLessThanOrEqual(2);
  }, 60_000);
});

describe("a printed line", () => { it("is its words, how many and what it comes to", () => { for (const [l, words, n, cents] of [["leinenstoff natur, 50 m rolle 10 4.320,10", "leinenstoff natur, 50 m rolle", 10, 432_010], ["leinenstoff 10 432,01 4.320,10", "leinenstoff", 10, 432_010], ["3 x gift box 73.50", "gift box", 3, 7_350], ["storage november 2026 eur 250.00", "storage november", 2026, 25_000], ["consultancy 250.00", "consultancy", null, 25_000]] as const) expect([l, itemOf(l)]).toEqual([l, expect.objectContaining({ words, n, cents })]); expect(itemOf("bergtex textil gmbh")).toBeNull(); expect(itemOf("10 20 30,00")).toBeNull(); }); });

describe("time on a hostile paper", () => {
  const ms = (f: () => unknown): number => { const from = process.cpuUsage(); f(); const u = process.cpuUsage(from); return (u.user + u.system) / 1000; };
  it("a line of the same figures over and over costs no time, whatever it ends with", () => {
    for (const unit of ["1 ", "1", "1 1", "€ ", "€ 1 ", "1 € ", "1,1 ", "1.1 eur ", "- 1 ", "eur ", "% ", "a 1 ", "stuks ", "3 x ", "  ", "a ", "1'"]) for (const end of [";", "", "a", " 1,00", " 1,00;"]) for (const start of ["Code ", "3 x code ", ""]) {
      const l = (start + unit.repeat(200)).slice(0, 190) + end; expect([l.slice(0, 30), end, ms(() => itemOf(l)) < 100]).toEqual([l.slice(0, 30), end, true]);
    }
  });
  it("nor do the other patterns of 1 January 2027: what was paid, what is asked, VAT by another name, fields beside each other", () => {
    const TOKENS = ["1 ", "€ ", "1,00 ", "1 000,00 ", "a ", "betaald ", "reeds ", "rest due ", "bedrag ", "zu zahlen ", "à payer ", "Steuer ", "19% ", "tot ", "Rechnungs-Nr. ", "3. Dezember 2026 ", ". ", "- "];
    const c = (text: string): InvoiceCase => ({ invoice: { id: null, reading: { ...parseApFallback(""), total: "100.00", currency: "EUR" }, text, receivedAt: null, accountSha256: null }, company: { name: "x", country: "NL" } }) as unknown as InvoiceCase;
    for (const a of TOKENS) for (const b of TOKENS) for (const end of [";", "€ 1,00;"]) { const l = (a + b).repeat(300).slice(0, 395) + end; expect([a, b, ms(() => { paidClaim(l, "100.00"); askedOtherwise(l, "100.00", "EUR"); headingRows(l); vatNotExpected(c(l), []); }) < 250]).toEqual([a, b, true]); }
  }, 30_000);
});

describe("the new reasons", () => {
  it("can be answered by an owner's look, and are said in both languages, with every figure and name", () => {
    const many = Array.from({ length: 6 }, (_, i) => earlier({ no: `B-${i + 1}`, date: on("2026-06-05", i * 9), lines: [["Linen fabric", 8 + i, 10_000]] })), copy: Bill = { no: "B-20", date: "2026-09-01", lines: [["Linen fabric", 12, 41_250], ["Wool thread", 4, 1_490]] };
    const f = [check({ no: "B-9", date: "2026-10-01", rate: 19 }, many), check({ no: "B-9", date: "2026-10-01", rate: 19 }, many.slice(0, 1)), check({ no: "B-9", date: "2026-10-01", rate: 19 }), check({ no: "B-9", date: "2026-10-01", lines: [["Linen fabric", 90, 10_000]] }, many), check({ no: "B-9", date: "2026-10-01", lines: [["Cotton", 900, 1_000]] }, many), check({ ...copy, no: "B-31", date: "2026-10-20", lines: [["Linen fabric", 12, 41_250], ["Wool thread", 4, 1_530]] }, [earlier(copy)])]
      .flat().filter((x) => ["vat_not_expected", "far_above_usual", "possible_duplicate"].includes(x.code));
    expect(f.map((x) => x.code)).toEqual(["vat_not_expected", "vat_not_expected", "vat_not_expected", "far_above_usual", "far_above_usual", "possible_duplicate"]);
    for (const x of f) { const nl = findingLine({ code: x.code, detail: x.detail }, "nl"); expect(nl, x.detail).not.toBe(x.detail); expect(nl).not.toMatch(/\$\d|\b(?:the|bills|before)\b/); if (x.level === "review") expect(CLEARABLE_HOLDS.has(x.code)).toBe(true); }
  });
});
