// A bill's order, article, telephone and date numbers are no account, whatever short word stands before them (1 Jan 2027): "no.", "N\u00ba", "\u2116", "de", "at" and "in" are each also a
// country's letters, and one number in 97 has the check number of an account. Held to the reader before the one scanner (./fixtures/accounts-before.ts): no more than it found.
import { describe, expect, it } from "vitest";
import { accountsPrinted, accountToPay } from "../src/ap/accountPrinted.js";
import { codeFindings, codeRequires, ibansIn, type InvoiceCase } from "../src/ap/checkerCore.js";
import { parseApFallback } from "../src/ap/reading.js";
import { ibanValid, IBAN_LENGTHS } from "../src/lib/iban.js";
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

describe("an account with a bank's letters in it", () => {
  it.each(["NL-44-RABO-0123-4567-89", "NL / 44 / RABO / 0123 / 4567 / 89", "GB-82-WEST-1234-5698-7654-32"])("%s is one also where its country stands apart", (form) => { for (const says of ["Bank: #", "Konto#"]) { const l = says.replace("#", form); expect([l, ibansIn(l)]).toEqual([l, [form.replace(/[^A-Z\d]/g, "")]]); } });
});

describe("a Belgian company's number is no account, whatever it is called", () => {
  const company = (first: number): string => { const a = String(first).padStart(8, "0"); return `BE${a.slice(0, 4)}.${a.slice(4, 7)}.${a[7]}${String(97 - first % 97).padStart(2, "0")}`; };
  it("with its postcode, its telephone number or its town behind it", () => {
    seed = 5; const made: string[] = [];
    while (made.length < 24) { const no = company(4_000_000 + Math.floor(rnd() * 11_000_000)), tail = pick([`- ${figures(4)}`, `/ ${figures(4)}`, `\u00b7 ${figures(4)}`, `| ${figures(4)}`]); if (ibanValid((no + tail).replace(/[^A-Z\d]/g, "")) && !tail.startsWith("|")) made.push(`${no} ${tail}`); }
    for (const [i, x] of made.entries()) { const l = ["Acme BV - # Gent", "Ondernemingsnummer # Gent", "RPR Gent #", "BTW # Gent", "TVA # Bruxelles", "# Gent"][i % 6]!.replace("#", x); expect([l, ibansIn(l), needs(bill([l]))]).toEqual([l, [], "pay"]); }
  });
  it("and an account is held where its line says VAT", () => {
    for (const l of ["BTW-rekening: BE68.5390.0754 - 7034", "TVA compte BE68 5390 0754/7034", "BTW-rekening: BE68.5390.0754.7034", "BTW BE68 5390 0754 - 7034", "VAT BE68539007547034", "MOMS-konto: DK50.0040.0440 - 1162 43", "USt-Konto DE445001051 - 75407324931"]) expect([l, ibansIn(l).length, needs(bill([l]))]).toEqual([l, 1, "hold:bank_change_language"]);
  });
  it("only with its own check number, and with a 0 or a 1 before it", () => {
    seed = 11; let seen = 0;
    while (seen < 20) { const no = `BE${pick(["0", "1"])}${figures(3)}.${figures(3)}.${figures(3)}`, d = no.replace(/\D/g, ""), x = `${no} - ${figures(4)}`; if (Number(d.slice(0, 8)) % 97 + Number(d.slice(8)) === 97 || !ibanValid(x.replace(/[^A-Z\d]/g, ""))) continue; seen++; expect([x, ibansIn(x).length]).toEqual([x, 1]); }
    for (let n = 20_000_000; seen < 30; n++) { const x = `${company(n)} - ${figures(4)}`; if (ibanValid(x.replace(/[^A-Z\d]/g, ""))) { seen++; expect([x, ibansIn(x).length]).toEqual([x, 1]); } }
  });
});
