// Purser Cloud's overview (site audit, 2 Dec): "1 invoice waiting for the CFO" in one card, "Invoices waiting for you 2"
// in the next, and /ask's Approvals badge 1. One definition: an invoice waits when it waits for the CFO's Face ID
// (status waiting_cfo), the number the KPI, /ask's badge and the deep link #/invoices?f=waiting_cfo all count. The table of
// work is "to act on" (waiting for the CFO plus those a person must check), named so, never "waiting". The demo
// company's cash is labelled as the demo's books, the live Airwallex sandbox balances as live sandbox money, and the cash
// chart, which draws the running total of in minus out, says it is cumulative. On a phone the work comes before the globe.
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { OVERVIEW_PLUS_JS } from "../cloud/src/consoleOverviewPlus.js";
import { CO_WORDS } from "../cloud/src/consoleCompany.js";

const CW_EN = CO_WORDS.en as Record<string, string>, CW_NL = CO_WORDS.nl as Record<string, string>;

const en = MESSAGES.en as Record<string, string>, nl = MESSAGES.nl as Record<string, string>;

describe("one number for what waits", () => {
  it("no console string calls the to-do list 'waiting'; 'waiting' is the CFO's queue only", () => {
    for (const [k, v] of Object.entries(en)) if (k.startsWith("cs.") && /invoices waiting for you/i.test(v)) throw new Error(`${k}: ${v}`);
    expect(en["cs.ov2.wait_h"]).toBe("Invoices to act on");
    // 12 Dec 2026 (the owner: far less text): one short line, still apart: waiting is the CFO's, the rest a check.
    expect(en["cs.ov2.wait_sub"]).toBe("{n} wait for the CFO's Face ID; the rest need a check.");
    expect(nl["cs.ov2.wait_h"]).toBe("Facturen om af te handelen");
  });

  it("the overview counts waiting with one filter: waiting_cfo, the KPI's number and the table's sub", () => {
    expect(OVERVIEW_PLUS_JS).toContain("wait=items.filter((i)=>i.status==='waiting_cfo'&&!gone.has(i.id))");
    expect(OVERVIEW_PLUS_JS).toContain("t('cs.ov2.wait_sub',{n:wait.length})");
    expect(OVERVIEW_PLUS_JS).toContain("href:'#/invoices?f=waiting_cfo'");
  });

  it("the company page's KPI uses the same words as the overview's", () => {
    expect(CW_EN.k_wait).toBe("Invoices waiting for the CFO");
    expect(CW_EN.k_cash).toBe("Net cash flow, cumulative");
    expect(CW_NL.k_cash).toBe("Netto kasstroom, cumulatief");
  });
});

describe("labels that say what a figure is", () => {
  it("the cash chart says it is cumulative (it draws the running total of in minus out)", () => {
    expect(en["cs.dash.cash_title"]).toBe("Net cash flow, cumulative");
    expect(nl["cs.dash.cash_title"]).toBe("Netto kasstroom, cumulatief");
    expect(en["cs.ch.cash_desc"]).toMatch(/^Cumulative net cash/);
  });

  it("the demo company's cash says it is the demo's books; the live sandbox card says it is live sandbox money", () => {
    expect(en["cs.ov2.demo_books"]).toBe("demo books");
    expect(OVERVIEW_PLUS_JS).toContain("label:sw('k_cash')+(m.demo?' · '+t('cs.ov2.demo_books'):'')");
    expect(en["cs.awl.ov_title"]).toBe("Airwallex sandbox balances, live (not the demo company's)");
  });

  it("on a phone the work (the invoices to act on) comes before the globe", () => {
    expect(OVERVIEW_PLUS_JS).toContain("const phone=matchMedia('(max-width: 640px)').matches");
    // 11 Dec: the rows are widgets; 13 Dec 2026 (W, in this order: the figures, then the work).
    expect(OVERVIEW_PLUS_JS).toMatch(/const W=\[\['figures',kpis\],\['work',el\('div','ov-row ov-r84',\[table,approve\]\)\]/);
    // 21 Dec 2026: what needs the person is Home's own first list, above all of these; the globe comes last.
    expect(OVERVIEW_PLUS_JS).toMatch(/if\(phone\)\{const off=wgState\(m\)\.hidden;dash\.append\(\.\.\.W\.filter\([^\n]*,\.\.\.\(net\?\[net\]:\[\]\)\)\}/);
  });
});
