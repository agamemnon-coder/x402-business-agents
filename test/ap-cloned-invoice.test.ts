// The same invoice under another supplier (round 7, docs/security/fraud-defense.md "6. The same invoice under another
// supplier"; src/ap/checkerCore.ts codeFindings). A fraudster copies a real supplier's invoice and sends it again under
// another company's name and account: the number and the total stay. Refusals first: with another supplier's invoice
// of the same number and total, received before it and dated within the twin window, the invoice waits for a person,
// citing the other, as a number match that cannot be cleared as a twin; in a ledger that keeps only hashes too. Then
// what stays as before: another supplier's same number with another total (two suppliers' own numbering), another
// number with the same total, one dated outside the window, one a person rejected, one received after it, and the
// supplier's own copy (still the existing duplicate block). It only ever holds; no finding here lets anything through.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { codeFindings, statusOf, type HistoryInvoice, type InvoiceCase, type SupplierOnFile } from "../src/ap/checkerCore.js";
import { parseApFallback } from "../src/ap/reading.js";
import { EN } from "./fakes/apInvoices.js";

const BERGTEX_IBAN = "DE89370400440532013000";
const BERGTEX: SupplierOnFile = {
  id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR",
  bank: { country: "DE", currency: "EUR", accountName: "Bergtex Textil GmbH", iban: BERGTEX_IBAN, swiftCode: "COBADEFFXXX" },
};
const CLONE_IBAN = "DE02120300000000202051";

function caseOf(history: HistoryInvoice[], over: Partial<InvoiceCase> = {}, invoice: Partial<InvoiceCase["invoice"]> = {}): InvoiceCase {
  return {
    invoice: { id: "AP-0002", reading: parseApFallback(EN), text: EN, receivedAt: "2026-11-04T09:00:00.000Z", accountSha256: null, ...invoice },
    company: { name: "Northwind Outdoor (test)" },
    policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: ["Bergtex Textil GmbH"], blocked: [] }, currencies: ["EUR"] },
    suppliers: [BERGTEX],
    history,
    alreadyInLedger: null,
    supplierRequest: null,
    clearedTwins: [],
    expected: null,
    today: "2026-11-08",
    ...over,
  };
}

/** Another company's invoice with Bergtex's number and total, to another account: the clone (or the original). */
const other = (over: Partial<HistoryInvoice> = {}): HistoryInvoice => ({
  id: "AP-0001", vendor: "Stockline Data GmbH", invoiceNo: "BTX-2026-21", total: "1850.00", currency: "EUR", issueDate: "2026-11-02", receivedAt: "2026-11-03T09:00:00.000Z",
  state: "ready", accountKey: CLONE_IBAN, blockedAsDuplicate: false, rejectedWhy: null, ...over,
});
const held = (c: InvoiceCase) => codeFindings(c).filter((f) => f.code === "possible_duplicate");

describe("an invoice another supplier sent with the same number and total", () => {
  it("waits for a person, citing the other invoice, as a number match no one clears as a twin", () => {
    const c = caseOf([other()]);
    expect(held(c)).toEqual([{
      code: "possible_duplicate", level: "review", of: "AP-0001",
      detail: "AP-0001 from another supplier, Stockline Data GmbH, carries the same invoice number BTX-2026-21 and the same total EUR 1850.00: one may be a copy of the other's invoice under another name and account; a person checks with both suppliers on contacts already on file before this one is paid",
    }]);
    // No twin_of: clearPossibleDuplicate (src/ap/inbox.ts) refuses a number match; a person rejects it or pays it by hand.
    expect(held(c)[0]!.twin_of).toBeUndefined();
    expect(statusOf(codeFindings(c))).toBe("needs_review");
  });

  it("is held the same way in a ledger that keeps only the hash of the supplier's account, and with the number written in another case", () => {
    const hashed: SupplierOnFile = { id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR", accountSha256: ibanSha(BERGTEX_IBAN) };
    expect(held(caseOf([other({ invoiceNo: "btx-2026-21" })], { suppliers: [hashed] }, { accountSha256: ibanSha(BERGTEX_IBAN) }))).toHaveLength(1);
  });

  it("is held whatever state the other one is in, paid included, unless a person rejected it", () => {
    for (const state of ["paid", "waiting_cfo", "needs_review", "blocked"] as const) expect(held(caseOf([other({ state })]))).toHaveLength(1);
    expect(held(caseOf([other({ state: "rejected" })]))).toEqual([]);
  });
});

describe("what stays as it was", () => {
  it("another supplier's same number with another total is two suppliers' own numbering: nothing", () => {
    expect(held(caseOf([other({ total: "240.00" })]))).toEqual([]);
    expect(statusOf(codeFindings(caseOf([other({ total: "240.00" })])))).toBe("ready");
  });

  it("another number with the same total, another currency, or dated outside the twin window: nothing", () => {
    expect(held(caseOf([other({ invoiceNo: "SDG-7781" })]))).toEqual([]);
    expect(held(caseOf([other({ currency: "USD" })]))).toEqual([]);
    expect(held(caseOf([other({ issueDate: "2026-06-01", receivedAt: "2026-06-02T09:00:00.000Z" })]))).toEqual([]);
  });

  it("one received after this invoice, or itself refused as a copy, is not what this one is compared with", () => {
    expect(held(caseOf([other({ receivedAt: "2026-11-05T09:00:00.000Z" })]))).toEqual([]);
    expect(held(caseOf([other({ blockedAsDuplicate: true })]))).toEqual([]);
  });

  it("the supplier's own earlier copy is still the existing duplicate block, not this hold", () => {
    const own = other({ vendor: "Bergtex Textil GmbH", accountKey: BERGTEX_IBAN });
    const f = codeFindings(caseOf([own]));
    expect(f.find((x) => x.code === "duplicate")).toMatchObject({ level: "block", of: "AP-0001" });
    expect(held(caseOf([own]))).toEqual([]);
  });
});
