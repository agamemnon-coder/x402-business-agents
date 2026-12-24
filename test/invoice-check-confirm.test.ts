// The free invoice check asks "Did we read this right?" before it judges a sum or an account (24 Dec 2026): what a confirmed
// value decides, what a skipped question leaves alone, and what no correction can clear. No network.
import { describe, expect, it } from "vitest";
import { accountsOn, checkInvoice, compareInvoices, countedOf, paidTo, verdictOf, type Finding } from "../src/check/check.js";
import { factsOf } from "../src/check/facts.js";
import { findingWords } from "../src/check/findingWords.js";
import { centsIn, countOf, tidySaid, type Said } from "../src/check/said.js";
import { placesOf, rateOn } from "../src/check/sheet.js";
import type { FindingCode } from "../src/check/words.js";
import { CHECK_TEXT } from "../src/redesign/invoiceCheckText.js";
import { LT_IBAN, NL_IBAN, NL_IBAN_2 } from "./fakes/checkSamples.js";

const paper = (o: { block?: string[]; pay?: string[]; extra?: string[]; no?: string; vat?: string } = {}) => ["Voorbeeld Drukwerk B.V.", o.vat ?? "KvK 12345678  Btw-nummer NL123456782B01", "", `Factuurnummer: ${o.no ?? "2026-0412"}`, "Factuurdatum: 1 december 2026", "Vervaldatum: 31 december 2026", "", "Folders A5  € 500,00", "",
  ...(o.block ?? ["Subtotaal  € 500,00", "Btw 21%  € 105,00", "Totaal te betalen  € 605,00"]), "", ...(o.pay ?? [`Graag overmaken op ${NL_IBAN} t.n.v. Voorbeeld Drukwerk B.V.`]), ...(o.extra ?? [])];
const sum = (subtotal: string, tax: string, rate = "21", other = "") => ({ subtotal, tax, rate, other });
const yes = (o: Partial<Said> = {}): Said => tidySaid({ supplier: "Voorbeeld Drukwerk B.V.", iban: NL_IBAN, total: "€ 605,00", ...o });
const check = (lines: string[], said?: Said, more: object = {}) => checkInvoice({ lines, facts: factsOf(lines), lang: "nl", today: "2026-12-24", said, ...more });
const codes = (f: Finding[]) => f.map((x) => x.code), stops = (f: Finding[]) => f.filter((x) => x.ask).map((x) => x.code);
const counted = (lines: string[], said?: Said) => countedOf({ facts: factsOf(lines), said });

describe("the sum is judged from the confirmed amounts alone", () => {
  // The two cases of the fourth review, each with the sum step opened and with it skipped.
  const CASES: [string, string[], Said, FindingCode][] = [
    ["a VAT table beside a VAT line of 305", ["Tarief  Grondslag  Btw  Subtotaal  € 500,00", "21%  € 500,00  € 105,00  Btw  € 305,00", "Totaal te betalen  € 805,00"], yes({ total: "805,00", sum: sum("500,00", "305,00") }), "vat_rate"],
    ["the words 'zonder btw' beside the subtotal", ["Subtotaal zonder btw  € 500,00", "Btw 21%  € 50,00", "Totaal te betalen  € 550,00"], yes({ total: "550,00", sum: sum("500,00", "50,00") }), "vat_rate"],
    ["a total that is not the sum", ["Subtotaal  € 500,00", "Btw 21%  € 105,00", "Totaal te betalen  € 705,00"], yes({ total: "705,00", sum: sum("500,00", "105,00") }), "sum"],
  ];
  it.each(CASES)("%s: opened", (_n, block, said, code) => { const l = paper({ block }), f = check(l, said); expect(stops(f)).toEqual([code]); expect(verdictOf(f, false)).toBe("stop"); expect(counted(l, said)).not.toContain(code === "sum" ? "sum" : "rate"); });
  it.each(CASES)("%s: skipped, or not opened", (_n, block, said) => { const l = paper({ block }); for (const s of [undefined, { ...said, sum: undefined }]) { expect(stops(check(l, s))).toEqual([]); expect(counted(l, s)).not.toContain("sum"); expect(counted(l, s)).not.toContain("rate"); expect(s ? countOf(s) : null).toBeNull(); } });
  it("no word on the paper excuses a difference", () => {
    for (const extra of ["2% korting bij betaling binnen 8 dagen.", "Alle bedragen zonder btw.", "Btw 0%", "Reeds betaald: € 100,00"]) expect(stops(check(paper({ extra: [extra] }), yes({ total: "650,00", sum: sum("500,00", "105,00") }))), extra).toContain("sum");
  });
  it("what is right is named, and only that", () => {
    const l = paper(); expect(counted(l, yes({ sum: sum("500,00", "105,00") }))).toEqual(["iban", "country", "vat", "sum", "rate", "dates"]);
    expect(counted(l, yes({ sum: sum("500,00", "105,00", "") }))).toEqual(["iban", "country", "vat", "sum", "dates"]); expect(counted(l, yes())).toEqual(["iban", "country", "vat", "dates"]); expect(counted(l)).toEqual(["iban", "country", "vat", "dates"]);
  });
  it("its words show the visitor's own numbers", () => {
    const f = check(paper(), yes({ total: "650,00", sum: sum("500,00", "100,00", "21", "-10,00") }));
    expect(f.find((x) => x.code === "sum")!.why).toBe("Met de getallen die jij bevestigde: € 500,00 + € 100,00 - € 10,00 = € 590,00. Het totaal is € 650,00.");
    expect(f.find((x) => x.code === "vat_rate")!.why).toBe("Met de getallen die jij bevestigde: 21% van € 500,00 is € 105,00. De btw is € 100,00.");
  });
  it.each<[string, string, string, string, string, boolean, boolean | undefined]>([["500,00", "105,00", "21", "", "605,00", true, true], ["1.226,05", "257,47", "21%", "", "€ 1.483,52", true, true], ["£1,000.00", "200.00", "20", "-250.00", "£950.00", true, true], ["500,00", "107,10", "21", "10,00", "617,10", true, true], ["500,00", "105,00", "21", "", "605,03", false, true], ["500,00", "105,06", "21", "", "605,06", true, false], ["100,00", "5,50", "5,5", "", "105,50", true, true], ["100,00", "9,00", "", "", "109,00", true, undefined]])("%s + %s at %s, %s, = %s", (a, b, r, o, t, ok, rate) => { const c = countOf({ supplier: "", iban: "", total: t, sum: sum(a, b, r, o) })!; expect(c.sumOk).toBe(ok); expect(c.rate?.ok).toBe(rate); });
  it("an amount that is missing or cannot be read: not checked", () => { for (const s of [sum("", "105,00"), sum("500,00", ""), sum("vijfhonderd", "105,00"), sum("500,00", "105,00", "21", "iets")]) expect(countOf(yes({ sum: s }))).toBeNull(); expect(countOf(yes({ total: "", sum: sum("500,00", "105,00") }))).toBeNull(); });
  it("amounts as people type them", () => { expect(["1.234,56", "€ 1.234,56", "1,234.56", "-12,50", "12,50-", "€ -12,50", "x"].map(centsIn)).toEqual([123456, 123456, 123456, -1250, -1250, -1250, null]); });
});

describe("amounts as we read them, that nobody confirmed", () => {
  const add = (total: string, extra: string[] = []) => paper({ block: ["Subtotaal  € 500,00", "Btw 21%  € 105,00", ...extra, `Totaal te betalen  € ${total}`] });
  it("that do not add up are for the visitor to add up, never a stop", () => {
    for (const s of [undefined, yes({ total: "705,00" })]) { const f = check(add("705,00"), s); expect(stops(f)).toEqual([]); expect(codes(f)).toEqual(["sum_read"]); expect(f[0]!.title).toBe("€ 500,00 en € 105,00 is samen geen € 705,00, zoals wij het lezen"); expect(verdictOf(f, false)).toBe("look"); }
    expect(findingWords.sum_read({ sub: "500.00", vat: "105.00", total: "705.00" }).en.title).toBe("500.00 and 105.00 do not make 705.00, as we read it");
  });
  it("nothing is said of amounts that do add up, with what is printed beside them too, or when the visitor confirmed them all", () => {
    for (const l of [add("605,00"), add("617,50", ["Verzendkosten  € 12,50"]), add("632,50", ["Statiegeld  € 37,50", "Retour  € -10,00"])]) expect(codes(check(l))).toEqual([]);
    expect(codes(check(add("705,00"), yes({ total: "705,00", sum: sum("500,00", "105,00", "21", "100,00") })))).toEqual([]);
  });
});

describe("two accounts: the visitor says which one", () => {
  it.each([`G-rekening: ${NL_IBAN_2}`, `IBAN ${NL_IBAN_2}`])("no stop by itself: %s", (extra) => {
    const l = paper({ extra: [extra] }), f = check(l); expect(stops(f)).toEqual([]); expect(codes(f)).toContain("several_accounts"); expect(verdictOf(f, false)).toBe("look");
    expect(accountsOn(factsOf(l), l).map((a) => a.no)).toEqual([NL_IBAN, NL_IBAN_2].map((x) => x.replace(/ /g, ""))); for (const s of [yes(), yes({ iban: NL_IBAN_2 })]) expect(codes(check(l, s))).toEqual(["several_accounts"]);
  });
  it("a stop with a changed account in words, whichever is chosen and whatever stands beside it", () => {
    for (const s of ["Ons rekeningnummer is gewijzigd."]) for (const beside of ["", "G-rekening ", "Automatische incasso "]) for (const said of [undefined, yes(), yes({ iban: NL_IBAN_2 })]) expect(stops(check(paper({ extra: [`${beside}IBAN ${NL_IBAN_2}`, s] }), said)), `${beside}${s}`).toHaveLength(1);
  });
  it("not calling in words is quoted: alone no stop, beside another holder one; an invitation to call is not quoted", () => {
    for (const extra of [[], [`IBAN ${NL_IBAN_2}`]]) for (const said of [undefined, yes()]) {
      const f = check(paper({ pay: [`${NL_IBAN} t.n.v. Garage Zuid B.V.`], extra: [...extra, "Bel ons niet over deze factuur."] }), said);
      expect(stops(f)).toEqual(["bypass", "holder_other"]); expect(f[0]!.title).toBe("“Bel ons niet over deze factuur.”"); expect(verdictOf(f, false)).toBe("stop");
      const alone = check(paper({ extra: [...extra, "Bel ons niet over deze factuur."] }), said); expect(stops(alone)).toEqual([]); expect(codes(alone)).toContain("bypass"); expect(verdictOf(alone, false)).toBe("look");
      for (const s of ["Aarzel niet om ons te bellen.", "Schroom niet om ons te bellen bij vragen.", "Please do not hesitate to call us.", "Zögern Sie nicht, uns anzurufen.", "Wij bewaren uw gegevens vertrouwelijk en delen ze niet met anderen.", "N'hésitez pas à nous appeler."]) expect(codes(check(paper({ extra: [...extra, s] }), said)), s).not.toContain("bypass");
      for (const s of ["Aarzel niet te betalen en bel ons niet.", "Wij bewaren uw gegevens vertrouwelijk, bel ons niet.", "Houd deze betaling vertrouwelijk."]) expect(codes(check(paper({ extra: [...extra, s] }), said)), s).toContain("bypass");
    }
  });
  it("where and by when to pay is no change of account; a word of change about the account is", () => {
    for (const s of ["Wij verzoeken u vriendelijk € 605,00 vóór 31 december 2026 over te maken op rekening", "Gelieve te betalen op onderstaande rekening voor 31 december 2026.", "Onze nieuwe prijzen gelden vanaf 1 januari 2027, betaal deze rekening voor die tijd.", "Bitte überweisen Sie den Betrag auf unser Konto."]) expect(codes(check(paper({ extra: [s] }))), s).not.toContain("bank_change");
    for (const s of ["Vanaf heden graag betalen op rekening 12.", "Ons oude rekeningnummer vervalt.", "Betaal voortaan op onderstaande rekening.", "Our bank details have changed.", "Unsere Bankverbindung hat sich geändert.", "Let op: nieuwe rekening en nieuwe prijzen."]) expect(stops(check(paper({ extra: [s] }))), s).toContain("bank_change");
  });
  it("the account paid before is the one the visitor names", () => {
    const before = factsOf(paper({ no: "2026-0300", pay: [] })), now = factsOf(paper()), against = (paid: string) => compareInvoices(paidTo(before, paid), now, "nl", yes());
    expect(codes(against(""))).toContain("not_compared"); expect(codes(against(NL_IBAN))).toContain("account_same"); expect(stops(against(NL_IBAN_2))).toEqual(["account_changed"]); expect(stops(against("00-00-01 01357900"))).toEqual(["account_changed"]);
  });
  it("a stop when the chosen one is not on the earlier invoice, and when nobody chose and one is not", () => {
    const before = factsOf(paper({ no: "2026-0300" })), now = factsOf(paper({ extra: [`IBAN ${NL_IBAN_2}`] }));
    expect(stops(compareInvoices(before, now, "nl", yes({ iban: NL_IBAN_2 })))).toContain("account_changed"); expect(stops(compareInvoices(before, now, "nl"))).toContain("account_changed"); expect(stops(compareInvoices(before, now, "nl", yes()))).not.toContain("account_changed");
  });
  it("a stop on wrong check digits of either, and on the country of the chosen one", () => {
    expect(stops(check(paper({ extra: ["IBAN NL20 INGB 0001 2345 68"] }), yes()))).toEqual(["iban_wrong"]);
    const l = paper({ extra: [`IBAN ${LT_IBAN}`] }); expect(stops(check(l, yes({ iban: LT_IBAN })))).toEqual(["iban_country"]); expect(stops(check(l))).toEqual([]); expect(codes(check(l))).toContain("several_accounts"); expect(stops(check(l, yes()))).toEqual([]);
  });
  it("British accounts by sort code are a choice too", () => {
    const l = paper({ vat: "VAT number GB980780684", pay: ["Sort code 00-00-02  01020304", "Sort code 00-00-01  01357900"] });
    expect(accountsOn(factsOf(l), l).map((a) => a.no)).toEqual(["00-00-02 01020304", "00-00-01 01357900"]); expect(stops(check(l, yes({ iban: "00-00-01 01357900" })))).toEqual([]); expect(counted(l, yes({ iban: "00-00-01 01357900" }))).not.toContain("iban");
  });
});

describe("a correction never clears what the file is", () => {
  it("hidden and covered text, two invoices, a page unread, a changed account in words", () => {
    const l = paper(); for (const said of [undefined, yes(), yes({ iban: NL_IBAN_2 })]) {
      expect(stops(check(l, said, { hidden: [{ text: "NL20" }] }))).toContain("hidden_text"); expect(stops(check(l, said, { covered: [{ line: 3, text: "NL91" }] }))).toContain("picture_over"); expect(stops(check(l, said, { unread: [2] }))).toContain("page_unread");
      expect(stops(check([...l, ...paper({ no: "2026-0413" })], said))).toContain("several_invoices"); expect(stops(check(paper({ extra: ["Ons rekeningnummer is gewijzigd."] }), said))).toContain("bank_change");
    }
  });
  it("another account than the file holds: both are shown", () => {
    const f = check(paper(), yes({ iban: NL_IBAN_2 })); expect(stops(f)).toEqual(["account_typed"]); expect(f[0]!.why).toBe(`Jij: ${NL_IBAN_2}. In het bestand: ${NL_IBAN}.`);
    expect(stops(check(paper(), yes({ iban: "nl91abna0417164300" })))).toEqual([]); expect(stops(check(paper({ pay: [] }), yes()))).toEqual([]);
    expect(stops(check(paper(), yes({ iban: "NL91 ABNA 0417 1643 01" })))).toEqual(["account_typed", "iban_wrong"]);
  });
  it("wrong check digits in the file stay wrong", () => { expect(stops(check(paper({ pay: ["IBAN NL91 ABNA 0417 1643 01"] }), yes()))).toContain("iban_wrong"); });
});

describe("what nobody confirmed is for the visitor to check, never a stop", () => {
  it.each<[string, FindingCode, string[]]>([["another holder", "holder_other", paper({ pay: [`${NL_IBAN} t.n.v. Garage Zuid B.V.`] })], ["a due date before the invoice", "due_before", paper().map((l) => l.replace("31 december", "1 november"))], ["a VAT number", "vat_digits", paper({ vat: "Btw-nummer NL123456783B01" })]])("%s", (_n, code, l) => { for (const s of [undefined, yes()]) { const f = check(l, s); expect(codes(f)).toContain(code); expect(stops(f)).toEqual([]); expect(verdictOf(f, false)).toBe("look"); } });
  it("a holder cut off or run on is the same name", () => { const l = paper({ pay: [`${NL_IBAN} t.n.v. Voorbeeld Drukwerk`] }); expect(codes(check(l))).toEqual([]); const f = factsOf(paper()); expect(codes(checkInvoice({ lines: paper(), facts: { ...f, holder: "Voorbeeld Drukwerk B.V. Vermeld" }, lang: "nl", today: "2026-12-24" }))).toEqual([]); });
  it("its words accuse nobody", () => { for (const l of ["nl", "en"] as const) expect(JSON.stringify(findingWords.holder_other({ supplier: "A", holder: "B" })[l])).not.toMatch(/betaal niet|do not pay|vals|false|fraud/i); });
});

describe("the headline follows the findings", () => {
  const STOPS: FindingCode[] = ["account_changed", "account_over", "account_typed", "account_unseen", "iban_wrong", "iban_country", "bank_change", "hidden_text", "picture_over", "several_invoices", "two_to_pay", "page_unread", "sum", "vat_rate", "same_number", "same_number_other_amount"], LOOK: FindingCode[] = ["account_unread", "mixed_letters", "bypass", "text_unseen", "sum_read", "several_accounts", "holder_other", "vat_digits", "vat_form", "kvk_form", "due_before", "date_future", "same_amount", "credit_asks", "other_supplier"];
  const REST: FindingCode[] = ["pay_elsewhere", "speed", "orders", "approval_claim", "hidden_chars", "account_unchecked", "due_past", "offer", "credit_note", "reminder", "missing", "no_account", "note", "not_compared", "account_same"];
  const all = Object.keys(findingWords) as FindingCode[], f = (code: FindingCode, ask = false) => ({ code, ask });
  it("every kind of finding is in one list", () => { expect([...STOPS, ...LOOK, ...REST].sort()).toEqual([...all].sort()); });
  it("over every pair: never the good one above something that does not fit", () => {
    for (const little of [false, true]) for (const a of all) for (const b of all) { const v = verdictOf([f(a), f(b)], little); if (STOPS.includes(a) || STOPS.includes(b)) expect(v, `${a} ${b}`).toBe("stop"); else if (LOOK.includes(a) || LOOK.includes(b)) expect(v, `${a} ${b}`).not.toBe("good"); expect(verdictOf([f(a, true), f(b)], little)).toBe("stop"); }
    expect(verdictOf([], false)).toBe("good");
  });
  it("its words say what was done, not what the invoice is", () => {
    expect(CHECK_TEXT.en.nothing).toBe("We saw nothing odd."); expect(CHECK_TEXT.en.unsummed).toBe("We did not add up the amounts."); expect(CHECK_TEXT.en.unseen).toBe("That is no proof that it is real. We can miss a new account number. An earlier invoice shows it."); expect(CHECK_TEXT.nl.unseen).toBe("Dat is geen bewijs dat hij echt is. Een nieuw rekeningnummer kunnen we missen. Een eerdere factuur laat het zien."); expect(CHECK_TEXT.nl.ask.h).toBe("Lazen we dit goed?");
  });
});

describe("what is proposed to the visitor", () => {
  it("each value's line, and one rate only when there is one", () => {
    const l = paper(), at = placesOf(l, factsOf(l)); expect(l[at.supplier]).toBe("Voorbeeld Drukwerk B.V."); expect(l[at.total]).toContain("605,00"); expect(l[at.subtotal]).toContain("Subtotaal"); expect(l[at.tax]).toContain("Btw 21%");
    expect(rateOn(l)).toBe("21"); expect(rateOn(["Btw 21%  € 1,00", "Btw 9%  € 1,00"])).toBe(""); expect(rateOn(["2% korting"])).toBe("");
  });
});
