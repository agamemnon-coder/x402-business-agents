// 27 Dec 2026, before the first pilot: 56 made-up Dutch bills in the forms small firms use (src/evals/nlInvoiceForms.ts).
// Of 13 of them a right reading by a model was refused, so an ordinary bill was held ("Rekeningnummer: NL91…", "Nota nr.",
// "Totaal te voldoen"). 55 stand there; the last one, whose currency only a sentence says, stays held (below). What is refused below stays refused: two accounts, a wrong check digit, the customer's own account.
import { describe, expect, it } from "vitest";
import { NL_FORMS } from "../src/evals/nlInvoiceForms.js";
import { NL_FORMS_2 } from "../src/evals/nlInvoiceForms2.js";

import { parseApFallback, readingCheck, type ApReading } from "../src/ap/reading.js";

const FORM = (bank: string) => `Loodgietersbedrijf Van Dam B.V.\nFACTUUR\nFactuurnummer: 2026-0418\nFactuurdatum: 01-12-2026\nSubtotaal € 100,00\nBTW 21% € 21,00\nTotaal € 121,00\n${bank}`;

// The second set was written after the first repair and run once before anything was changed for it: the reader of the
// morning refused 7 of its 14 right readings, the repaired one 1. All 14 are held here since.
const ALL = [...NL_FORMS, ...NL_FORMS_2];

describe("Dutch bills, form by form", () => {
  it.each(ALL.map((x) => [x.id, x] as const))("%s: code reads it as a person does", (_id, x) => {
    expect(parseApFallback(x.text)).toMatchObject(x.want);
  });
  it.each(ALL.map((x) => [x.id, x] as const))("%s: a right reading by a model is used", (_id, x) => {
    expect(readingCheck({ ...parseApFallback(x.text), account_number: "", ...x.want } as ApReading, x.text)).toBeNull();
  });
});

describe("the account: never guessed", () => {
  const iban = (bank: string) => parseApFallback(FORM(bank)).iban;
  it("two accounts with no word that says which: none is taken", () => {
    expect(iban("Rabobank NL44 RABO 0123 4567 89\nING NL20 INGB 0001 2345 67")).toBe("");
  });
  it("the same account twice is one account", () => {
    expect(iban("Rekeningnummer NL44RABO0123456789\nRabobank NL44 RABO 0123 4567 89")).toBe("NL44RABO0123456789");
  });
  it("an account with a wrong check digit and no label is not one", () => {
    expect(iban("Graag overmaken op NL92 ABNA 0417 1643 00")).toBe("");
  });
  it("one after its label is shown as printed, so the check on its digits holds the bill", () => {
    expect(iban("IBAN-nummer: NL92 ABNA 0417 1643 00")).toBe("NL92ABNA0417164300");
  });
  it("one that is too short ends where its line does: what stands behind a dash or a full stop is no part of it (fuzzing, 27 Dec)", () => {
    expect(iban("IBAN: LT06 1000 0111 - Rekening Example")).not.toMatch(/REK|EXA/);
    expect(iban("IBAN LT06100001110010. Rekening Example")).not.toMatch(/REK|EXA/);
  });
  it.each([
    "Het bedrag wordt automatisch geïncasseerd van NL20 INGB 0001 2345 67.", "Wij schrijven dit bedrag af van uw rekening NL20INGB0001234567",
    "Betaald van uw rekening NL20 INGB 0001 2345 67", "Automatische incasso\nRekening NL20 INGB 0001 2345 67", "This amount will be collected by direct debit from NL20 INGB 0001 2345 67",
  ])("the customer's own account is not where to pay: %s", (bank) => { expect(iban(bank)).toBe(""); });
  it("refused: a model's account that is another one than the page gives", () => {
    const text = FORM("Rekeningnummer: NL91ABNA0417164300");
    expect(readingCheck({ ...parseApFallback(text), iban: "NL20INGB0001234567" }, text)).toMatch(/IBAN is not in the document/);
  });
  it("refused: a model that picks the other of two accounts, where one has the label", () => {
    const text = FORM("IBAN: NL91ABNA0417164300\nOude rekening NL20INGB0001234567");
    expect(readingCheck({ ...parseApFallback(text), iban: "NL20INGB0001234567" }, text)).toMatch(/differs from the document's own lines: iban/);
  });
});

describe("the currency and the number: never guessed", () => {
  const sums = (s: string) => FORM("IBAN: NL91ABNA0417164300").replace(/Subtotaal[\s\S]*121,00/, s);
  it("no currency anywhere: a person decides", () => {
    expect(parseApFallback(sums("Subtotaal 100,00\nBTW 21% 21,00\nTotaal 121,00")).currency).toBe("");
  });
  it("a sentence that says it (\"Bedragen in euro\") is no currency beside an amount (red team round 2): a person decides", () => {
    expect(parseApFallback(sums("Bedragen in euro\nSubtotaal 100,00\nBTW 21% 21,00\nTotaal 121,00")).currency).toBe("");
  });
  it("headings that do not match their values one for one give nothing", () => {
    const text = FORM("IBAN: NL91ABNA0417164300").replace("Factuurnummer: 2026-0418\nFactuurdatum: 01-12-2026", "Factuurnummer    Factuurdatum    Vervaldatum\n2026-0418    01-12-2026");
    expect(parseApFallback(text)).toMatchObject({ invoice_no: "", issue_date: "", due_date: "" });
  });
  it("a customer number is never the invoice's number", () => {
    const text = FORM("IBAN: NL91ABNA0417164300").replace("Factuurnummer: 2026-0418\nFactuurdatum: 01-12-2026", "Klantnummer    Factuurdatum\n10023    01-12-2026");
    expect(parseApFallback(text).invoice_no).toBe("");
  });
});
