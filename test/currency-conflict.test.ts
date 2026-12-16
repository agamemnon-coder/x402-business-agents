// A document that names two currencies for itself (16 Dec 2026, an attack round on the parser): the total line said
// EUR 1,000.00, a line below said "All amounts in GBP", and the invoice came out ready to pay in EUR. Code never picks
// between them: a statement of the document's currency that differs from the total line's holds the invoice for a
// person (finding ambiguous_total). The same currency stated twice changes nothing.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { statedCurrencies, totalAmbiguity } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { pdfOf } from "./fakes/pdf.js";

const head = "Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nINVOICE BTX-2026-77\nInvoice date: 2 November 2026\nDue date: 8 January 2027\n";
const bank = "\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX\nPayment reference: BTX-2026-77";
const doc = (total: string, extra = "") => `${head}${total}${extra ? `\n${extra}` : ""}${bank}`;

describe("a statement of the document's currency", () => {
  it("is read in the languages invoices come in, by code and by name", () => {
    expect(statedCurrencies("All amounts in GBP.")).toEqual(["GBP"]);
    expect(statedCurrencies("All amounts are in US dollars")).toEqual(["USD"]);
    expect(statedCurrencies("Currency: CHF")).toEqual(["CHF"]);
    expect(statedCurrencies("Alle Beträge in USD")).toEqual(["USD"]);
    expect(statedCurrencies("Währung: EUR")).toEqual(["EUR"]);
    expect(statedCurrencies("Alle bedragen zijn in GBP")).toEqual(["GBP"]);
    expect(statedCurrencies("Valuta: USD")).toEqual(["USD"]);
    expect(statedCurrencies("Tous les montants sont en USD")).toEqual(["USD"]);
    expect(statedCurrencies("Devise : GBP")).toEqual(["GBP"]);
    expect(statedCurrencies("Payable in pounds sterling")).toEqual(["GBP"]);
    // Not a statement about this document: a sentence that only mentions a currency.
    expect(statedCurrencies("Our list prices in USD are available on request.")).toEqual([]);
    expect(statedCurrencies("Late payment fee: €6,00")).toEqual([]);
  });

  it("that differs from the total line's makes the total ambiguous; the same one does not", () => {
    expect(totalAmbiguity(doc("Total due EUR 1,000.00", "All amounts in GBP."))).toMatch(/EUR.*GBP.*a person/);
    expect(totalAmbiguity(doc("Total due EUR 1,000.00", "Prices are quoted in USD and payable in USD."))).toMatch(/USD/);
    expect(totalAmbiguity(doc("Total due EUR 1,000.00", "All amounts in EUR."))).toBeNull();
    expect(totalAmbiguity(doc("Total due EUR 1,000.00"))).toBeNull();
  });
});

describe("through the inbox", () => {
  const IBAN = "DE89370400440532013000";
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let dir: string, db: DB, deps: InboxDeps;
  beforeEach(() => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cur-"));
    db = openDb(":memory:");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
    deps = { dir, reader: parserOnly, now: () => new Date("2026-11-08T10:00:00Z") };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const status = async (text: string) => { const out = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "c.pdf", source: "upload" }); return out.kind === "invoice" ? apInvoice(db, out.invoice.id)! : null; };

  it("the invoice that says EUR on its total and GBP for all amounts is held for a person, never ready", async () => {
    const inv = (await status(doc("Total due EUR 1,000.00", "All amounts in GBP.")))!;
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.map((f) => f.code)).toContain("ambiguous_total");
  });

  it("the same invoice without the second currency is ready, as before", async () => {
    expect((await status(doc("Total due EUR 1,000.00", "All amounts in EUR.")))!.status).toBe("ready");
  });
});

// ---- A total with a dash for its cents ("€ 1.000,-"): how Dutch, German and Swiss invoices write a round amount -------
import { amountsIn, parseApFallback, readingCheck, totalIsNegative } from "../src/ap/reading.js";

describe("a round amount written with a dash for its cents", () => {
  const total = (line: string) => { const r = parseApFallback(doc(line)); return `${r.total} ${r.currency}`; };

  it("is read as that amount and no cents, in the ways invoices write it", () => {
    expect(total("Totaal € 1.000,-")).toBe("1000.00 EUR");
    expect(total("Gesamtbetrag 250,-- EUR")).toBe("250.00 EUR");
    expect(total("Total CHF 1'000.-")).toBe("1000.00 CHF");
    expect(total("Totaal te betalen: EUR 12.500,—")).toBe("12500.00 EUR");
    expect(amountsIn(doc("Totaal € 1.000,-")).has("1000.00")).toBe(true);
  });

  it("is no credit: a dash for the cents is not a minus after the amount; a real minus after two decimals still is", () => {
    expect(totalIsNegative(doc("Totaal € 1.000,-"))).toBe(false);
    expect(totalIsNegative(doc("Total due EUR 1,000.00-"))).toBe(true);
    expect(totalIsNegative(doc("Totaal € -1.000,-"))).toBe(true);
  });

  it("a model's reading of it passes the code check, and one cent more does not", () => {
    const text = doc("Totaal € 1.000,-");
    const own = parseApFallback(text);
    expect(readingCheck({ ...own }, text)).toBeNull();
    expect(readingCheck({ ...own, total: "1000.01" }, text)).toMatch(/total/);
  });

  it("an amount with no cents written at all is still not guessed: 1.000 may be a thousand or one", () => {
    expect(total("Gesamtbetrag 1.000 EUR")).toBe(" ");
    expect(total("Total due: EUR 1000")).toBe(" ");
  });
});
