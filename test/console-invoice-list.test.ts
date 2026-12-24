// The Invoices list's search, sort, filters and totals (cloud/src/invoiceList.ts; 12 Dec 2026): the very string the
// console's script carries, run here. Totals are per currency; a converted total only at a rate Purser recorded (the
// FX advisor's conversions in GET /v1/treasury), said with its time; with a currency that has no recorded rate there is
// no converted total, never an invented one. Money in integer cents.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { INVOICE_LIST_JS } from "../cloud/src/invoiceList.js";
import { consolePage } from "../cloud/src/console.js";

type Inv = { id: string; vendor: string; invoice_no: string; total: string; currency: string; due_date?: string; issue_date?: string; received_at?: string; status?: string };
type Rec = { buy_currency: string; buy_cents: number; sell_currency: string; indicative_sell_cents: number; rate: string; rate_at: string; proposal_id: string };
const fns = runInNewContext(`${INVOICE_LIST_JS};({ invoiceQuery, invoiceSuppliers, currencyTotals, convertedTotal, invCents, invDate })`) as {
  invoiceQuery(items: Inv[], q: Record<string, string>): Inv[];
  invoiceSuppliers(items: Inv[]): string[];
  currencyTotals(items: Inv[]): { rows: [string, number, number][]; skipped: number; copies: number };
  convertedTotal(rows: [string, number, number][], recorded: unknown[]): { ok: boolean; target: string; cents?: number; missing?: string[]; used?: { from: string; to: string; per_unit: string; at: string; proposal_id: string }[] } | null;
  invCents(v: unknown): number | null;
  invDate(i: Partial<Inv>): string;
};
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const ids = (xs: Inv[]) => xs.map((x) => x.id);

const ITEMS: Inv[] = [
  { id: "AP-0001", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-21", total: "1850.00", currency: "EUR", due_date: "2027-01-08", issue_date: "2026-11-09" },
  { id: "AP-0002", vendor: "Café Noord", invoice_no: "CN-7", total: "120.00", currency: "EUR", due_date: "2026-12-01", issue_date: "2026-11-02" },
  { id: "AP-0003", vendor: "Acme Inc", invoice_no: "INV-555", total: "500.00", currency: "USD", issue_date: "2026-10-30" },
  { id: "AP-0004", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-30", total: "99.5", currency: "EUR", due_date: "2026-12-20", received_at: "2026-11-20T10:00:00.000Z" },
  { id: "AP-0005", vendor: "Pound Ltd", invoice_no: "PL-1", total: "250.00", currency: "GBP", due_date: "2026-12-15", issue_date: "2026-11-15" },
];

describe("search, sort and filters", () => {
  it("searches the supplier or the number, case and accents aside", () => {
    expect(ids(fns.invoiceQuery(ITEMS, { text: "bergtex" }))).toEqual(["AP-0001", "AP-0004"]);
    expect(ids(fns.invoiceQuery(ITEMS, { text: "cafe" }))).toEqual(["AP-0002"]);
    expect(ids(fns.invoiceQuery(ITEMS, { text: "inv-55" }))).toEqual(["AP-0003"]);
    expect(fns.invoiceQuery(ITEMS, { text: "nobody" })).toHaveLength(0);
  });

  it("sorts by date, amount and due date both ways; no due date sorts last; no sort keeps the order", () => {
    expect(ids(fns.invoiceQuery(ITEMS, { sort: "date", dir: "desc" }))).toEqual(["AP-0004", "AP-0005", "AP-0001", "AP-0002", "AP-0003"]);
    expect(ids(fns.invoiceQuery(ITEMS, { sort: "date", dir: "asc" }))).toEqual(["AP-0003", "AP-0002", "AP-0001", "AP-0005", "AP-0004"]);
    expect(ids(fns.invoiceQuery(ITEMS, { sort: "amount", dir: "desc" }))).toEqual(["AP-0001", "AP-0003", "AP-0005", "AP-0002", "AP-0004"]);
    expect(ids(fns.invoiceQuery(ITEMS, { sort: "due", dir: "asc" }))).toEqual(["AP-0002", "AP-0005", "AP-0004", "AP-0001", "AP-0003"]);
    expect(ids(fns.invoiceQuery(ITEMS, { sort: "due", dir: "desc" })).at(-1)).toBe("AP-0003");
    expect(ids(fns.invoiceQuery(ITEMS, {}))).toEqual(ids(ITEMS));
  });

  it("filters by supplier and by a date range (the issue date, else the day received), inclusive", () => {
    expect(ids(fns.invoiceQuery(ITEMS, { supplier: "Bergtex Textil GmbH" }))).toEqual(["AP-0001", "AP-0004"]);
    expect(ids(fns.invoiceQuery(ITEMS, { from: "2026-11-09", to: "2026-11-20" }))).toEqual(["AP-0001", "AP-0004", "AP-0005"]);
    // A malformed bound is ignored, not read as some other day.
    expect(fns.invoiceQuery(ITEMS, { from: "09-11-2026" })).toHaveLength(5);
    expect(fns.invDate({ received_at: "2026-11-20T10:00:00.000Z" })).toBe("2026-11-20");
    expect(plain(fns.invoiceSuppliers(ITEMS))).toEqual(["Acme Inc", "Bergtex Textil GmbH", "Café Noord", "Pound Ltd"]);
  });
});

describe("totals per currency, and a converted total only at a recorded rate", () => {
  it("totals each currency in cents, the largest first; an unreadable amount is left out and counted", () => {
    expect(fns.invCents("99.5")).toBe(9950);
    expect(fns.invCents("1,850.00")).toBeNull();
    const t = plain(fns.currencyTotals([...ITEMS, { id: "AP-9", vendor: "x", invoice_no: "1", total: "about 10", currency: "EUR" }]));
    expect(t).toEqual({ rows: [["EUR", 206950, 3], ["USD", 50000, 1], ["GBP", 25000, 1]], skipped: 1, copies: 0 });
    expect(fns.convertedTotal([["EUR", 100, 1]], [])).toBeNull();
  });

  it("adds up what is still one bill: no second copy, no reminder, a credit note taken off (24 Dec 2026)", () => {
    const b = (id: string, total: string, more: object = {}) => ({ id, vendor: "x", invoice_no: id, total, currency: "EUR", status: "blocked", ...more });
    const items = [b("AP-1", "100.00"), b("AP-2", "100.00", { findings: [{ code: "duplicate", level: "block" }] }), b("AP-3", "100.00", { doc_kind: "reminder", findings: [{ code: "reminder", level: "warn" }] }),
      b("AP-4", "30.00", { doc_kind: "credit_note" }), b("AP-5", "50.00", { findings: [{ code: "possible_duplicate", level: "review" }] }), b("AP-6", "7.00", { status: "paid", findings: [{ code: "duplicate", level: "block" }] })];
    expect(plain(fns.currencyTotals(items as never))).toEqual({ rows: [["EUR", 12700, 4]], skipped: 0, copies: 2 });
  });

  it("converts at the newest recorded pair, either way round, and names each rate with its time", () => {
    const rows = plain(fns.currencyTotals(ITEMS)).rows;
    const recorded: Rec[] = [
      // 500.00 USD bought for 460.00 EUR (the advisor's conversion, indicative): 1 USD = 0.92 EUR.
      { buy_currency: "USD", buy_cents: 50000, sell_currency: "EUR", indicative_sell_cents: 46000, rate: "0.92", rate_at: "2026-11-30T09:00:00.000Z", proposal_id: "P-0007" },
      // An older one for the same pair is not used.
      { buy_currency: "USD", buy_cents: 10000, sell_currency: "EUR", indicative_sell_cents: 8000, rate: "0.80", rate_at: "2026-10-01T09:00:00.000Z", proposal_id: "P-0001" },
      // 1,150.00 EUR sold for 1,000.00 GBP the other way round: 1 GBP = 1.15 EUR.
      { buy_currency: "GBP", buy_cents: 100000, sell_currency: "EUR", indicative_sell_cents: 115000, rate: "1.15", rate_at: "2026-11-28T09:00:00.000Z", proposal_id: "P-0006" },
    ];
    const cv = plain(fns.convertedTotal(rows, recorded))!;
    expect(cv.ok).toBe(true);
    expect(cv.target).toBe("EUR");
    // 2,069.50 EUR + 500.00 USD × 0.92 + 250.00 GBP × 1.15 = 2,069.50 + 460.00 + 287.50 = 2,817.00 EUR.
    expect(cv.cents).toBe(281700);
    expect(cv.used).toEqual([
      { from: "USD", to: "EUR", per_unit: "0.9200", rate: "0.92", at: "2026-11-30T09:00:00.000Z", proposal_id: "P-0007" },
      { from: "GBP", to: "EUR", per_unit: "1.1500", rate: "1.15", at: "2026-11-28T09:00:00.000Z", proposal_id: "P-0006" },
    ]);
    // Recorded the other way round (EUR bought with USD), the same rate follows from the amounts.
    const reversed = plain(fns.convertedTotal([["EUR", 10000, 1], ["USD", 1000, 1]], [{ buy_currency: "EUR", buy_cents: 9200, sell_currency: "USD", indicative_sell_cents: 10000, rate: "x", rate_at: "2026-11-30T09:00:00.000Z", proposal_id: "P-9" }]))!;
    expect(reversed).toMatchObject({ ok: true, cents: 10920 });
  });

  it("gives no converted total when a currency has no recorded rate, and says which; a malformed record counts as none", () => {
    const rows = plain(fns.currencyTotals(ITEMS)).rows;
    const onlyUsd = [{ buy_currency: "USD", buy_cents: 50000, sell_currency: "EUR", indicative_sell_cents: 46000, rate: "0.92", rate_at: "2026-11-30T09:00:00.000Z", proposal_id: "P-0007" }];
    expect(plain(fns.convertedTotal(rows, onlyUsd))).toEqual({ ok: false, target: "EUR", missing: ["GBP"] });
    expect(plain(fns.convertedTotal(rows, []))).toEqual({ ok: false, target: "EUR", missing: ["USD", "GBP"] });
    const bad = [{ buy_currency: "USD", buy_cents: 0, sell_currency: "EUR", indicative_sell_cents: 46000, rate: "0.92", rate_at: "2026-11-30T09:00:00.000Z" },
      { buy_currency: "USD", buy_cents: 50000, sell_currency: "EUR", indicative_sell_cents: 46000, rate: "0.92", rate_at: "not a time" },
      { buy_currency: "USD", buy_cents: 1.5, sell_currency: "EUR", indicative_sell_cents: 46000, rate: "0.92", rate_at: "2026-11-30T09:00:00.000Z" }];
    expect(plain(fns.convertedTotal([["EUR", 1, 1], ["USD", 1, 1]], bad))).toEqual({ ok: false, target: "EUR", missing: ["USD"] });
  });
});

describe("in the console", () => {
  it("carries the functions, reads the rates from GET /v1/treasury only, and says when there is none", () => {
    const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    expect(html).toContain(INVOICE_LIST_JS.trim().split("\n")[1]!);
    expect(html).toContain("const tr=await api('/v1/treasury')");
    expect(html).toContain("t('cs.il.no_rate',{missing:cv.missing.join(', '),target:cv.target})");
    expect(html).toContain("const shown=invoiceQuery(Q.sort?byStatus:byStatus.slice().reverse(),Q);");
  });
});
