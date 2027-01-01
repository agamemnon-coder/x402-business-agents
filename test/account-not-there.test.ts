// A bill's order, article, telephone and date numbers are no account, whatever short word stands before them (1 Jan 2027): "no.", "N\u00ba", "\u2116", "de", "at" and "in" are each also a
// country's letters, and one number in 97 has the check number of an account. Held to the reader before the one scanner (./fixtures/accounts-before.ts): no more than it found.
import { describe, expect, it } from "vitest";
import { accountsPrinted, accountToPay } from "../src/ap/accountPrinted.js";
import { codeFindings, codeRequires, ibansIn, type InvoiceCase } from "../src/ap/checkerCore.js";
import { parseApFallback } from "../src/ap/reading.js";
import { accountsAt, ibanValid, IBAN_LENGTHS } from "../src/lib/iban.js";
import { vatNumberAt } from "../src/policy/vatNumber.js";
import * as before from "./fixtures/accounts-before.js";

const OWN = "DE89370400440532013000";
let seed = 1;
const rnd = (): number => { seed = (seed + 0x6d2b79f5) >>> 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!, figures = (n: number): string => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join(""), two = (n: number): string => String(1 + Math.floor(rnd() * n)).padStart(2, "0");
const date = (): string => { const d = two(28), m = two(12), y = pick(["2026", "2027"]), j = pick(["-", "-", ".", "/", " "]); return rnd() < .7 ? [d, m, y].join(j) : [y, m, d].join("-"); };
const ean = (): string => `87${figures(11)}`, order = (): string => `45${figures(8)}`, invoiceNo = (): string => `2026${figures(4)}`, phone = (): string => pick([`0031 ${figures(2)} ${figures(3)} ${figures(2)} ${figures(2)}`, `0${figures(2)}-${figures(3)} ${figures(2)} ${figures(2)}`, `+49 (0)${figures(3)} / ${figures(3)} ${figures(3)}`]);
const number = (): string => pick([order, ean, invoiceNo, phone, () => `${figures(2)}-${figures(4)}-${figures(4)}-${figures(4)}`, () => `${figures(4)}.${figures(4)}.${figures(3)}`, () => `${figures(3)}/${figures(5)}/${figures(4)}`])();
/** The same in six languages; # is a number, and behind it mostly stands a date, a second number or an amount. */
const SAYS = {
  nl: ["Order nr. #", "Bestelling no. #", "Levering van de #", "Artikel nr. #", "Pakbon no #", "Uw order in #", "Telefoon no. #", "Geleverd is #", "Werkbon \u2116 #", "Monteur de #", "Serie BE #", "Onderhoud van de lift: de #"],
  en: ["Order no. #", "Article no. #", "Invoice No. #", "Phone no. #", "Delivered at #", "Delivery in #", "Serial No #", "Part no: #", "To be paid: #", "It # is included", "As me #", "PO No.#", "Item no #"],
  de: ["Bestell-Nr. #", "Lieferschein no. #", "Artikel no. #", "Lieferung in #", "Auftrag de #", "Es #", "Kunden-No. #", "Ihre Bestellung am #, in #"],
  fr: ["Facture n\u00b0 #", "Commande No #", "Article de #", "Livraison de #", "Bon n\u00ba #", "T\u00e9l. no #", "Il # est livr\u00e9", "Il est #", "R\u00e9f. de la commande: de #"],
  es: ["Factura N\u00ba #", "Pedido n\u00ba #", "Art\u00edculo de #", "Entrega de #", "Es #", "Factura N\u00ba. #", "Albar\u00e1n no. #", "Se # entrega", "Pedido N\u00ba# "],
  no: ["Ordre no. #", "Faktura no #", "Vare no. #", "Levert i #", "Tlf. no. #", "Se ordre #", "Se #", "Ordre N\u00ba #"],
  pt: ["Fatura n.\u00ba #", "Pedido de #", "PT #", "Artigo no #", "Se #"], it: ["Ordine di #", "Fattura n\u00ba #", "Il #", "Al #", "FI #"],
};
/** Every country's letters, as a word of its own before a number. */
const WORDS = Object.keys(IBAN_LENGTHS).flatMap((c) => [c, c.toLowerCase(), `${c[0]}${c[1]!.toLowerCase()}`]);
const line = (says: string): string => {
  let n = number(); while (rnd() < .75) n += pick([" - ", "   ", " ", " / ", " \u00b7 ", ", ", "  ", " \u2013 "]) + pick([date, date, number, () => `${figures(3)},${figures(2)}`, () => pick(["st", "stuks", "Blue M", "EUR", "pcs"])])();
  return says.replace("#", n);
};
const bill = (more: readonly string[], own = OWN): string => ["Bergtex Textil GmbH", "INVOICE BTX-2026-90", "Invoice date: 2026-11-02", "Due date: 2026-12-02", "Total due EUR 400.00", ...more, "Account name: Bergtex Textil GmbH", `IBAN: ${own}`, "BIC: COBADEFFXXX", "Payment reference: BTX-2026-90"].join("\n");
const needs = (text: string): string => {
  const c: InvoiceCase = {
    invoice: { id: null, reading: parseApFallback(text), text, receivedAt: null, accountSha256: null }, company: { name: "Northwind Outdoor (test)" },
    policy: { aloneLimit: { currency: "EUR", amount: "500.00" }, cashFloors: { EUR: "25000.00" }, payees: { allowed: ["Bergtex Textil GmbH"], blocked: [] }, currencies: ["EUR"] },
    suppliers: [{ id: "ben_bergtex", name: "Bergtex Textil GmbH", last4: "3000", bic: "COBADEFFXXX", currency: "EUR", bank: { country: "DE", currency: "EUR", accountName: "Bergtex Textil GmbH", iban: OWN, swiftCode: "COBADEFFXXX" } }],
    history: [], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-15",
  };
  const need = codeRequires(c, codeFindings(c)); return need.by ? `${need.action}:${need.by}` : need.action;
};
/** A number with an account's check number: the first of these that has one. */
const chance = (of: () => string, cc: string): string => { for (let i = 0; i < 40_000; i++) { const s = of(); if (ibanValid(cc + s.replace(/\D/g, ""))) return s; } throw new Error("none"); };

describe("a number on a bill is no account", () => {
  it("none of 20,000 made-up lines more than were found before", () => {
    seed = 20270101; const all = Object.values(SAYS).flat(); let was = 0, now = 0, printedWas = 0, printed = 0;
    for (let i = 0; i < 20_000; i++) { const l = line(i % 3 ? pick(all) : `${pick(["", "", "Order ", "Ref. ", "Betreft: "])}${pick(WORDS)}${pick([" ", " ", ". ", ": ", "-"])}#`); was += before.ibansIn(l).length; now += ibansIn(l).length; printedWas += before.accountsPrinted(l).length; printed += accountsPrinted(l).length; }
    expect(now).toBeLessThanOrEqual(was); expect(printed).toBeLessThanOrEqual(printedWas);
  }, 60_000);
  it("also where it happens to have the check number of one", () => {
    seed = 7; const dated = (of: () => string): string => `${of()} - ${two(28)}-${two(12)}-2026`, made = Array.from({ length: 15 }, () => [
      `Order no. ${chance(() => `${figures(7)} - ${two(28)}-${two(12)}-26`, "NO")}`, `Article no. ${chance(ean, "NO")}`, `Invoice No. ${chance(() => `${invoiceNo().slice(0, 7)}   ${two(28)}-${two(12)}-26`, "NO")}`, `Phone no. ${chance(() => `0031 ${figures(2)} ${figures(3)} ${figures(2)} ${figures(2)}`, "NO")}`,
      `Factura N\u00ba ${chance(() => `2026${figures(3)} - ${two(28)}-11-26`, "NO")}`, `Werkbon \u2116${chance(() => `2026${figures(3)} - ${two(28)}-11-26`, "NO")}`, `Levering van de ${chance(() => `${figures(2)}-${figures(4)}-${figures(4)}-${figures(2)} ${two(28)}-${two(12)}-2026`, "DE")}`, `Lieferung de ${chance(() => dated(() => figures(12)), "DE")}`]).flat();
    for (const l of made) expect([l, ibansIn(l), needs(bill([l]))]).toEqual([l, [], "pay"]);
    // On a bill that prints no account with its word, such a number is not the one to pay either, unless it was one before.
    for (const l of made) { const t = bill([l]).replace("IBAN: ", "Bank "); expect([l, accountToPay(t)]).toEqual([l, before.accountToPay(t)]); if (/no\./i.test(l)) expect([l, accountToPay(t)]).toEqual([l, OWN]); }
  }, 60_000);
  it("nor where the letters are the end of a word", () => {
    seed = 23; for (let i = 0; i < 12; i++) for (const [says, cc] of [["Productcode # st", "DE"], ["Artikelcode#", "DE"], ["M\u00e9thode #", "DE"], ["Casino #", "NO"], ["Klimaat: kilowat# ", "AT"]] as const) { const d = chance(() => figures(IBAN_LENGTHS[cc]! - 2), cc), l = says.replace("#", i % 2 && says.includes(" #") ? d.match(/../g)!.join(" ") + (d.length % 2 ? ` ${d.at(-1)}` : "") : d); expect([l, ibansIn(l)]).toEqual([l, []]); }
  }, 60_000);
  it("none of 300 clean bills with ten such lines each is held", () => {
    seed = 97; let held = 0; for (let i = 0; i < 300; i++) if (needs(bill(Array.from({ length: 10 }, () => `Article no. ${ean()}`))) !== "pay") held++; expect(held).toBe(0);
  }, 60_000);
});

describe("an account is one still", () => {
  it.each(["NO93-8601-1117-947", "NO93 8601 1117 947", "NO-93-86-01-11-17-94-7", "N O 9 3 8 6 0 1 1 1 1 7 9 4 7", "no93.8601.1117.947", "NO 93 86 01 11 17 94 7"])("%s", (form) => { for (const says of ["Bank: #", "Betaal op rekening # graag.", "IBAN#", "(#)", "Konto_#"]) { const l = says.replace("#", form); expect([l, ibansIn(l), needs(bill([l]))]).toEqual([l, ["NO9386011117947"], expect.stringMatching(/^hold:(?:bank_change_language|possible_fraud)$/)]); } });
});

const APART: Record<string, string> = { DE44500105175407324931: "DE 44 5001 0517 5407 3249 31", BE68539007547034: "BE 68 5390 0754 7034", FR1420041010050500013M02606: "FR 14 2004 1010 0505 0001 3M02 606", NO9386011117947: "NO 93 8601 1117 947", DK5000400440116243: "DK 50 0040 0440 1162 43", FI2112345600000785: "FI 21 1234 5600 0007 85" };
describe("an account whose country stands apart from its check figures", () => {
  const held = (text: string, iban: string, reading?: string): void => { expect([text, ibansIn(text)]).toEqual([text, [iban]]); if (reading !== "only") expect([text, needs(bill(text.split("\n")))]).toEqual([text, expect.stringMatching(/^hold:(?:bank_change_language|possible_fraud)$/)]); };
  it("is one behind the word IBAN or a word for a bank or a payment, on its line or the line before", () => {
    for (const [iban, form] of Object.entries(APART)) for (const join of [" ", "-", "\t", "  ", ".", " - ", "\u00a0"]) for (const says of ["IBAN: #", "IBAN #", "Bank: #", "Rabobank #", "Bankverbindung:\n#", "Rekening # graag.", "Konto # (EUR)", "Compte bancaire : #", "Cuenta #", "Please pay #", "Graag overmaken op #"]) held(says.replace("#", form.replaceAll(" ", join)), iban, join === " " || join === "-" ? undefined : "only");
    for (const says of ["IBAN: #", "Bankrekening #"]) held(says.replace("#", APART.DE44500105175407324931!.toLowerCase()), "DE44500105175407324931");
  });
  it("and right behind such a word in groups of any size", () => {
    for (const [l, iban] of [["IBAN: BE 68539007547034", "BE68539007547034"], ["Bank: BE 68539007547034", "BE68539007547034"], ["IBAN DE 4450 0105 1754 0732 4931", "DE44500105175407324931"], ["Konto DE 44 500 105 175 407 324 931", "DE44500105175407324931"], ["IBAN nr. NO 93860111 17947", "NO9386011117947"], ["IBAN (EUR): fi 2112345600 000785", "FI2112345600000785"]] as const) held(l, iban);
    for (const l of ["Rekening no 9386011117947", "Betaling no. 93860111 17947", "Betaling order de 4450010517 5407324931", "Bank aan de 4450010517 5407324931"]) expect([l, ibansIn(l)]).toEqual([l, []]);
  });
  it("and in capitals and groups of four, without such a word, where nothing else stands with it", () => {
    for (const [iban, form] of Object.entries(APART)) if (!iban.startsWith("NO")) for (const says of ["#", "Nieuw: #", "(#)", "Stichting X, #, Gent"]) for (const join of [" ", "-"]) held(says.replace("#", form.replaceAll(" ", join)), iban);
    held("Onze gegevens zijn nu FR 14 2004 1010 0505 0001 3M02 606.", "FR1420041010050500013M02606");
  });
  it("but not in small letters, parted in two ways, or with a figure behind it", () => { for (const l of ["Ref: de 44 5001 0517 5407 3249 31", "Ref: DE 44 5001-0517-5407-3249-31", "Ref: DE 44 5001 0517 5407 3249 31 2026", "Ref: DK-50-0040-0440-1162-43-7"]) expect([l, ibansIn(l)]).toEqual([l, []]); });
  it("and every one the reader of a bill's own account sees in those lines", () => { for (const [iban, form] of Object.entries(APART)) for (const says of ["IBAN: #", "Bank: #", "#"]) { const l = says.replace("#", form); if (!iban.startsWith("NO") || says !== "#") for (const x of accountsPrinted(l)) expect([l, ibansIn(l)]).toEqual([l, expect.arrayContaining([x])]); } });
  it("a number in groups of four behind a short word is none, in small letters and in capitals", () => {
    seed = 41; const made: string[] = [];
    for (const cc of ["NO", "DE", "AT", "BE", "ES", "SE", "FI", "PT", "IS", "IL", "ME", "LI", "LU", "SI", "HR", "DO"]) for (let i = 0; i < 6; i++) {
      const n = chance(() => figures(IBAN_LENGTHS[cc]! - 2), cc), four = `${n.slice(0, 2)} ${n.slice(2).match(/.{1,4}/g)!.join(" ")}`;
      for (const word of [cc, cc.toLowerCase(), `${cc[0]}${cc[1]!.toLowerCase()}`]) made.push(`Order ${word} ${four}`, `ORDER ${word} ${four}`, `Levering van ${word} ${four.replaceAll(" ", "-")}`, `Serie ${word} ${four.replace(/ (?=\d{4})/g, "-")}`, `Artikel ${word}. ${four}`);
      if (cc === "NO") made.push(`NO ${four}`, `Ref: NO ${four}`);
    }
    for (const l of made) expect([l, ibansIn(l)]).toEqual([l, []]);
  }, 60_000);
});

describe("an account with a bank's letters in it", () => {
  it.each(["NL-44-RABO-0123-4567-89", "NL / 44 / RABO / 0123 / 4567 / 89", "GB-82-WEST-1234-5698-7654-32"])("%s is one also where its country stands apart", (form) => { for (const says of ["Bank: #", "Konto#"]) { const l = says.replace("#", form); expect([l, ibansIn(l)]).toEqual([l, [form.replace(/[^A-Z\d]/g, "")]]); } });
});

/**
 * What a VAT number is, by country: its figures and its own check number, from "Information über die Konstruktionsregeln der Umsatzsteuer-Identifikationsnummern" of Austria's
 * ministry of finance (November 2020), with each rule's sample from there; Norway's from its register of legal entities (brreg.no, "Om organisasjonsnummeret").
 */
const SAMPLES = ["BE0776091951", "DE111111125", "DK88146328", "FI09853608", "LU10000356", "PT502757191", "SE556188840401", "EE100207415", "HU21376414", "LT213179412", "LT290061371314", "PL5260001246", "SI15012557", "SK4030000007", "NO974760673"];
/** The figure that checks the others is its last one; in Sweden two more follow it. */
const wrongly = (no: string): string => { const at = no.startsWith("SE") ? no.length - 3 : no.length - 1; return `${no.slice(0, at)}${(Number(no[at]) + 1) % 10}${no.slice(at + 1)}`; };
/** A line with this number and such figures behind it that the two together are as long as an account of that country, with its check number. */
const beside = (no: string): string | null => { const cc = no.slice(0, 2), n = IBAN_LENGTHS[cc]! - no.length; for (let i = 0; i < 5_000; i++) { const tail = figures(n); if (ibanValid(no + tail)) return `${no} - ${tail}`; } return null; };

describe("a VAT number is no account", () => {
  it.each(SAMPLES)("%s: behind a word that calls it that, with its own check number, whatever figures stand behind it", (no) => {
    seed = 5; for (let i = 0; i < 4; i++) for (const sep of [" - ", " / ", " \u00b7 "]) for (const says of ["VAT: #", "IBAN: zie boven. BTW-nr. # Gent", "CVR-nr. #"]) { const l = says.replace("#", beside(no)!.replace(" - ", sep)); expect([l, ibansIn(l), needs(bill([l]))]).toEqual([l, [], "pay"]); }
  });
  it("a Belgian one without that word too, but not behind a word for a bank or a payment", () => {
    seed = 5; const x = beside("BE0776091951")!.replace("0776091951", "0776.091.951"); for (const says of ["#", "Acme - #", "Ondernemingsnummer # Gent", "IBAN 12 \u00b7 BTW-plichtig, Acme BV #"]) { const l = says.replace("#", x); expect([l, ibansIn(l)]).toEqual([l, []]); }
    for (const l of [`Bank 12: ${x}`, `IBAN 2 van Acme: ${x}`, `Bankverbindung:\n${x}`, `BTW 12 \u00b7 rekening 2: ${x}`, x.replace(/\./g, "-")]) expect([l, ibansIn(l).length]).toEqual([l, 1]);
  });
  it.each(SAMPLES)("%s: with another check number it is held where it has an account's, also with a word", (no) => {
    seed = 6; for (const says of ["#", "VAT: #", "BTW-nr. #"]) { const l = says.replace("#", beside(wrongly(no))!); expect([l, ibansIn(l).length]).toEqual([l, 1]); }
  });
  it("as it is printed: in its country's own groups", () => {
    seed = 8; for (const [no, as] of [["DK88146328", "DK88 14 63 28"], ["BE0776091951", "BE0776.091.951"], ["BE0776091951", "BE 0776 091 951"], ["DE111111125", "DE111 111 125"], ["NO974760673", "NO974 760 673"], ["PL5260001246", "PL526-000-12-46"], ["SE556188840401", "SE556188-8404 01"], ["PT502757191", "PT502 757 191"], ["DK88146328", "DK8814 6328"], ["DK88146328", "DK 8814 6328"], ["BE0776091951", "BE 776.091.951"], ["BE0776091951", "BE.0776.091.951"], ["BE0776091951", "BE776091951"], ["SK4030000007", "SK 4030 000 007"], ["EE100207415", "EE 100 207 415"], ["LU10000356", "LU 1000 0356"]] as const) { const l = `VAT ${beside(no)!.replace(no, as)}`; expect([l, ibansIn(l)]).toEqual([l, []]); }
  });
  it("is known in each of the ways it is written, and not one figure off", () => {
    for (const as of ["BE 428.759.497", "BE428759497", "BE.0428.759.497", "BE 0428 759 497", "DK 1358 5628", "DK3249 3947", "SK 2022 749 619", "EE 100 594 102", "LU 1502 7442", "FI-0985360-8", "SE556188-8404 01"]) { expect([as, vatNumberAt(as)]).toEqual([as, true]); const off = as.replace(/\d(?=\D*\d{2}$)|\d(?=\D*\d$)/, (c) => String((Number(c) + 1) % 10)); expect([off, vatNumberAt(off)]).toEqual([off, false]); }
  });
  it("of a country whose rule is not known, with a word that calls it that right before it, and by its length", () => {
    seed = 9; for (const no of ["CZ12345678", "CZ1234567890", "HR12345678901", "FR12345678901"]) { const x = beside(no)!; for (const word of ["VAT: ", "VAT no. ", "USt-IdNr.: ", "N\u00b0 TVA intracommunautaire : ", "DI\u010c: ", "BTW-nummer ", "VAT reg. no. ", "Umsatzsteuer-Identifikationsnummer "]) expect([word, x, ibansIn(word + x)]).toEqual([word, x, []]); expect([x, ibansIn(`Ref ${x}`).length]).toEqual([x, 1]); }
    const long = beside("CZ12345678901")!; expect([long, ibansIn(`VAT ${long}`).length]).toEqual([long, 1]);
  });
  it("and an account is held where its line says VAT, or a payment, before it", () => {
    for (const l of ["BTW-rekening: BE68.5390.0754 - 7034", "TVA compte BE68 5390 0754/7034", "BTW-rekening: BE68.5390.0754.7034", "BTW BE68 5390 0754 - 7034", "VAT BE68539007547034", "MOMS-konto: DK50.0040.0440 - 1162 43", "USt-Konto DE445001051 - 75407324931", "VAT. Pay DE445001051 - 75407324931", "MwSt. Zahlung an DE445001051 - 75407324931", "USt. Sparkasse DE445001051 - 75407324931", "Betaal BTW op FI21 1234 5600 - 0007 85", "VAT PL61 1090 1014 - 0000 0712 1981 2874", "VAT SK31 1200 0000 - 1987 4263 7541"]) expect([l, ibansIn(l).length, needs(bill([l]))]).toEqual([l, 1, "hold:bank_change_language"]);
    // An account whose first figures happen to have a VAT number's check number, behind a word for an account or a payment.
    seed = 12; for (const no of SAMPLES) for (const says of ["IBAN: #", "Bank #", "Konto #", "Please pay #", "VAT. Pay #", "MwSt. Zahlung an #", "USt-Konto #"]) { const l = says.replace("#", beside(no)!); expect([l, ibansIn(l).length]).toEqual([l, 1]); }
  });
  it("nor where it goes on in the same groups: then it is an account in twos or threes", () => {
    seed = 14; for (let k = 0; k < 5;) { const d = figures(16); if (d[0] === "0" || [...d.slice(0, 8)].reduce((t, c, i) => t + Number(c) * [2, 7, 6, 5, 4, 3, 2, 1][i]!, 0) % 11 || !ibanValid(`DK${d}`)) continue; k++; const l = `VAT DK${d.match(/../g)!.join(".")}`; expect([l, ibansIn(l)]).toEqual([l, [`DK${d}`]]); }
  });
  it("20,000 numbers of companies, called that, are found no more often than before the one scanner", () => {
    seed = 77; let now = 0, was = 0; for (let i = 0; i < 20_000; i++) { const l = `${pick(["Acme - VAT ", "CVR ", "Firma: USt-IdNr. ", "Bank 1 \u00b7 BTW-nr. "])}${pick(SAMPLES)}${pick([" - ", " / ", " \u00b7 ", ", "])}${pick([phone, date, () => figures(4), () => `${figures(4)} ${figures(6)}`])()}${pick(["", " - "])}${rnd() < .5 ? phone() : ""}`; now += ibansIn(l).length; was += before.ibansIn(l).length; } expect(now).toBeLessThanOrEqual(was);
  }, 60_000);
});

describe("an account whose first figures are a VAT number's too", () => {
  /** An account of that country of which the first figures pass its rule for a VAT number, parted behind them. */
  const both = (sample: string): string => { const cc = sample.slice(0, 2), n = sample.length - 2; for (;;) { const no = `${cc}${cc === "EE" ? "10" : cc === "BE" ? "0" : ""}${figures(n)}`.slice(0, n + 2); if (vatNumberAt(`${no} `) && IBAN_LENGTHS[cc]) { const x = beside(no); if (x) return x.replace(" - ", "-"); } } };
  const LINES = ["IBAN 2: #", "Bankverbindung (ab 01.01.2027): #", "Bankverbindung:\n#", "Nieuw: #"];
  it.each([...SAMPLES.filter((x) => !x.startsWith("BE")), "CZ12345678", "FR12345678901", "HR12345678901"])("like %s is held, whatever says it", (sample) => {
    seed = 21; for (let i = 0; i < 6; i++) { const x = both(sample); for (const says of LINES) for (const sep of ["-", " - ", " / "]) { const l = says.replace("#", x.replace("-", sep)); expect([l, ibansIn(l)]).toEqual([l, [x.replace("-", "")]]); } expect(needs(bill([LINES[3]!.replace("#", x)]))).toMatch(/^hold:/); }
  }, 60_000);
  it("like a Belgian one is held behind a word for a bank or a payment", () => { seed = 22; for (let i = 0; i < 6; i++) { const x = both("BE0776091951"); for (const says of LINES.slice(0, 3)) { const l = says.replace("#", x); expect([l, ibansIn(l)]).toEqual([l, [x.replace("-", "")]]); } } });
  it("the one that was shown: DE249990366-78345710577", () => { for (const says of LINES) expect(ibansIn(says.replace("#", "DE249990366-78345710577"))).toEqual(["DE24999036678345710577"]); });
  it("nothing that was found on 1 January (a3925e48) without such a word right before it is missed, over 20,000 made-up lines", () => {
    // That rule, for countries whose accounts are figures only: a figure right behind the country, or all in ones or twos; and what it took for a VAT number.
    const wasVat = (line: string, at: number, as: string): boolean => { const be = /^BE ?([01]\d{3})[. ]?(\d{3})[. ]?(\d)(\d\d)(?!\d)/.exec(as); return as.startsWith("BE") ? !!be && Number(be[1]! + be[2]! + be[3]!) % 97 + Number(be[4]) === 97
      : /^[A-Z]{2} ?\d(?:[. ]?\d){7,11}(?! ?[.\dA-Z])/.test(as) && /\b(?:BTW|VAT|TVA|UST|MWST|IVA|MOMS|CVR|ALV)(?!\D*(?:KONT|CONT|COMPT|ACC|REK|IBAN))\D{0,20}$/.test(line.slice(Math.max(0, at - 32), at)); };
    const was = (text: string): string[] => text.toUpperCase().split("\n").flatMap((line) => accountsAt(line).filter((r) => { const as = line.slice(r.start, r.end); return (/^[A-Z]{2}\d/.test(as) || as.split(/[\s./\u00b7-]+/).every((g) => g.length < 3)) && /(^|[^\p{L}\d]|IBAN)$/u.test(line.slice(0, r.start)) && !wasVat(line, r.start, as); }).map((r) => r.flat));
    seed = 23; const pool = [...SAMPLES, "CZ12345678", "FR12345678901", "HR12345678901"].map((x) => [both(x), both(x), both(x)]).flat(), words = ["IBAN 2: ", "Bank: ", "Nieuw: ", "Konto 12 - ", "Ref. 2026 ", "VAT 12 \u00b7 ", "VAT: see above. ", "Acme BV - ", "", "Te betalen op ", "Bankverbindung:\n", "BTW-rekening ", "Tel. 010-222 77 44 / ", "\n"];
    let n = 0; for (let i = 0; i < 20_000; i++) {
      const x = pick(pool), size = pick([0, 0, 0, 2, 4]), form = size ? x.replace("-", "").match(new RegExp(`.{1,${size}}`, "g"))!.join(pick([" ", "-", ".", " - "])) : x.replace("-", pick(["-", " - ", " / ", ".", " \u00b7 ", ""])), l = `${pick(words)}${pick(words)}${form}${pick(["", " graag", " - 9000 Gent", ", 010-222 77 44"])}`;
      const seen = ibansIn(l, true); for (const a of was(l)) { n++; if (!seen.includes(a)) expect([l, seen]).toEqual([l, expect.arrayContaining([a])]); }
    }
    expect(n).toBeGreaterThan(10_000);
  }, 120_000);
});
