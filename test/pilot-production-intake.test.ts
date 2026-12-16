// A pilot company on the product's own cloud (DEPLOYMENT=production: noSamples) takes invoices in the three ways the
// pilot guide promises (docs/pilot/guide.md, step 2): a generated scenario pack, an invoice typed in the console, and
// its own PDF. Production refuses the demo and the /try test companies (test/cloud-production-samples.test.ts); this
// holds that a pilot company is neither, so none of its ways in is refused there.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { intakeUsage } from "../cloud/src/pilot.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const invoiceText = (no: string, iban: string) => [
  "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", `INVOICE ${no}`, "Invoice date: 9 November 2026", "Due date: 8 January 2027",
  "Subtotal EUR 1,000.00", "VAT 19% EUR 190.00", "Total due EUR 1,190.00", `IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`,
].join("\n");
const typed = {
  supplier: { name: "Bergtex Textil GmbH", iban: "DE89 3704 0044 0532 0130 00", bic: "COBADEFFXXX", street: "Textilweg 4", city: "72760 Reutlingen", vat_id: "DE123456789", language: "de" },
  invoice_no: "BTX-2026-611", issue_date: "2026-11-05", due_date: "2026-12-05", lines: [{ description: "Leinenstoff natur", quantity: 2, unit_price: "400.00" }], vat_rate: 19,
};

describe("a pilot company on the production cloud", () => {
  let c: TestCloud;
  let P: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    c.env.noSamples = true;
    P = await c.tenant("prod-pilot", { pilot: true });
  }, 60_000);
  afterAll(() => c.close());

  it("is not taken for a demo or test company: its session answers", async () => {
    const s = await c.req("GET", "/v1/sandbox", { key: P.session });
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ sandbox: true, pilot: true });
  });

  it("generates a scenario pack, files a typed invoice and its own PDF, each counted on its channel", async () => {
    const gen = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "mixed", n: 3, seed: "prod-1" } });
    expect(gen.status, JSON.stringify(gen.json)).toBe(201);
    const typedR = await c.req("POST", "/v1/sandbox/invoices", { key: P.session, body: typed });
    expect(typedR.status, JSON.stringify(typedR.json)).toBe(201);
    const own = await c.req("POST", "/v1/engine/documents", { key: P.session, body: { filename: "own.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-612", "DE89370400440532013000"))) } });
    expect(own.status, JSON.stringify(own.json)).toBe(200);
    const by = (await intakeUsage(c.env.sql, P.id, c.clock.now)).by_channel;
    expect(by.generated).toBe(3);
    expect(by.manual).toBe(1);
    expect(by.upload).toBe(1);
  }, 120_000);

  it("still refuses a real IBAN in its own PDF: production changes nothing about the sandbox's rules", async () => {
    const real = await c.req("POST", "/v1/engine/documents", { key: P.session, body: { filename: "real.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-613", "NL02ABNA0123456789"))) } });
    expect(real.status).toBe(200);
    const inv = real.json.invoice as { status: string; payable: boolean; findings: { code: string }[] };
    expect(inv.payable).toBe(false);
    expect(inv.findings.map((f) => f.code)).toContain("sandbox_real_iban");
  }, 120_000);
});
