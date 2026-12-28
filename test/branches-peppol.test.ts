// A Peppol invoice that leaves something out or carries something odd (src/ap/peppol.ts): each missing field, amount in
// another currency, wrong sum and wrong line is named as a broken rule and holds the invoice for a person; an account
// that is no IBAN is never read as one; and what is not a UBL invoice or credit note is refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { looksLikeXml, PeppolRefused, receivePeppol } from "../src/ap/peppol.js";

const fx = (name: string) => readFileSync(new URL(`../fixtures/peppol/${name}`, import.meta.url), "utf8");
const INVOICE = fx("handcrafted-bergtex-invoice.xml");
const CREDIT = fx("handcrafted-bergtex-credit-note.xml");

/** The document with one exact change (the change must apply). */
const change = (from: string | RegExp, to: string, xml = INVOICE): string => {
  const out = xml.replace(from, to);
  expect(out, `nothing to change: ${String(from)}`).not.toBe(xml);
  return out;
};
const read = (xml: string) => {
  const r = receivePeppol(xml);
  // Whatever rule is broken, a person is asked: one review finding for each.
  const held = r.findings.filter((f) => f.code === "peppol_rule");
  expect(held).toHaveLength(r.violations.length);
  expect(held.every((f) => f.level === "review")).toBe(true);
  return { ...r, rules: r.violations.map((v) => v.rule) };
};
const refusal = (xml: string): PeppolRefused => {
  try { receivePeppol(xml); } catch (e) { if (e instanceof PeppolRefused) return e; throw e; }
  throw new Error("read, not refused");
};
const element = (name: string) => new RegExp(`\\s*<${name}[ >][\\s\\S]*?</${name}>`);

describe("a field a Peppol invoice must have", () => {
  it.each([
    ["the business process", element("cbc:ProfileID"), "PEPPOL-EN16931-R001"],
    ["the type code", element("cbc:InvoiceTypeCode"), "BR-04"],
    ["the currency", element("cbc:DocumentCurrencyCode"), "BR-05"],
    ["the sum of the lines", /\s*<cbc:LineExtensionAmount currencyID="EUR">650\.00<\/cbc:LineExtensionAmount>/, "BR-12"],
    ["the total without VAT", element("cbc:TaxExclusiveAmount"), "BR-13"],
    ["the total with VAT", element("cbc:TaxInclusiveAmount"), "BR-14"],
  ] as const)("without %s, the rule is named and a person is asked", (_what, gone, rule) => {
    expect(read(change(gone, "")).rules).toContain(rule);
  });

  it("without the seller's or the buyer's legal name; the seller's trading name is then what is read", () => {
    const r = read(change(/<cac:PartyLegalEntity>\s*<cbc:RegistrationName>Bergtex Textil GmbH<\/cbc:RegistrationName>\s*<\/cac:PartyLegalEntity>/, ""));
    expect(r.rules).toEqual(["BR-06"]);
    expect(r.reading.vendor).toBe("Bergtex");
    expect(r.text.split("\n")[0]).toBe("Bergtex");
    expect(read(change(/<cac:PartyLegalEntity>\s*<cbc:RegistrationName>Northwind[^<]*<\/cbc:RegistrationName>\s*<\/cac:PartyLegalEntity>/, "")).rules).toEqual(["BR-07"]);
  });

  it("an empty invoice number is a missing one, and another specification than BIS 3.0 is said", () => {
    expect(read(change("<cbc:ID>BTX-2026-PE-001</cbc:ID>", "<cbc:ID> </cbc:ID>")).rules).toContain("BR-02");
    const other = read(change(/<cbc:CustomizationID>[^<]*</, "<cbc:CustomizationID>urn:cen.eu:en16931:2017<"));
    expect(other.rules).toEqual(["PEPPOL-EN16931-R004"]);
    expect(other.violations[0]!.message).toContain('"urn:cen.eu:en16931:2017"');
  });

  it("a date with a time zone is no plain day: held, and never handed on as a date", () => {
    const issue = read(change("<cbc:IssueDate>2026-11-13<", "<cbc:IssueDate>2026-11-13Z<"));
    expect(issue.rules).toEqual(["BR-03"]);
    expect(issue.reading.issue_date).toBe("");
    const due = read(change("<cbc:DueDate>2026-12-13<", "<cbc:DueDate>2026-12-13+01:00<"));
    expect(due.rules).toEqual(["BR-03"]);
    expect(due.reading.due_date).toBe("");
  });

  it("takes the due date of the payment means when the invoice has none of its own", () => {
    const none = change(element("cbc:DueDate"), "");
    const r = read(change("</cbc:PaymentMeansCode>", "</cbc:PaymentMeansCode><cbc:PaymentDueDate>2026-12-20</cbc:PaymentDueDate>", none));
    expect(r.rules).toEqual([]);
    expect(r.reading.due_date).toBe("2026-12-20");
  });
});

describe("amounts", () => {
  it("an amount that is no plain decimal is never paid as another one: held, its total left empty", () => {
    const r = read(change(/(<cbc:PayableAmount currencyID="EUR">)797\.30/, "$1797.3000001"));
    expect(r.rules).toContain("BR-DEC");
    expect(r.reading.total).toBe("");
    expect(r.text).toContain("Total due EUR 797.3000001");
  });

  it("a VAT currency of its own needs its total VAT; given, only that amount may be in the other currency", () => {
    const sek = change("</cbc:DocumentCurrencyCode>", "</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>SEK</cbc:TaxCurrencyCode>");
    expect(read(sek).rules).toEqual(["BR-53"]);
    const both = change("<cac:LegalMonetaryTotal>", '<cac:TaxTotal><cbc:TaxAmount currencyID="SEK">1400.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal>', sek);
    const r = read(both);
    expect(r.rules).toEqual([]);
    expect(r.reading.tax).toBe("127.30");
    expect(read(change('<cbc:ChargeTotalAmount currencyID="EUR">', '<cbc:ChargeTotalAmount currencyID="SEK">', both)).rules).toEqual(["PEPPOL-EN16931-R051"]);
  });

  it("the VAT total in the invoice's currency is the one read, whichever comes first", () => {
    const first = change("<cac:TaxTotal>", '<cac:TaxTotal><cbc:TaxAmount currencyID="SEK">1400.00</cbc:TaxAmount></cac:TaxTotal><cac:TaxTotal>',
      change("</cbc:DocumentCurrencyCode>", "</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>SEK</cbc:TaxCurrencyCode>"));
    expect(read(first)).toMatchObject({ rules: [], reading: { tax: "127.30", total: "797.30" } });
  });

  it("without any VAT breakdown it is held, and the total with VAT no longer adds up", () => {
    const r = read(change(element("cac:TaxTotal"), ""));
    expect(r.rules).toContain("BR-CO-18");
    expect(r.rules).toContain("BR-CO-15");
    expect(r.reading.tax).toBe("");
  });

  it("document allowances and charges must equal their printed sums, also when no sum is printed", () => {
    expect(read(change(element("cbc:ChargeTotalAmount"), "")).rules).toEqual(expect.arrayContaining(["BR-CO-12", "BR-CO-13"]));
    // The freight as an allowance: taken off, not added.
    const r = read(change("<cbc:ChargeIndicator>true<", "<cbc:ChargeIndicator>false<"));
    expect(r.rules).toEqual(expect.arrayContaining(["BR-CO-11", "BR-CO-12", "BR-S-08"]));
  });

  it("a deposit already paid and a rounding are taken into the amount due", () => {
    const paid = change('<cbc:PayableAmount currencyID="EUR">797.30<', '<cbc:PrepaidAmount currencyID="EUR">97.32</cbc:PrepaidAmount><cbc:PayableRoundingAmount currencyID="EUR">0.02</cbc:PayableRoundingAmount><cbc:PayableAmount currencyID="EUR">700.00<');
    expect(read(paid)).toMatchObject({ rules: [], reading: { total: "700.00" } });
    expect(read(change(">97.32<", ">97.33<", paid)).rules).toEqual(["BR-CO-16"]);
  });

  it("a negative amount due on an invoice is a credit: a person sets it off, nothing is paid", () => {
    const r = read(change('<cbc:PayableAmount currencyID="EUR">797.30<', '<cbc:PrepaidAmount currencyID="EUR">800.30</cbc:PrepaidAmount><cbc:PayableAmount currencyID="EUR">-3.00<'));
    expect(r.rules).toEqual([]);
    expect(r.findings).toEqual([expect.objectContaining({ code: "credit_note", level: "review" })]);
    expect(r.reading.total).toBe("-3.00");
    expect(r.text).toContain("Total due -EUR 3.00");
  });
});

describe("a line's own sum", () => {
  const price = (xml: string) => change('<cbc:PriceAmount currencyID="EUR">50.00</cbc:PriceAmount>', xml);
  it("a price for a number of units is divided by it", () => {
    expect(read(price('<cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount><cbc:BaseQuantity unitCode="C62">10</cbc:BaseQuantity>')).rules).toEqual([]);
    expect(read(price('<cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount><cbc:BaseQuantity unitCode="C62">5</cbc:BaseQuantity>')).rules).toEqual(["PEPPOL-EN16931-R120"]);
  });

  it("its own allowance and charge count, to the cent", () => {
    const ac = (charge: boolean, amount: string) => `<cac:AllowanceCharge><cbc:ChargeIndicator>${charge}</cbc:ChargeIndicator><cbc:Amount currencyID="EUR">${amount}</cbc:Amount></cac:AllowanceCharge>`;
    const both = (off: string) => change('500.00</cbc:LineExtensionAmount>', `500.00</cbc:LineExtensionAmount>${ac(true, "12.50")}${ac(false, off)}`);
    expect(read(both("12.50")).rules).toEqual([]);
    const cent = read(both("12.51"));
    expect(cent.rules).toEqual(["PEPPOL-EN16931-R120"]);
    expect(cent.violations[0]!.message).toBe("line 1: net 500.00 printed, 499.99 from quantity × price");
  });
});

describe("who and what is paid", () => {
  const joined = (iban: string) => iban.replaceAll(" ", "");
  const WRONG = joined("DE88 3704 0044 0532 0130 00"), IBAN = `<cbc:ID>${joined("DE89 3704 0044 0532 0130 00")}</cbc:ID>`;
  it("an account written as an IBAN with a wrong check digit is held under any payment code, and never read as an IBAN", () => {
    const wrong = change(IBAN, `<cbc:ID>${WRONG}</cbc:ID>`);
    for (const code of ["58", "30"]) {
      const r = read(code === "58" ? wrong : change(">58<", ">30<", wrong));
      expect(r.rules, code).toEqual(["PURSER-IBAN"]);
      expect(r.reading, code).toMatchObject({ iban: "", account_number: WRONG });
    }
  });

  it("an account number that is no IBAN stays one, with the bank's country from its BIC, or none", () => {
    const plain = change(">58<", ">30<", change(IBAN, "<cbc:ID>12 345 678</cbc:ID>"));
    const r = read(plain);
    expect(r.rules).toEqual([]);
    expect(r.reading).toMatchObject({ iban: "", account_number: "12345678", bank_country: "DE" });
    expect(r.text).toContain("Account number: 12345678");
    expect(read(change(element("cac:FinancialInstitutionBranch"), "", plain)).reading).toMatchObject({ bic: "", bank_country: "" });
  });

  it("no payment means at all: no account is made up, and the reference is the invoice's number", () => {
    const r = read(change(element("cac:PaymentMeans"), ""));
    expect(r.reading).toMatchObject({ iban: "", account_number: "", bic: "", bank_country: "", reference: "BTX-2026-PE-001" });
    expect(r.text).not.toMatch(/IBAN|Account number|BIC/);
  });

  it("a payee named only by its legal name is still a payee who is not the seller", () => {
    const payee = (name: string) => change("</cac:AccountingCustomerParty>", `</cac:AccountingCustomerParty><cac:PayeeParty><cac:PartyIdentification><cbc:ID>F-1</cbc:ID></cac:PartyIdentification><cac:PartyLegalEntity><cbc:RegistrationName>${name}</cbc:RegistrationName></cac:PartyLegalEntity></cac:PayeeParty>`);
    const r = read(payee("Example Factoring AG"));
    expect(r.findings).toEqual([expect.objectContaining({ code: "peppol_payee_not_seller", level: "review" })]);
    expect(r.text).toContain("Payee: Example Factoring AG");
    // The seller itself, in other capitals and spacing, or by its trading name, is no other payee.
    expect(read(payee("BERGTEX  TEXTIL GMBH")).findings).toEqual([]);
    expect(read(payee("Bergtex")).findings).toEqual([]);
  });

  it("an invoice of type 381 is a credit note, with the number of the invoice it credits", () => {
    const r = read(change("<cbc:InvoiceTypeCode>380<", "<cbc:InvoiceTypeCode>381<", change("<cac:AccountingSupplierParty>", "<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>BTX-2026-PE-000</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference><cac:AccountingSupplierParty>")));
    expect(r.invoice).toMatchObject({ kind: "credit_note", credits: "BTX-2026-PE-000" });
    expect(r.text).toContain("CREDIT NOTE BTX-2026-PE-001");
    expect(receivePeppol(CREDIT).invoice.kind).toBe("credit_note");
  });
});

describe("what is not one", () => {
  it("names why: not well-formed, another document, or not valid against the schema", () => {
    expect(refusal("<Invoice>").code).toMatch(/^xml_/);
    expect(refusal("<Order/>").code).toBe("not_ubl");
    expect(refusal(change(element("cac:LegalMonetaryTotal"), "")).code).toBe("xsd");
  });

  it("tells XML from other bytes, also after a byte order mark and blank lines", () => {
    const b = (s: string) => Buffer.from(s, "utf8");
    expect(looksLikeXml(b("\uFEFF \t\r\n<?xml version=\"1.0\"?>"))).toBe(true);
    expect(looksLikeXml(b("<Invoice/>"))).toBe(true);
    for (const s of ["", " ", "%PDF-1.7", "<", "< a", "<1>", "<!-- a -->"]) expect(looksLikeXml(b(s)), JSON.stringify(s)).toBe(false);
  });
});
