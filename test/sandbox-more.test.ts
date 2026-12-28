// More to try in the Sandbox (27 Dec 2026; cloud/src/consoleSandboxMore.ts, src/sandbox/generator.ts trapPack): each trap is
// caught by the engine's own checks; a made-up invoice comes in without the company's agreement and is never paid alone; one
// that is not said to be made up is still refused; and what a PDF's words give is never the supplier's name or account.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDF_FIELDS_JS, SANDBOX_MORE_WORDS, TRAPS } from "../cloud/src/consoleSandboxMore.js";
import { FRAUD_SCENARIOS, trapPack } from "../src/sandbox/generator.js";
import { TEST_IBANS } from "../cloud/src/pilot.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const page = runInNewContext(`${PDF_FIELDS_JS};({pdfFields,aiInvoices})`) as { pdfFields(t: string): Record<string, unknown>; aiInvoices(t: string, ibans: string[], now: number): Record<string, unknown>[] | null };
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe("a trap", () => {
  let c: TestCloud, A: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("traps", { sandbox: true, agreement: false }); }, 60_000);
  afterAll(() => c.close());

  it("is offered for every kind the generator makes, in both languages", () => {
    expect([...TRAPS].sort()).toEqual([...FRAUD_SCENARIOS].sort());
    for (const w of [SANDBOX_MORE_WORDS.en, SANDBOX_MORE_WORDS.nl] as Record<string, string>[]) for (const k of TRAPS) { expect(w[k]).toBeTruthy(); expect(w[`${k}_p`]).toBeTruthy(); }
    expect(Object.keys(SANDBOX_MORE_WORDS.nl)).toEqual(Object.keys(SANDBOX_MORE_WORDS.en));
    expect(trapPack({ seed: "s", trap: "duplicate", today: "2026-12-27" })).toHaveLength(2);
  });

  it.each([...TRAPS])("%s: made, and stopped by the checks", async (trap) => {
    const r = await c.req("POST", "/v1/sandbox/generate", { key: A.key, body: { pack: "fraud_week", n: 1, trap, seed: `t-${trap}` } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const last = (r.json.filed as { scenario: string; invoice: { payable: boolean; findings: string[] } | null }[]).at(-1)!;
    expect(last.scenario).toBe(trap); expect(last.invoice, JSON.stringify(r.json)).toMatchObject({ payable: false }); expect(last.invoice!.findings.length).toBeGreaterThan(0);
  }, 30_000);

  const typed = (o: object = {}) => ({ supplier: { name: "Made Up Paper", iban: TEST_IBANS[0]!.iban }, invoice_no: "MP-2026-1", issue_date: "2026-12-01", due_date: "2026-12-31", lines: [{ description: "Paper", quantity: 2, unit_price: "40.00" }], vat_rate: 21, ...o });
  it("a made-up invoice comes in without an agreement; the same without that word, or with a real account, does not", async () => {
    expect((await c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: typed() })).status).toBe(403);
    expect((await c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: typed({ made_up: false }) })).status).toBe(400);
    expect((await c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: typed({ made_up: true, supplier: { name: "Made Up Paper", iban: "NL02ABNA0123456789" } }) })).status).toBe(400);
    const ok = await c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: typed({ made_up: true }) });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const id = (ok.json.invoice as { id: string }).id;
    expect((await c.env.sql.first<{ scenario: string }>("SELECT scenario FROM sandbox_generated WHERE tenant_id = ? AND invoice_id = ?", [A.id, id]))?.scenario).toBe("made_up");
    // It is not Purser's own practice invoice, which is what the practice limit pays without a signature.
    const all = (await c.req("GET", "/v1/engine/invoices", { key: A.key })).json.items as { id: string; practice?: boolean }[];
    expect(all.find((i) => i.id === id)).toBeTruthy(); expect(!!all.find((i) => i.id === id)!.practice).toBe(false);
  }, 30_000);
});

describe("what is read from a PDF on the device", () => {
  it("is the number, the days, the VAT and the total, in four languages, and nothing about who", () => {
    expect(plain(page.pdfFields("Jansen Loodgieters\nFactuurnummer: JL-2026-77\nFactuurdatum: 03-12-2026\nVervaldatum: 02-01-2027\nNL91 ABNA 0417 1643 00\nSubtotaal 1.000,00\nBTW 21% 210,00\nTotaal te betalen EUR 1.210,00"))).toEqual({ total: "1210.00", vat: 21, no: "JL-2026-77", issue: "2026-12-03", due: "2027-01-02" });
    expect(plain(page.pdfFields("Invoice number: A-101\nInvoice date: 1 December 2026\nDue 31 Dec 2026\nVAT 20%\nTotal $1,234.56"))).toMatchObject({ total: "1234.56", no: "A-101", issue: "2026-12-01", due: "2026-12-31", vat: 20 });
    expect(plain(page.pdfFields("Rechnungsnummer: RE-9\nMwSt 19 %\nGesamtbetrag 658,11 EUR"))).toMatchObject({ total: "658.11", vat: 19, no: "RE-9" });
    for (const junk of ["", "no numbers here", "Total", "31-02-2026 datum"]) expect(page.pdfFields(junk)).not.toHaveProperty("total");
    expect(JSON.stringify(page.pdfFields("Jansen B.V. NL91 ABNA 0417 1643 00 Totaal 10,00"))).not.toMatch(/Jansen|ABNA/);
  });
});

describe("the answer of somebody's own AI", () => {
  const at = Date.parse("2026-12-27T12:00:00Z"), ib = ["TEST1", "TEST2"];
  it("is found in the words around it, and each invoice gets a test account whatever it said", () => {
    const xs = page.aiInvoices('Sure!\n```json\n[{"supplier":"A","iban":"NL91ABNA0417164300","invoice_no":"X-1","lines":[{"description":"Work","quantity":"3","unit_price":12.5}]},{"supplier":"B","amount":"99,95"}]\n```\nGood luck', ib, at)!;
    expect(plain(xs)).toMatchObject([{ supplier: { name: "A", iban: "TEST1" }, invoice_no: "X-1", issue_date: "2026-12-27", lines: [{ description: "Work", quantity: 3, unit_price: "12.50" }], vat_rate: 21 }, { supplier: { name: "B", iban: "TEST2" }, invoice_no: "AI-1002", lines: [{ unit_price: "99.95" }] }]);
    expect(JSON.stringify(xs)).not.toContain("ABNA");
  });
  it("reads an amount as it is written, a supplier with a name in it, and a list after other brackets", () => {
    const one = (o: object) => page.aiInvoices(`Here [as asked] is [5] it: ${JSON.stringify([o])}`, ib, at)![0] as { supplier: { name: string }; lines: { unit_price: string }[] };
    for (const [v, want] of [["1,250.00", "1250.00"], ["1.250,00", "1250.00"], ["€ 1.250", "1250.00"], ["99,9", "99.90"], [1250, "1250.00"]] as const) expect(one({ amount: v }).lines[0]!.unit_price, String(v)).toBe(want);
    expect(one({ supplier: { name: "Acme" }, amount: 1 }).supplier.name).toBe("Acme");
    // What cannot be read stays as written, and the route refuses it: never another amount in its place.
    for (const v of ["a lot", "-5", undefined, 0]) expect(one({ amount: v }).lines[0]!.unit_price, String(v)).not.toMatch(/^\d{1,9}\.\d{2}$/);
  });
  it("an amount with a thousand in it is that amount; one that could be two things is left for the route to refuse", () => {
    const m = (v: string) => runInNewContext(`${PDF_FIELDS_JS};smMoney(${JSON.stringify(v)})`) as string;
    expect(["1.250,50", "1,250.50", "1.250", "1 250", "12,5", "250", "€ 1.234.567,89"].map(m)).toEqual(["1250.50", "1250.50", "1250.00", "1250.00", "12.50", "250.00", "1234567.89"]);
    for (const v of ["0.125", "0,125", "1234.567", "1.25.000", "1.250,500", "abc", ""]) expect(m(v), v).not.toMatch(/^\d{1,9}\.\d{2}$/);
  });
  it("is refused when it is no list", () => { for (const bad of ["", "I cannot do that", "[1,2]", "{", "[]"]) expect(page.aiInvoices(bad, ib, at), bad).toBeNull(); });
});
