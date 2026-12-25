// The pilot exit report's amounts (16 Dec 2026, cloud/src/pilotFigures.ts moneyFigures): what was invoiced, what the
// checks stopped as fraud or a duplicate (never paid), and what was paid on test money, per currency and per group (the
// company's own invoices and the practice ones apart). No rate is guessed between currencies; an invoice whose total or
// currency does not read is counted apart, never as zero. Amounts are integer cents.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moneyFigures, type Invoice } from "../cloud/src/pilotFigures.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const inv = (o: { total: string; currency?: string; status?: string; codes?: string[]; group?: "yours" | "practice" }): Invoice => {
  const findings = (o.codes ?? []).map((code) => ({ code, level: "block" }));
  return {
    row: { id: "AP-x", vendor: "V", invoice_no: "1", currency: o.currency ?? "EUR", total: o.total, status: o.status ?? "ready", received_at: "2026-12-16T00:00:00Z", body_json: "{}" },
    body: { findings }, status: o.status ?? "ready", findings, group: o.group ?? "yours", credit: false, bounced: null, failed: false, aside: false, decided: null, let_go: false, released: false, copy_of: null,
  };
};

describe("the exit report's amounts", () => {
  it("sums invoiced, stopped and paid per currency, in cents, each group apart", () => {
    const m = moneyFigures([
      inv({ total: "1190.00" }),
      inv({ total: "500.50", status: "paid" }),
      inv({ total: "2000.00", status: "blocked", codes: ["possible_fraud"] }),
      inv({ total: "99.99", currency: "GBP", status: "paid", group: "practice" }),
      inv({ total: "300.00", status: "blocked", codes: ["duplicate"], group: "practice" }),
    ]);
    expect(m.yours).toEqual({ invoiced: { EUR: 369050 }, stopped: { EUR: 200000 }, paid: { EUR: 50050 }, failed: {}, credits: {}, unreadable: 0 });
    expect(m.practice).toEqual({ invoiced: { GBP: 9999, EUR: 30000 }, stopped: { EUR: 30000 }, paid: { GBP: 9999 }, failed: {}, credits: {}, unreadable: 0 });
    expect(m.all.invoiced).toEqual({ EUR: 399050, GBP: 9999 });
    expect(m.all.stopped).toEqual({ EUR: 230000 });
  });

  it("never counts a paid invoice as stopped, and never mixes currencies", () => {
    const m = moneyFigures([inv({ total: "100.00", status: "paid", codes: ["possible_fraud"] }), inv({ total: "100.00", currency: "USD" })]);
    expect(m.all.stopped).toEqual({});
    expect(m.all.paid).toEqual({ EUR: 10000 });
    expect(m.all.invoiced).toEqual({ EUR: 10000, USD: 10000 });
  });

  it("counts an unreadable total or currency apart, never as zero and never as an amount", () => {
    const m = moneyFigures([inv({ total: "ten euros" }), inv({ total: "10.00", currency: "euro" }), inv({ total: "1e9" }), inv({ total: "5.00" })]);
    expect(m.all.unreadable).toBe(3);
    expect(m.all.invoiced).toEqual({ EUR: 500 });
  });
});

describe("GET /v1/pilot/program carries the amounts", () => {
  let c: TestCloud;
  let P: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); P = await c.tenant("money-pilot", { pilot: true }); }, 60_000);
  afterAll(() => c.close());

  it("for a pilot company's own records: a fraud week's stopped invoices show as an amount stopped, nothing paid", async () => {
    expect((await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "fraud_week", n: 5, seed: "money-1" } })).status).toBe(201);
    const r = await c.req("GET", "/v1/pilot/program", { key: P.session });
    expect(r.status).toBe(200);
    const money = r.json.money as { all: { invoiced: Record<string, number>; stopped: Record<string, number>; paid: Record<string, number> } };
    expect(Object.keys(money.all.invoiced).length).toBeGreaterThan(0);
    expect(Object.values(money.all.stopped).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(money.all.paid).toEqual({});
  }, 120_000);
});

describe("the exit report page", () => {
  it("shows the amounts, in English and Dutch, and says no rate is guessed", async () => {
    const { EXIT_JS, EXIT_WORDS } = await import("../cloud/src/consoleExit.js");
    for (const k of ["k_money", "money_h", "m_invoiced", "m_stopped", "m_paid", "m_note", "m_unread", "pdf_report", "pdf_accountant"] as const) {
      expect(EXIT_WORDS.en[k], k).toBeTruthy();
      expect(EXIT_WORDS.nl[k], k).toBeTruthy();
    }
    expect(EXIT_WORDS.en.m_note).toMatch(/no exchange rate is guessed/);
    expect(EXIT_JS).toContain(",groups,money,fraud");
    // The two papers: only after the pilot check returned, by the routes that check it again.
    const papers = EXIT_JS.indexOf("/v1/sandbox/report.pdf");
    expect(papers).toBeGreaterThan(EXIT_JS.indexOf("if(!P.pilot){")); expect(EXIT_JS).toContain("/v1/sandbox/accountant.pdf");
  });
});
