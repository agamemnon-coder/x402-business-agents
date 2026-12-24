// A Polish KSeF FA(2) invoice that is incomplete, wrong or unusual (src/ap/ksef.ts): what the XML does not say is never
// guessed, what cannot be read as an amount, a date, a tax number or an account is named and held for a person, and a
// document that is no FA(2) invoice is refused. Fixture made by hand (fixtures/ksef/), changed here one field at a time.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KsefRefused, nipValid, receiveKsef } from "../src/ap/ksef.js";

const FA2 = readFileSync(new URL("../fixtures/ksef/handcrafted-fa2-invoice.xml", import.meta.url), "utf8");
/** The fixture with each pair replaced; a pair that changes nothing fails the test, so no case passes on the original. */
const changed = (...pairs: [string | RegExp, string][]) => pairs.reduce((xml, [from, to]) => {
  const next = xml.replace(from, to);
  expect(next, String(from)).not.toBe(xml);
  return next;
}, FA2);
const rules = (xml: string) => receiveKsef(xml).violations.map((v) => v.rule);
const refused = (xml: string): KsefRefused => {
  try { receiveKsef(xml); } catch (e) { if (e instanceof KsefRefused) return e; throw e; }
  throw new Error("it was read");
};

describe("a document that is no FA(2) invoice", () => {
  it("is refused with a code: broken XML, a DTD, and a Faktura without its Fa part", () => {
    expect(refused("<Faktura>").code).toMatch(/^xml_/);
    expect(refused(changed(["<Faktura ", "<!DOCTYPE Faktura [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><Faktura "])).code).toMatch(/^xml_/);
    const noFa = refused(changed([/<Fa>[\s\S]*<\/Fa>/, ""]));
    expect([noFa.code, noFa.message]).toEqual(["not_ksef", "not a KSeF FA(2) invoice: no Fa element"]);
  });
});

describe("amounts", () => {
  it("one that is no plain decimal is named and never counted as an amount", () => {
    expect(rules(changed(["<P_13_1>600.00<", "<P_13_1>600,00<"]))).toEqual(expect.arrayContaining(["KSEF-DEC", "KSEF-P15", "KSEF-P13-LINES"]));
    expect(rules(changed(["<P_14_1>138.00<", "<P_14_1>1e2<"]))).toEqual(expect.arrayContaining(["KSEF-DEC", "KSEF-P15"]));
    const due = receiveKsef(changed(["<P_15>738.00<", "<P_15>NaN<"]));
    expect(due.violations.map((v) => v.rule)).toEqual(["KSEF-DEC"]);
    expect(due.reading.total).toBe("");
    expect(due.findings).toEqual([expect.objectContaining({ code: "ksef_rule", level: "review" })]);
  });

  it("no amount due at all: the total stays empty, so nothing downstream has an amount to pay", () => {
    const r = receiveKsef(changed([/<P_15>.*?<\/P_15>/, ""]));
    expect(r.reading.total).toBe("");
    expect(r.invoice.totals.payable).toBe("");
  });

  it("a line is checked on exact decimals, rounded half away from zero to the cent", () => {
    // 3 x 0.335 = 1.005, which is 1.01 to the cent; in floating point it would come out as 1.00.
    const line = (net: string) => changed(["<P_8B>10<", "<P_8B>3<"], ["<P_9A>45.00<", "<P_9A>0.335<"], ["<P_11>450.00<", `<P_11>${net}<`]);
    expect(rules(line("1.01"))).not.toContain("KSEF-LINE");
    expect(rules(line("1.00"))).toContain("KSEF-LINE");
    const minus = (net: string) => changed(["<P_8B>10<", "<P_8B>-3<"], ["<P_9A>45.00<", "<P_9A>0.335<"], ["<P_11>450.00<", `<P_11>${net}<`]);
    expect(rules(minus("-1.01"))).not.toContain("KSEF-LINE");
    expect(receiveKsef(minus("-1.00")).violations.find((v) => v.rule === "KSEF-LINE")?.message).toBe("line 1: net -1.00 printed, -1.01 from quantity × price");
  });

  it("a line without a quantity is not multiplied; an invoice without lines is held on its other sums only", () => {
    expect(rules(changed(["<P_8B>10</P_8B>", ""]))).toEqual([]);
    expect(rules(changed([/<FaWiersz>[\s\S]*<\/FaWiersz>/, ""]))).toEqual([]);
  });

  it("a net amount under a rate group without VAT carries 0.00 tax", () => {
    const r = receiveKsef(changed(["<P_14_1>138.00</P_14_1>", "<P_14_1>138.00</P_14_1><P_13_7>50.00</P_13_7>"], ["<P_15>738.00<", "<P_15>788.00<"]));
    expect(r.invoice.vat).toEqual([{ category: "S", percent: "23", taxable: "600.00", tax: "138.00" }, { category: "E", percent: "0", taxable: "50.00", tax: "0.00" }]);
    expect(r.reading).toMatchObject({ subtotal: "650.00", tax: "138.00", total: "788.00" });
  });
});

describe("the seller, the dates and the currency", () => {
  it("a tax number that is missing or malformed is named, and none is made up", () => {
    const none = receiveKsef(changed(["<NIP>1234567854</NIP>", ""]));
    expect(none.violations).toEqual([{ rule: "KSEF-NIP", message: "no seller NIP (Podmiot1/DaneIdentyfikacyjne/NIP)" }]);
    expect(none.reading.vat_id).toBe("");
    expect(none.text).not.toContain("VAT ID");
    expect(nipValid("123456785")).toBe(false);
    expect(nipValid("12345678a4")).toBe(false);
  });

  it("a date that is no day of the calendar is held and left out of the fields", () => {
    const r = receiveKsef(changed(["<P_1>2026-11-20<", "<P_1>2026-02-30<"], ["<Termin>2026-12-04<", "<Termin>04.12.2026<"]));
    expect(r.violations.map((v) => v.rule)).toEqual(["KSEF-P1", "KSEF-DUE"]);
    expect(r.reading).toMatchObject({ issue_date: "", due_date: "" });
    expect(receiveKsef(changed(["<P_1>2026-11-20</P_1>", ""])).violations).toEqual([{ rule: "KSEF-P1", message: "no issue date (P_1)" }]);
  });

  it("an amount due without a due date is held; nothing due needs none", () => {
    const noDue: [RegExp, string] = [/<TerminPlatnosci>[\s\S]*?<\/TerminPlatnosci>/, ""];
    const r = receiveKsef(changed(noDue));
    expect(r.violations.map((v) => v.rule)).toEqual(["KSEF-DUE"]);
    expect(r.text).not.toContain("Due date:");
    expect(rules(changed(noDue, [/<P_15>.*?<\/P_15>/, "<P_15>0.00</P_15>"]))).not.toContain("KSEF-DUE");
  });
});

describe("where the money would go", () => {
  it("a transfer without an account is held, and no account is read", () => {
    const r = receiveKsef(changed([/<RachunekBankowy>[\s\S]*<\/RachunekBankowy>/, ""]));
    expect(r.violations.map((v) => v.rule)).toEqual(["KSEF-ACCOUNT"]);
    expect(r.reading).toMatchObject({ iban: "", bic: "", account_number: "", bank_country: "" });
    expect(r.text).not.toMatch(/IBAN|Account number|BIC/);
  });

  it("no payment part at all: no account, no due date, held", () => {
    const r = receiveKsef(changed([/<Platnosc>[\s\S]*<\/Platnosc>/, ""]));
    expect(r.invoice.payments).toEqual([]);
    expect(r.violations.map((v) => v.rule)).toEqual(["KSEF-DUE"]);
    expect(r.reading.iban).toBe("");
  });

  it("two different accounts: a person chooses; the same one twice is one", () => {
    const second = (nr: string): [string, string] => ["</RachunekBankowy>", `</RachunekBankowy><RachunekBankowy><NrRB>${nr}</NrRB></RachunekBankowy>`];
    const own = /<NrRB>(.*?)<\/NrRB>/.exec(FA2)![1]!;
    expect(receiveKsef(changed(second("DE89370400440532013000"))).findings).toEqual([expect.objectContaining({ code: "ksef_several_accounts", level: "review" })]);
    expect(receiveKsef(changed(second(own))).findings).toEqual([]);
  });

  it("an account that is no IBAN is kept as a number, its country from the bank code only when that is one", () => {
    const at = (swift: string) => receiveKsef(changed([/<NrRB>.*?<\/NrRB>/, "<NrRB>12-34 5678</NrRB>"], [/<SWIFT>.*?<\/SWIFT>/, swift]));
    expect(at("<SWIFT>wbkp plpp</SWIFT>").reading).toMatchObject({ iban: "", account_number: "12-345678", bic: "WBKPPLPP", bank_country: "PL" });
    expect(at("<SWIFT>WBK</SWIFT>").reading.bank_country).toBe("");
    const none = at("");
    expect(none.reading).toMatchObject({ bic: "", bank_country: "" });
    expect(none.text).toContain("Account number: 12-345678");
  });

  it("a third party (a factor, a payer) is always a person's to confirm, named or not", () => {
    const third = (name: string): [string, string] => ["<Fa>", `<Podmiot3><DaneIdentyfikacyjne>${name}</DaneIdentyfikacyjne></Podmiot3><Fa>`];
    const named = receiveKsef(changed(third("<Nazwa>Example Factoring</Nazwa>")));
    expect(named.findings).toEqual([{ code: "ksef_third_party", level: "review", detail: expect.stringContaining('(Podmiot3: "Example Factoring")') as string }]);
    expect(named.text).toContain("Third party: Example Factoring");
    expect(receiveKsef(changed(third(""))).findings).toEqual([expect.objectContaining({ code: "ksef_third_party", level: "review", detail: expect.stringContaining("(Podmiot3),") as string })]);
  });
});

describe("a correction", () => {
  it("is a credit note that names the invoice it corrects, its negative amounts read as they are", () => {
    const r = receiveKsef(changed(
      ["<RodzajFaktury>VAT</RodzajFaktury>", "<RodzajFaktury>KOR</RodzajFaktury><DaneFaKorygowanej><NrFaKorygowanej>FV/2026/10/007</NrFaKorygowanej></DaneFaKorygowanej>"],
      ["<P_13_1>600.00<", "<P_13_1>-600.00<"], ["<P_14_1>138.00<", "<P_14_1>-138.00<"], ["<P_15>738.00<", "<P_15>-738.00<"], [/<FaWiersz>[\s\S]*<\/FaWiersz>/, ""]));
    expect(r.invoice).toMatchObject({ kind: "credit_note", credits: "FV/2026/10/007" });
    expect(r.reading).toMatchObject({ subtotal: "-600.00", tax: "-138.00", total: "-738.00" });
    expect(r.violations).toEqual([]);
    expect(r.text).toContain("CREDIT NOTE FV/2026/11/042");
  });
});
