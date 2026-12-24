// French labels in the reading without a model (pilot walk, 24 Dec 2026): a model read a French bill right and code threw
// the reading away, because code itself found no number, currency or due date on it. Labels only; what code cannot match
// is still held, never guessed.
import { describe, expect, it } from "vitest";
import { creditNumbers } from "../src/ap/creditNo.js";
import { parseApFallback, readingCheck, totalAmbiguity, type ApReading } from "../src/ap/reading.js";

const bill = (o: { no?: string; issued?: string; due?: string; sub?: string; tax?: string; total?: string; head?: string; more?: string[] } = {}) => [
  "Beurrerie Exemple SARL", "12 rue du Test, 59000 Lille", "N° TVA: FR00000000000", o.head ?? "Facture", "À: Bakkerij Zondagsbrood",
  o.no ?? "Numéro de facture: FA-2027-031", o.issued ?? "Date de facture: 05/01/2027", o.due ?? "Date d'échéance: 04/02/2027",
  o.sub ?? "Total HT EUR 510,00", o.tax ?? "TVA 5,5% EUR 28,05", o.total ?? "Total TTC à payer EUR 538,05", "IBAN: FR76 3000 6000 0112 3456 7890 189", ...(o.more ?? []),
].join("\n");
const model = (o: Partial<ApReading> = {}): ApReading => ({ ...parseApFallback(""), vendor: "Beurrerie Exemple SARL", invoice_no: "FA-2027-031", issue_date: "2027-01-05", due_date: "2027-02-04", currency: "EUR", subtotal: "510.00", tax: "28.05", total: "538.05", iban: "FR7630006000011234567890189", ...o });

describe("a French bill, read by its own labels", () => {
  it("gives its number, dates, currency and amounts, and a right reading of a model is kept", () => {
    expect(parseApFallback(bill())).toMatchObject({ vendor: "Beurrerie Exemple SARL", invoice_no: "FA-2027-031", issue_date: "2027-01-05", due_date: "2027-02-04", currency: "EUR", subtotal: "510.00", tax: "28.05", total: "538.05", iban: "FR7630006000011234567890189" });
    expect(readingCheck(model(), bill())).toBeNull();
  });

  it.each(["Numéro de facture : FA-2027-031", "Numero de facture FA-2027-031", "N° de facture: FA-2027-031", "Nº facture: FA-2027-031", "No de facture: FA-2027-031", "Facture n° FA-2027-031", "Facture N°: FA-2027-031", "Facture numéro FA-2027-031", "FACTURE FA-2027-031"])("the number after %s", (no) => {
    expect(parseApFallback(bill({ no })).invoice_no).toBe("FA-2027-031");
  });
  it.each(["Date d'échéance: 04/02/2027", "Date d’échéance : 04/02/2027", "Échéance: 04/02/2027", "Echeance 04/02/2027", "À payer avant le 04/02/2027", "Date limite de paiement: 04/02/2027", "Payable avant le 04/02/2027"])("the due date after %s", (due) => {
    expect(parseApFallback(bill({ due }))).toMatchObject({ due_date: "2027-02-04", issue_date: "2027-01-05" });
  });
  it.each(["Date de facturation: 05/01/2027", "Date d'émission: 05/01/2027", "Date: 05/01/2027"])("the date after %s", (issued) => {
    expect(parseApFallback(bill({ issued })).issue_date).toBe("2027-01-05");
  });
  it.each(["Total TTC EUR 538,05", "Montant total TTC : 538,05 €", "Net à payer: 538,05 EUR", "Montant à payer 538,05 €", "Total à payer: EUR 538,05", "Montant TTC EUR 538,05"])("the total after %s", (total) => {
    expect(parseApFallback(bill({ total }))).toMatchObject({ total: "538.05", currency: "EUR", subtotal: "510.00", tax: "28.05" });
  });
  it.each(["Sous-total HT EUR 510,00", "Montant HT: 510,00 €", "Total hors taxes EUR 510,00", "Total H.T. EUR 510,00", "Total hors TVA EUR 510,00"])("the net after %s is never the total", (sub) => {
    expect(parseApFallback(bill({ sub }))).toMatchObject({ subtotal: "510.00", total: "538.05" });
  });
});

describe("what a French bill does not say is held, never guessed", () => {
  it("a stranger's total, the net as the total, a dropped tax and another number are refused", () => {
    expect(readingCheck(model({ total: "638.05" }), bill())).toMatch(/not in the document/);
    expect(readingCheck(model({ total: "510.00" }), bill())).toMatch(/differs.*total/);
    expect(readingCheck(model({ tax: "" }), bill())).toMatch(/differs.*tax/);
    expect(readingCheck(model({ invoice_no: "31" }), bill())).toMatch(/differs.*invoice no/);
    expect(readingCheck(model({ currency: "CHF" }), bill())).toMatch(/differs.*currency/);
  });
  it("only a net amount is no total; two totals are a person's to choose between", () => {
    expect(parseApFallback(bill({ total: "Merci de votre confiance", tax: "TVA non applicable, art. 293 B du CGI" })).total).toBe("");
    expect(totalAmbiguity(bill({ more: ["Net à payer EUR 600,00"] }))).toMatch(/different totals/);
  });
  it("an amount without a currency stays without one", () => {
    expect(parseApFallback(bill({ sub: "Total HT 510,00", tax: "TVA 5,5% 28,05", total: "Total TTC 538,05" })).currency).toBe("");
  });
  it("a company whose name starts like a heading keeps its name", () => {
    expect(parseApFallback(["Rappel Sport SARL", "Facture", "Facture n° A-12", "Total TTC EUR 10,00"].join("\n")).vendor).toBe("Rappel Sport SARL");
  });
});

describe("a credit note's own number", () => {
  it("in English, beside \"Credits invoice\"", () => {
    const text = ["Search Ads Example Ltd", "CREDIT NOTE", "Invoice number: ADS-5530077", "Credits invoice: ADS-5530012", "Total due EUR -220.00"].join("\n");
    expect(creditNumbers(text)).toEqual({ own: "ADS-5530077", credits: "ADS-5530012" });
    expect(parseApFallback(text).invoice_no).toBe("ADS-5530077");
  });
  it.each([
    [["Avoir", "Numéro d'avoir: AV-7", "Concerne la facture n° FA-1"], "AV-7", "FA-1"],
    [["Avoir n° AV-7", "Annule la facture FA-1"], "AV-7", "FA-1"],
    [["Facture d'avoir AV-7", "Facture d'origine : FA-1"], "AV-7", "FA-1"],
    [["Note de crédit", "N° de facture: AV-7", "Concerne la facture: FA-1"], "AV-7", "FA-1"],
    // Only the credited invoice's number is on it: it has none of its own.
    [["Avoir", "Concerne la facture FA-1"], "", "FA-1"],
  ])("in French: %j", (l, own, credits) => {
    const text = ["Beurrerie Exemple SARL", ...l, "Total TTC EUR -20,00"].join("\n");
    expect(creditNumbers(text)).toEqual({ own, credits });
    expect(parseApFallback(text).invoice_no).toBe(own);
  });
  it("a bill that only mentions an avoir is not one", () => {
    expect(creditNumbers(bill({ more: ["Un avoir AV-3 sera émis pour les retours"] }))).toBeNull();
  });
});
