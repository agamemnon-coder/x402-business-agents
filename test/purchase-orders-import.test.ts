// Purchase orders from an ERP's CSV export (P13-011, src/ap/purchaseOrders.ts importPurchaseOrdersCsv): the file is
// data from outside, checked row by row with the rules an order typed by hand meets, and taken whole or not at all.
// Breaks if one bad row, a repeated order or one already recorded lets the others in, if an amount with a thousands
// separator is guessed at, if more received than ordered is taken, or if the audit log does not name the import.
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { addPurchaseOrder, importPurchaseOrdersCsv, parseCsv, PoRefused } from "../src/ap/purchaseOrders.js";

const now = new Date("2026-12-12T10:00:00Z");
const rows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT po_no, vendor, currency, ordered_cents, received_cents FROM purchase_orders ORDER BY po_no").all();

describe("importing purchase orders from a CSV export", () => {
  it("takes every order and its receipt, in the export's own words (Exact's Dutch headers, semicolons, quoted names)", () => {
    const db = openDb(":memory:");
    const csv = '\uFEFFOrdernummer;Leverancier;Valuta;Bedrag;Ontvangen\r\nPO-1001;"Bergtex Textil GmbH";EUR;1850,00;1850,00\r\nPO-1002;"Acme; Holz ""AG""";EUR;99.5;\r\n';
    expect(importPurchaseOrdersCsv(db, csv, { by: "anna", source: "Exact Online" }, now)).toEqual({ added: 2, received: 1 });
    expect(rows(db)).toEqual([
      { po_no: "PO-1001", vendor: "Bergtex Textil GmbH", currency: "EUR", ordered_cents: 185000, received_cents: 185000 },
      { po_no: "PO-1002", vendor: 'Acme; Holz "AG"', currency: "EUR", ordered_cents: 9950, received_cents: 0 },
    ]);
    const by = (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'po.added' ORDER BY seq LIMIT 1").get() as { payload_json: string }).payload_json;
    expect(JSON.parse(by).by).toBe("anna (import: Exact Online)");
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'po.received'").get()).toEqual({ n: 1 });
  });

  it("refuses the whole file for one bad row, a repeat, an order already recorded, a guessed amount or more received than ordered", () => {
    const db = openDb(":memory:");
    addPurchaseOrder(db, { po_no: "PO-9", vendor: "Old Supplier", currency: "EUR", amount: "10.00", by: "anna" }, now);
    const head = "po_no,vendor,currency,amount,received\n";
    for (const [body, why] of [
      ["PO-1,A Supplier,EUR,10.00,\nPO-2,B Supplier,EUR,1.850,00,\n", /row 3/],
      ["PO-1,A Supplier,EUR,10.00,\nPO-2,B Supplier,EUR,\"1,850.00\",\n", /row 3: amount/],
      ["PO-1,A Supplier,EUR,10.00,\npo-1,A Supplier,EUR,10.00,\n", /in the file twice/],
      ["PO-1,A Supplier,EUR,10.00,\nPO-9,Old Supplier,EUR,10.00,\n", /PO-9 is already recorded/],
      ["PO-1,A Supplier,EUR,10.00,11.00\n", /more received than ordered/],
      ["PO-1,A Supplier,euro,10.00,\n", /currency/],
      ["PO-1,A Supplier,EUR,0.00,\n", /more than nothing/],
      ["P,A Supplier,EUR,10.00,\n", /po_no/],
    ] as const) {
      expect(() => importPurchaseOrdersCsv(db, head + body, { by: "anna", source: "csv" }, now), body).toThrow(why);
      expect(rows(db)).toHaveLength(1);
    }
    expect(() => importPurchaseOrdersCsv(db, "order,supplier\nPO-1,A\n", { by: "anna", source: "csv" }, now)).toThrow(/no column for currency, amount/);
    expect(() => importPurchaseOrdersCsv(db, head, { by: "anna", source: "csv" }, now)).toThrow(PoRefused);
    expect(() => importPurchaseOrdersCsv(db, `${head}PO-1,"A Supplier,EUR,10.00,\n`, { by: "anna", source: "csv" }, now)).toThrow(/inside a quoted field/);
  });

  it("parses RFC 4180 CSV: quotes, doubled quotes, line breaks in a field, blank lines", () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n\n"two\nlines",z')).toEqual([["a", "b"], ["x, y", 'he said "hi"'], ["two\nlines", "z"]]);
  });
});
