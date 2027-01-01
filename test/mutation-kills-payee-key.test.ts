// Tests written from the mutation run (docs/evidence/mutation-testing.md, `npm run mutation`), group "payee": the
// duplicate-invoice key (src/lib/invoiceKey.ts). Each fails on a mutant that survived the existing tests and passes on
// the code as it is. Breaks if a payment reference's words keep empty words, other dashes or the dashes and slashes at
// their ends, if a word's "/"-parts lose a word or gain an empty one; if a number that is only a part of a longer one
// named is kept, or one named by a word of its own is dropped; if an unknown invoice word is reported for a known number,
// a number without a digit or a prefix that is not its letters and first "-"; if leading zeros stay in the loose key; if
// a negotiation's agreed invoice no longer leads to its original; or if sameBill stops matching an agreed invoice to the
// bill as issued. Offline but for an in-memory database.
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { invoiceKeyLoose, namedInvoiceNos, negotiatedOriginal, referenceTokens, sameBill, sameInvoiceNo, unknownInvoiceWord, type LedgerBill } from "../src/lib/invoiceKey.js";

describe("a payment reference's words (referenceTokens)", () => {
  it("drops the empty words around spaces and invisible characters, and reads any dash as '-'", () => {
    expect(referenceTokens(" NW-10 ")).toEqual(["NW-10"]);
    expect(referenceTokens("NW\u200B-10")).toEqual(["NW-10"]);
    expect(referenceTokens("NW–10")).toEqual(["NW-10"]);
  });

  it("drops every dash and slash at a word's ends, not only one", () => {
    expect(referenceTokens("//INV/NW-R-101")).toEqual(["INV/NW-R-101", "INV", "NW-R-101"]);
    expect(referenceTokens("NW-10--")).toEqual(["NW-10"]);
  });

  it("names the word itself first, then each run of its '/'-parts, with no empty part", () => {
    expect(referenceTokens("NW/7/2")).toEqual(["NW/7/2", "NW", "NW/7", "7", "7/2", "2"]);
    expect(referenceTokens("A//B")).toEqual(["A//B", "A", "A/B", "B"]);
  });

  it("drops every dash at a '/'-part's ends", () => {
    expect(referenceTokens("NW/--7")).toEqual(["NW/--7", "NW", "NW/7", "7"]);
    expect(referenceTokens("NW--/7")).toEqual(["NW--/7", "NW", "NW/7", "7"]);
  });
});

describe("the invoices a reference names (namedInvoiceNos)", () => {
  it("keeps a number named by a word of its own beside a longer one", () => {
    expect(namedInvoiceNos("NW/7, NW/7/2", ["NW/7", "NW/7/2"])).toEqual(["NW/7", "NW/7/2"]);
  });

  it("drops a number that is only a part of the longer one named, whatever other words the reference has", () => {
    expect(namedInvoiceNos("NW/7/2 thanks", ["NW/7", "NW/7/2"])).toEqual(["NW/7/2"]);
  });
});

describe("an unknown invoice word (unknownInvoiceWord)", () => {
  it("is not a number on file", () => {
    expect(unknownInvoiceWord("NW-10", ["NW-10"])).toBeNull();
    expect(unknownInvoiceWord("NW-1077", ["NW-10"])).toBe("NW-1077");
  });

  it("has a digit", () => {
    expect(unknownInvoiceWord("NW-ABC", ["NW-10"])).toBeNull();
  });

  it("starts with a number's letters and its first '-' or '/', from the number's start", () => {
    expect(unknownInvoiceWord("NWX5", ["NW-10"])).toBeNull();
    expect(unknownInvoiceWord("NW-99", ["2026-NW-10"])).toBeNull();
  });

  it("is none for numbers on file without a letter prefix", () => {
    expect(unknownInvoiceWord("ref 12", ["12345"])).toBeNull();
  });
});

describe("the loose key (invoiceKeyLoose)", () => {
  it("drops the leading zeros of a group of digits", () => {
    expect(invoiceKeyLoose("BTX-2026-021")).toBe("btx202621");
    expect(sameInvoiceNo("BTX-2026-021", "BTX/2026/21")).toBe(true);
  });
});

describe("a negotiation's agreed invoice (negotiatedOriginal, sameBill)", () => {
  const insert = (db: ReturnType<typeof openDb>, id: string, kind: string, terms: object) =>
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'treasury', 'EXECUTED', '2026-11-30T00:00:00Z', '2026-11-29T00:00:00Z')")
      .run(id, kind, JSON.stringify(terms), `sha-${id}`);

  it("reads the original number the agreed invoice's terms name, and null when there is none", () => {
    const db = openDb(":memory:");
    insert(db, "P-0001", "invoice_payment", { invoice_no: "NW-10-abcd1234", negotiation: { original_invoice_no: "NW-10" } });
    insert(db, "P-0002", "invoice_payment", { invoice_no: "NW-11" });
    expect(negotiatedOriginal(db, "NW-10-abcd1234")).toBe("NW-10");
    expect(negotiatedOriginal(db, "NW-11")).toBeNull();
    expect(negotiatedOriginal(db, "NW-12")).toBeNull();
  });

  const party = { vendor: "Bergtex Textil GmbH" };
  const agreed: LedgerBill = { no: "NW-10-abcd1234", party, original: "NW-10" };
  const issued: LedgerBill = { no: "NW-10", party, original: null };

  it("matches the agreed invoice to the bill as issued, either way round", () => {
    expect(sameBill(agreed, issued)).toBe(true);
    expect(sameBill(issued, agreed)).toBe(true);
  });

  it("still matches an agreed invoice by its own number", () => {
    expect(sameBill(agreed, { no: "NW-10-abcd1234", party, original: null })).toBe(true);
    expect(sameBill({ no: "NW-10-abcd1234", party, original: null }, agreed)).toBe(true);
    expect(sameBill(agreed, { no: "NW-11", party, original: null })).toBe(false);
  });
});
