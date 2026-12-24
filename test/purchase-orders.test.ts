// P13-011: three-way match. A company records its purchase orders and what arrived against them (the goods receipt);
// an invoice that names an open order of the same supplier is checked against what was RECEIVED, not only ordered:
// more than that is held for a person (codeRequires: amount_not_expected), nothing received yet holds the whole
// invoice. An order is named only as a whole word of the invoice, and only another supplier's order never matches.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { pdfOf } from "./fakes/pdf.js";
import { codeRequires, codeFindings } from "../src/ap/checkerCore.js";
import { invoiceCase } from "../src/ap/checks.js";
import { addPurchaseOrder, closePurchaseOrder, linkInvoiceToOrder, orderExpected, PoRefused, recordReceipt } from "../src/ap/purchaseOrders.js";
import { LICENCE_FEE_EUR_CENTS, LICENSOR_NAME } from "../src/config/policy.js";
import { fromCents } from "../src/lib/money.js";
import { parseApFallback } from "../src/ap/reading.js";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { EN } from "./fakes/apInvoices.js";

const now = new Date("2026-12-11T10:00:00Z");
const ctx = { docSha: "x", now };
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const BERGTEX = "Bergtex Textil GmbH";
const BERGTEX_IBAN = "DE89370400440532013000";
/** Bergtex on file, so the only thing that can hold its invoice is the order. */
const onFile = (db: DB) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')")
  .run(BERGTEX, BERGTEX_IBAN.slice(-4), ibanSha(BERGTEX_IBAN));
const withPo = (po: string) => EN.replace("INVOICE BTX-2026-21", `INVOICE BTX-2026-21\nYour order: ${po}`);

describe("purchase orders and goods receipts (P13-011)", () => {
  it("records an order and its receipts; refuses a duplicate, an unknown order, more than ordered, and no money", () => {
    const db = openDb(":memory:");
    addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00", by: "cfo" }, now);
    expect(() => addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "10.00", by: "cfo" }, now)).toThrow(PoRefused);
    for (const bad of [{ po_no: "x", amount: "1.00" }, { po_no: "PO-1", amount: "0.00" }, { po_no: "PO-1", amount: "-5.00" }, { po_no: "PO-1", amount: "1e3" }]) {
      expect(() => addPurchaseOrder(db, { vendor: BERGTEX, currency: "EUR", by: "cfo", ...bad }, now), JSON.stringify(bad)).toThrow(PoRefused);
    }
    recordReceipt(db, { po_no: "PO-4471", amount: "1000.00", by: "warehouse" }, now);
    expect(() => recordReceipt(db, { po_no: "PO-4471", amount: "900.00", by: "warehouse" }, now)).toThrow(/more than was ordered/);
    expect(() => recordReceipt(db, { po_no: "PO-9999", amount: "1.00", by: "warehouse" }, now)).toThrow(/no open purchase order/);
    expect(db.prepare("SELECT event FROM audit_log WHERE event LIKE 'po.%' ORDER BY seq").all()).toEqual([{ event: "po.added" }, { event: "po.received" }]);
  });

  it("an invoice naming the order is held to what was received: all, part, or nothing yet", () => {
    const db = openDb(":memory:");
    onFile(db);
    addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00", by: "cfo" }, now);
    const text = withPo("PO-4471");
    expect(orderExpected(db, BERGTEX, text, "EUR")).toEqual({ source: "purchase_order", currency: "EUR", amount: "0.00", reference: "PO-4471, nothing received yet" });
    const c0 = invoiceCase(db, parseApFallback(text), text, ctx);
    expect(codeRequires(c0, codeFindings(c0))).toMatchObject({ action: "hold", by: "amount_not_expected" });
    recordReceipt(db, { po_no: "PO-4471", amount: "1000.00", by: "warehouse" }, now);
    expect(orderExpected(db, BERGTEX, text)).toMatchObject({ amount: "1000.00", reference: "PO-4471, EUR 1000.00 of EUR 1850.00 received" });
    recordReceipt(db, { po_no: "PO-4471", amount: "850.00", by: "warehouse" }, now);
    expect(orderExpected(db, BERGTEX, text)).toMatchObject({ amount: "1850.00", reference: "PO-4471, received in full" });
    const c = invoiceCase(db, parseApFallback(text), text, ctx);
    expect(c.expected).toMatchObject({ source: "purchase_order", amount: "1850.00" });
    expect(codeRequires(c, codeFindings(c)).by).not.toBe("amount_not_expected");
  });

  it("matches only a whole word of the same supplier's open order; naming none or two of them expects nothing", () => {
    const db = openDb(":memory:");
    addPurchaseOrder(db, { po_no: "PO-12", vendor: BERGTEX, currency: "EUR", amount: "100.00", by: "cfo" }, now);
    addPurchaseOrder(db, { po_no: "PO-77", vendor: "Zeeland Weefsels B.V.", currency: "EUR", amount: "100.00", by: "cfo" }, now);
    const none = { source: "purchase_order", currency: "EUR", amount: "0.00", reference: "none of the supplier's open orders (PO-12) is named" };
    // A longer word, a word that only contains it, or another supplier's order: not a match, and not a way out.
    expect(orderExpected(db, BERGTEX, withPo("PO-123"), "EUR")).toEqual(none);
    expect(orderExpected(db, BERGTEX, withPo("XPO-12"), "EUR")).toEqual(none);
    expect(orderExpected(db, BERGTEX, withPo("PO-77"), "EUR")).toEqual(none);
    expect(orderExpected(db, BERGTEX, EN, "EUR")).toEqual(none);
    expect(orderExpected(db, BERGTEX, withPo("po-12."), "EUR")).toMatchObject({ reference: "PO-12, nothing received yet" });
    addPurchaseOrder(db, { po_no: "PO-13", vendor: BERGTEX, currency: "EUR", amount: "100.00", by: "cfo" }, now);
    expect(orderExpected(db, BERGTEX, withPo("PO-12 and PO-13"), "EUR")).toMatchObject({ amount: "0.00", reference: "it names 2 open orders (PO-12, PO-13)" });
    closePurchaseOrder(db, { po_no: "PO-12", by: "cfo" }, now);
    closePurchaseOrder(db, { po_no: "PO-13", by: "cfo" }, now);
    // A supplier with no open order: no expectation from orders (a contract, or nothing, as before).
    expect(orderExpected(db, BERGTEX, withPo("PO-12"), "EUR")).toBeNull();
    expect(invoiceCase(db, parseApFallback(EN), EN, ctx).expected).toBeNull();
    // An order number that could never be read as a whole word is refused when it is added.
    expect(() => addPurchaseOrder(db, { po_no: "PO-14-", vendor: BERGTEX, currency: "EUR", amount: "1.00", by: "cfo" }, now)).toThrow(PoRefused);
  });

  describe("a supplier whose name is written without its legal form, or with another (outside reading of 24 Dec 2026)", () => {
    const file = (db: DB, id: string, name: string) => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, '0000', ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(id, name, ibanSha(id));
    const order = (db: DB, po_no: string, vendor: string, received?: string) => {
      addPurchaseOrder(db, { po_no, vendor, currency: "EUR", amount: "1850.00", by: "cfo" }, now);
      if (received) recordReceipt(db, { po_no, amount: received, by: "warehouse" }, now);
    };

    it("leaving the legal form out does not turn the match off, whichever side leaves it out", () => {
      const db = openDb(":memory:");
      order(db, "PO-4471", BERGTEX);
      for (const name of ["Bergtex Textil", "BERGTEX TEXTIL", "Bergtex Textil G.m.b.H."]) {
        expect(orderExpected(db, name, withPo("PO-4471"), "EUR"), name).toMatchObject({ amount: "0.00", reference: "PO-4471, nothing received yet" });
        expect(orderExpected(db, name, EN, "EUR"), name).toMatchObject({ amount: "0.00", reference: "none of the supplier's open orders (PO-4471) is named" });
      }
      const short = openDb(":memory:");
      order(short, "PO-4471", "Bergtex Textil");
      expect(orderExpected(short, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "0.00", reference: "PO-4471, nothing received yet" });
      // And it draws on the receipt as the full name does, so the next invoice does not count it again.
      recordReceipt(db, { po_no: "PO-4471", amount: "1850.00", by: "warehouse" }, now);
      linkInvoiceToOrder(db, "AP-0001", "Bergtex Textil", withPo("PO-4471"), "1850.00", "EUR", now);
      expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "0.00" });
    });

    it("the whole check: an invoice in the short name, over what was received, is held", () => {
      const db = openDb(":memory:");
      onFile(db);
      order(db, "PO-4471", BERGTEX, "1000.00");
      const text = withPo("PO-4471");
      const c = invoiceCase(db, { ...parseApFallback(text), vendor: "Bergtex Textil" }, text, ctx);
      expect(codeRequires(c, codeFindings(c))).toMatchObject({ action: "hold", by: "amount_not_expected" });
    });

    it("never matches another supplier: two on file that differ in the legal form only keep their own orders", () => {
      const db = openDb(":memory:");
      file(db, "ben_bv", "Bergtex Textil B.V.");
      file(db, "ben_gmbh", BERGTEX);
      order(db, "PO-4471", BERGTEX, "1850.00");
      expect(orderExpected(db, "Bergtex Textil B.V.", withPo("PO-4471"), "EUR")).toBeNull();
      linkInvoiceToOrder(db, "AP-0001", "Bergtex Textil B.V.", withPo("PO-4471"), "1850.00", "EUR", now);
      expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "1850.00", reference: "PO-4471, received in full" });
      // Another word is another supplier, form or no form.
      expect(orderExpected(db, "Bergtex", withPo("PO-4471"), "EUR")).toBeNull();
      expect(orderExpected(db, "Bergtex Textiles GmbH", withPo("PO-4471"), "EUR")).toBeNull();
    });

    it("when the name could be either of two suppliers, or carries another legal form, nobody guesses: held, and no receipt is drawn", () => {
      const either = openDb(":memory:");
      file(either, "ben_bv", "Bergtex Textil B.V.");
      order(either, "PO-4471", BERGTEX, "1850.00");
      const form = openDb(":memory:");
      order(form, "PO-4471", BERGTEX, "1850.00");
      for (const [db, name] of [[either, "Bergtex Textil"], [form, "Bergtex Textil Limited"]] as const) {
        expect(orderExpected(db, name, withPo("PO-4471"), "EUR"), name).toMatchObject({ source: "purchase_order", currency: "EUR", amount: "0.00", reference: expect.stringContaining("may be another supplier") as unknown as string });
        linkInvoiceToOrder(db, "AP-0001", name, withPo("PO-4471"), "1850.00", "EUR", now);
        expect(db.prepare("SELECT COUNT(*) AS n FROM purchase_order_invoices").get()).toEqual({ n: 0 });
        expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "1850.00" });
      }
    });
  });

  it("refusals: a partial receipt with a larger ask holds, and an open order the invoice does not name holds it", () => {
    const db = openDb(":memory:");
    onFile(db);
    addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "2000.00", by: "cfo" }, now);
    recordReceipt(db, { po_no: "PO-4471", amount: "1000.00", by: "warehouse" }, now);
    for (const text of [withPo("PO-4471"), EN]) {
      const c = invoiceCase(db, parseApFallback(text), text, ctx);
      expect(codeRequires(c, codeFindings(c)), text.slice(0, 40)).toMatchObject({ action: "hold", by: "amount_not_expected" });
    }
  });

  it("a receipt is drawn down once: a second invoice on the same order expects only what is left", () => {
    const db = openDb(":memory:");
    addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "2000.00", by: "cfo" }, now);
    recordReceipt(db, { po_no: "PO-4471", amount: "1850.00", by: "warehouse" }, now);
    linkInvoiceToOrder(db, "AP-0001", BERGTEX, withPo("PO-4471"), "1850.00", "EUR", now);
    expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR")).toEqual({ source: "purchase_order", currency: "EUR", amount: "0.00", reference: "PO-4471, EUR 1850.00 of EUR 2000.00 received, EUR 1850.00 already invoiced" });
    // The invoice itself, checked again, does not count its own draw.
    expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR", "AP-0001")).toMatchObject({ amount: "1850.00" });
  });

  it("an invoice in another currency, or with a total that cannot be read, draws everything the order has left", () => {
    const db = openDb(":memory:");
    addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "2000.00", by: "cfo" }, now);
    recordReceipt(db, { po_no: "PO-4471", amount: "1850.00", by: "warehouse" }, now);
    linkInvoiceToOrder(db, "AP-0001", BERGTEX, withPo("PO-4471"), "1999.00", "USD", now);
    expect(orderExpected(db, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "0.00" });
    const db2 = openDb(":memory:");
    addPurchaseOrder(db2, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "2000.00", by: "cfo" }, now);
    recordReceipt(db2, { po_no: "PO-4471", amount: "1850.00", by: "warehouse" }, now);
    linkInvoiceToOrder(db2, "AP-0001", BERGTEX, withPo("PO-4471"), "", "EUR", now);
    expect(orderExpected(db2, BERGTEX, withPo("PO-4471"), "EUR")).toMatchObject({ amount: "0.00" });
  });

  it("two invoices on one order arriving together: the second is checked after the first drew on the receipt", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "po-race-"));
    try {
      const db = openDb(":memory:");
      onFile(db);
      addPurchaseOrder(db, { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00", by: "cfo" }, now);
      recordReceipt(db, { po_no: "PO-4471", amount: "1850.00", by: "warehouse" }, now);
      const deps: InboxDeps = { dir, reader: parserOnly, now: () => now };
      const a = withPo("PO-4471");
      const b = a.replace("INVOICE BTX-2026-21", "INVOICE BTX-2026-22");
      const [x, y] = await Promise.all([a, b].map(async (t, i) => ingestDocument(db, deps, { bytes: await pdfOf(t), filename: `i${i}.pdf`, source: "upload" })));
      const rows = [x, y].map((o) => (o!.kind === "invoice" ? o!.invoice : null)!);
      const held = rows.filter((r) => r.findings.some((f) => f.detail.includes("PO-4471") && f.detail.includes("already invoiced")) || r.status !== "ready");
      // Whatever else is said of them, they are never both checked against the same EUR 1850.00 received.
      expect(db.prepare("SELECT COUNT(*) AS n FROM purchase_order_invoices WHERE po_no = 'PO-4471'").get()).toEqual({ n: 2 });
      expect(held.length).toBeGreaterThanOrEqual(1);
      const second = rows.find((r) => invoiceCase(db, r.reading, r.reading.invoice_no === "BTX-2026-21" ? a : b, { ...ctx, selfId: r.id }).expected?.amount === "0.00");
      expect(second).toBeDefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("naming an order never loosens a contract: the stricter amount counts", () => {
    const db = openDb(":memory:");
    const fee = fromCents(LICENCE_FEE_EUR_CENTS);
    addPurchaseOrder(db, { po_no: "PO-900", vendor: LICENSOR_NAME, currency: "EUR", amount: fromCents(LICENCE_FEE_EUR_CENTS * 3), by: "cfo" }, now);
    recordReceipt(db, { po_no: "PO-900", amount: fromCents(LICENCE_FEE_EUR_CENTS * 3), by: "warehouse" }, now);
    const text = `${LICENSOR_NAME}\nINVOICE LIC-1\nOrder PO-900\nTotal due EUR ${fromCents(LICENCE_FEE_EUR_CENTS * 2)}`;
    expect(invoiceCase(db, parseApFallback(text), text, ctx).expected).toEqual({ source: "contract", currency: "EUR", amount: fee });
  });
});
