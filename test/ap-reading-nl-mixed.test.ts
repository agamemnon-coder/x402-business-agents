// 27 Dec 2026: every way a Dutch bill writes each of its parts, put together at random with a fixed seed. What a person
// reads on each is known, so a right reading by a model must be used, and code's own reading must be the same. And the
// accounts a payment by SWIFT needs, as suppliers abroad print them. All made up; the accounts are the banks' own examples.
import { describe, expect, it } from "vitest";
import { parseApFallback, readingCheck, type ApReading } from "../src/ap/reading.js";

let seed = 27122026;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const two = (n: number) => String(n).padStart(2, "0"), plain = (c: number) => `${Math.floor(c / 100)}.${two(c % 100)}`;
const nl = (c: number, sep: string) => `${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, sep)},${two(c % 100)}`;
const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const DATES = [(y: number, m: number, d: number) => `${two(d)}-${two(m)}-${y}`, (y: number, m: number, d: number) => `${d}-${m}-${y}`, (y: number, m: number, d: number) => `${d} ${MONTHS[m - 1]} ${y}`,
  (y: number, m: number, d: number) => `${two(d)}/${two(m)}/${y}`, (y: number, m: number, d: number) => `${two(d)}.${two(m)}.${y}`] as const;

function bill(): { text: string; want: Partial<ApReading> } {
  const net = 100 + Math.floor(rnd() * 3_000_000), rate = pick([21, 21, 9]), vat = Math.round((net * rate) / 100), sep = pick([".", ".", ""]), gap = pick(["    ", ": ", " ", "  "]);
  const money = pick([(c: number) => `€ ${nl(c, sep)}`, (c: number) => `€${nl(c, sep)}`, (c: number) => `${nl(c, sep)} €`, (c: number) => `EUR ${nl(c, sep)}`, (c: number) => `${nl(c, sep)} EUR`]);
  const no = pick(["2026-0418", "20260418", "F2026/118", "INV-000771", "26.0091", "VF26-1190", "2026 0452", "884120"]);
  const m = 1 + Math.floor(rnd() * 12), d = 1 + Math.floor(rnd() * 28), date = pick(DATES), due = new Date(Date.UTC(2026, m - 1, d + 14));
  const iban = pick(["NL91ABNA0417164300", "NL20INGB0001234567", "NL44RABO0123456789", "BE68539007547034"]), shown = pick([iban, iban.match(/.{1,4}/g)!.join(" "), iban.match(/.{1,4}/g)!.join(".")]);
  const text = [
    pick(["Van Dam Techniek B.V.", "Bakkerij Jansen", "Studio Noor"]), "Kerkstraat 12", "3011 AB Rotterdam", "", pick(["FACTUUR", "Factuur", ""]),
    `${pick(["Factuurnummer: ", "Factuurnummer ", "Factuurnr. ", "Factuur nr. ", "Factuur: ", "Factuur ", "Nota nr. ", "Notanummer: ", "Fact. nr. ", "FACTUURNUMMER: ", "Factuur-nr: "])}${no}`,
    `${pick(["Factuurdatum: ", "Datum: ", "Factuurdatum ", "Notadatum: "])}${date(2026, m, d)}`,
    `${pick(["Vervaldatum: ", "Vervaldatum ", "Vervaldag: ", "Uiterste betaaldatum: ", "Te betalen vóór "])}${date(due.getUTCFullYear(), due.getUTCMonth() + 1, due.getUTCDate())}`, "",
    `Werk 1 ${money(net)} ${money(net)}`, "",
    `${pick(["Subtotaal", "Totaal excl. BTW", "Totaal exclusief btw", "Netto bedrag", "Nettobedrag", "Bedrag excl. BTW", "Subtotaal excl. BTW"])}${gap}${money(net)}`,
    `${pick([`BTW ${rate}%`, `${rate}% BTW`, `BTW (${rate}%)`, "BTW", `${rate}% btw over ${nl(net, sep)}`, `BTW-bedrag ${rate}%`, "Totaal BTW"])}${gap}${money(vat)}`,
    `${pick(["Totaal", "Totaal incl. BTW", "Totaal inclusief btw", "Te betalen", "Totaal te betalen", "Totaalbedrag", "Factuurbedrag", "TOTAAL", "Totaal te voldoen", "Te betalen bedrag", "Totaal (incl. BTW)", `Totaal incl. ${rate}% BTW`, "Totaal factuur", "Eindtotaal", "Totaal door u te betalen", "TE BETALEN"])}${gap}${money(net + vat)}`, "",
    pick([`IBAN: ${shown}`, `Rekeningnummer: ${shown}`, `Bankrekening: ${shown}`, `Bank ${shown}`, `Betalen op ${shown} t.n.v. ons`, `Gelieve te betalen binnen 14 dagen op ${shown} onder vermelding van ${no}.`, `Rekening nr. ${shown}`, `IBAN-nr: ${shown}`, `Maak het bedrag over naar ${shown}`]),
  ].join("\n");
  return { text, want: { invoice_no: no, issue_date: `2026-${two(m)}-${two(d)}`, due_date: due.toISOString().slice(0, 10), currency: "EUR", subtotal: plain(net), tax: plain(vat), total: plain(net + vat), iban } };
}

describe("a thousand Dutch bills, mixed", () => {
  it("each is read as a person reads it, and a right reading by a model is used", () => {
    for (let i = 0; i < 1000; i++) {
      const { text, want } = bill(), own = parseApFallback(text);
      expect(own, text).toMatchObject(want);
      expect(readingCheck({ ...own, ...want, account_number: "" }, text), text).toBeNull();
      // One euro more, or another account, is never taken from a model.
      expect(readingCheck({ ...own, total: plain(Math.round(Number(want.total) * 100) + 100) }, text), text).not.toBeNull();
      expect(readingCheck({ ...own, iban: "NL02ABNA0123456789" }, text), text).not.toBeNull();
    }
  });
});

describe("accounts abroad, for a payment by SWIFT", () => {
  const abroad = (bank: string, currency = "USD") => parseApFallback(`Harbour Goods Ltd\n1 Quay Road\n\nINVOICE\nInvoice number: HG-1001\nInvoice date: 2 December 2026\n\nGoods    ${currency} 900.00\nTotal due    ${currency} 900.00\n\n${bank}`);
  it.each<[string, string, Partial<ApReading>]>([
    ["US", "Account number: 000123456789\nRouting number: 021000021", { account_number: "000123456789", routing_type: "aba", routing_value: "021000021" }],
    ["US, wire", "Account No: 123456789\nRouting (ABA): 021000021\nSWIFT Code: CHASUS33", { account_number: "123456789", routing_value: "021000021", bic: "CHASUS33" }],
    ["US, one line", "Acct #: 123456789 / ABA #021000021", { account_number: "123456789", routing_type: "aba", routing_value: "021000021" }],
    ["US, beneficiary", "Beneficiary account: 123456789\nABA/Routing: 021000021", { account_number: "123456789", routing_value: "021000021" }],
    ["UK, one line", "Account 55779911, sort code 20 00 00", { account_number: "55779911", routing_type: "sort_code", routing_value: "200000" }],
    ["UK, IBAN", "IBAN: GB29 NWBK 6016 1331 9268 19\nBIC: NWBKGB2L", { iban: "GB29NWBK60161331926819", bic: "NWBKGB2L" }],
    ["China", "Account number: 6222021234567890123\nCNAPS: 102100099996\nSWIFT: ICBKCNBJ\nBank country: CN", { account_number: "6222021234567890123", routing_type: "cnaps", routing_value: "102100099996", bic: "ICBKCNBJ", bank_country: "CN" }],
    ["Hong Kong", "Account No.: 012-345678-001\nSWIFT/BIC: HSBCHKHHHKH", { account_number: "012345678001", bic: "HSBCHKHHHKH", bank_country: "HK" }],
    ["Switzerland", "IBAN CH93 0076 2011 6238 5295 7", { iban: "CH9300762011623852957" }],
    ["another bank on the way", "Intermediary bank SWIFT: CHASUS33\nBeneficiary bank SWIFT: ICBKCNBJ\nAccount number: 6222021234567890123", { bic: "ICBKCNBJ" }],
  ])("%s", (_name, bank, want) => { expect(abroad(bank)).toMatchObject(want); });
  it("a customer's number at the supplier is no bank account", () => {
    expect(abroad("Your account 12345678, thank you").account_number).toBe("");
    expect(abroad("Customer account: 12345678").account_number).toBe("");
  });
});
