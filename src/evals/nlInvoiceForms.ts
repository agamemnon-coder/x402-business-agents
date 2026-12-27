// Made-up Dutch bills in the forms small firms really use (27 Dec 2026): what the page says, and what a person reads on it.
// Every name, number and account here is invented; the accounts are the well-known example IBANs of the banks' own papers.
// Used by test/ap-reading-nl-forms.test.ts: code's own reading of each, and that a right reading by a model is accepted.
import type { ApReading } from "../ap/reading.js";

export interface FormCase { id: string; text: string; want: Partial<ApReading> & Pick<ApReading, "vendor" | "invoice_no" | "total" | "currency"> }

const NL1 = "NL91ABNA0417164300", NL2 = "NL20INGB0001234567", NL3 = "NL44RABO0123456789", BE1 = "BE68539007547034", DE1 = "DE89370400440532013000";
/** An ordinary bill of 100.00 and 21% VAT, with one part of it written another way. */
const bill = (p: { head?: string; no?: string; dates?: string; lines?: string; sums?: string; bank?: string; foot?: string } = {}): string => [
  p.head ?? "Loodgietersbedrijf Van Dam B.V.\nKerkstraat 12\n3011 AB Rotterdam\n\nFACTUUR",
  p.no ?? "Factuurnummer: 2026-0418",
  p.dates ?? "Factuurdatum: 01-12-2026\nVervaldatum: 15-12-2026",
  p.lines ?? "Reparatie kraan    1    € 100,00    € 100,00",
  p.sums ?? "Subtotaal    € 100,00\nBTW 21%    € 21,00\nTotaal    € 121,00",
  p.bank ?? "IBAN: NL91 ABNA 0417 1643 00",
  p.foot ?? "KvK 12345678 | BTW NL001234567B01",
].join("\n");
const base = { vendor: "Loodgietersbedrijf Van Dam B.V.", invoice_no: "2026-0418", issue_date: "2026-12-01", due_date: "2026-12-15", currency: "EUR", subtotal: "100.00", tax: "21.00", total: "121.00", iban: NL1 } as const;
const c = (id: string, parts: Parameters<typeof bill>[0], want: Partial<ApReading> = {}): FormCase => ({ id, text: bill(parts), want: { ...base, ...want } });

export const NL_FORMS: readonly FormCase[] = [
  c("plain", {}),
  // The account
  c("iban-number-word", { bank: "IBAN-nummer: NL91 ABNA 0417 1643 00" }),
  c("iban-nr", { bank: "IBAN nr. NL91ABNA0417164300" }),
  c("iban-below", { bank: "IBAN\nNL91 ABNA 0417 1643 00" }),
  c("iban-bic-heading-row", { bank: "IBAN    BIC\nNL91 ABNA 0417 1643 00    ABNANL2A" }, { bic: "ABNANL2A" }),
  c("rekeningnummer", { bank: "Rekeningnummer: NL91ABNA0417164300" }),
  c("rekeningnr-dots", { bank: "Rekeningnr. NL91.ABNA.0417.1643.00" }),
  c("bankrekening", { bank: "Bankrekening NL20 INGB 0001 2345 67" }, { iban: NL2 }),
  c("bank-name", { bank: "Rabobank NL44 RABO 0123 4567 89" }, { iban: NL3 }),
  c("bank-colon", { bank: "Bank: NL44RABO0123456789" }, { iban: NL3 }),
  c("sentence-to", { bank: "Graag overmaken op NL91 ABNA 0417 1643 00 t.n.v. Van Dam B.V. onder vermelding van 2026-0418." }, { reference: "2026-0418" }),
  c("sentence-within", { bank: "Wij verzoeken u het bedrag binnen 14 dagen over te maken op rekening NL20INGB0001234567 ten name van Loodgietersbedrijf Van Dam B.V." }, { iban: NL2 }),
  c("footer-row", { bank: "", foot: "Van Dam B.V. | KvK 12345678 | BTW NL001234567B01 | NL91 ABNA 0417 1643 00 | BIC ABNANL2A" }, { bic: "ABNANL2A" }),
  c("lower-case", { bank: "iban nl91 abna 0417 1643 00" }),
  // SWIFT and BIC
  c("swift-word", { bank: "IBAN NL91ABNA0417164300\nSWIFT: ABNANL2A" }, { bic: "ABNANL2A" }),
  c("swift-code", { bank: "IBAN: NL44 RABO 0123 4567 89\nSWIFT-code: RABONL2U" }, { iban: NL3, bic: "RABONL2U" }),
  c("bic-swift", { bank: "IBAN: NL20 INGB 0001 2345 67\nBIC/SWIFT: INGBNL2A" }, { iban: NL2, bic: "INGBNL2A" }),
  c("bic-code", { bank: "IBAN: NL20 INGB 0001 2345 67 / BIC-code INGBNL2A" }, { iban: NL2, bic: "INGBNL2A" }),
  c("belgian", { bank: "Rekening: BE68 5390 0754 7034\nBIC: TRIOBEBB" }, { iban: BE1, bic: "TRIOBEBB" }),
  c("german", { bank: "Bankverbindung: DE89 3704 0044 0532 0130 00 COBADEFFXXX" }, { iban: DE1 }),
  // The number
  c("factuurnr", { no: "Factuurnr. 2026-0418" }), c("factuur-nr", { no: "Factuur nr: 2026-0418" }), c("factuur-no", { no: "Factuurno.: 2026-0418" }),
  c("nummer", { no: "Nummer: 2026-0418" }), c("factnr", { no: "Fact.nr.: 2026-0418" }), c("notanummer", { no: "Notanummer: 2026-0418" }), c("nota-nr", { no: "Nota nr. 2026-0418" }),
  c("number-below", { no: "Factuurnummer\n2026-0418" }),
  c("row-of-headings", { no: "Factuurnummer    Factuurdatum    Vervaldatum\n2026-0418    01-12-2026    15-12-2026", dates: "" }),
  c("rows-debtor", { no: "Debiteurnummer    Factuurnummer    Factuurdatum    Vervaldatum\n10023    2026-0418    01-12-2026    15-12-2026", dates: "" }),
  // The dates
  c("words", { dates: "Factuurdatum: 1 december 2026\nVervaldatum: 15 december 2026" }),
  c("term-14", { dates: "Factuurdatum: 01-12-2026\nBetaaltermijn: 14 dagen" }, { due_date: "" }), c("term-within", { dates: "Datum: 1 dec. 2026\nBetaling binnen 14 dagen na factuurdatum" }, { due_date: "" }),
  c("pay-before", { dates: "Factuurdatum 01-12-2026\nTe betalen vóór 15-12-2026" }), c("pay-by", { dates: "Factuurdatum 01-12-2026\nUiterlijk te betalen op 15-12-2026" }), c("expires-on", { dates: "Factuurdatum 01-12-2026\nVervalt op 15-12-2026" }),
  c("pay-date", { dates: "Factuurdatum 01-12-2026\nUiterste betaaldatum: 15-12-2026" }), c("place-date", { dates: "Rotterdam, 1 december 2026\nVervaldatum: 15-12-2026" }),
  // The sums
  c("to-pay", { sums: "Subtotaal excl. BTW    € 100,00\n21% BTW    € 21,00\nTe betalen    € 121,00" }), c("to-settle", { sums: "Totaal exclusief BTW    € 100,00\nBTW 21%    € 21,00\nTotaal te voldoen    € 121,00" }),
  c("total-incl", { sums: "Totaal excl. btw    100,00\nBtw 21% over 100,00    21,00\nTotaal incl. btw    € 121,00" }), c("total-inclusive", { sums: "Netto    € 100,00\nBTW hoog 21%    € 21,00\nTotaalbedrag inclusief BTW    € 121,00" }),
  c("factuurbedrag", { sums: "Subtotaal    € 100,00\nBTW    € 21,00\nFactuurbedrag    € 121,00" }), c("notabedrag", { sums: "Subtotaal    € 100,00\nBTW    € 21,00\nNotabedrag    € 121,00" }),
  c("euro-behind", { sums: "Subtotaal    100,00 €\nBTW 21%    21,00 €\nTotaal    121,00 €" }), c("eur-behind", { sums: "Subtotaal    100,00 EUR\nBTW 21%    21,00 EUR\nTotaal    121,00 EUR" }),
  c("euro-word", { sums: "Subtotaal 100,00 euro\nBTW 21% 21,00 euro\nTotaal 121,00 euro" }),
  c("dash-cents", { sums: "Subtotaal    € 100,-\nBTW 21%    € 21,-\nTotaal    € 121,-" }), c("to-pay-sentence", { sums: "Subtotaal    € 100,00\nBTW 21%    € 21,00\nTotaal door u te betalen    € 121,00" }),
  c("two-rates", { lines: "Boek    € 50,00\nWerk    € 50,00", sums: "Subtotaal    € 100,00\nBTW 9% over € 50,00    € 4,50\nBTW 21% over € 50,00    € 10,50\nTotaal    € 115,00" }, { tax: "15.00", total: "115.00" }),
  c("reversed", { sums: "Subtotaal    € 100,00\nBTW verlegd    € 0,00\nTotaal    € 100,00" }, { tax: "", total: "100.00" }), c("small-business", { sums: "Totaal    € 100,00\nFactuur vrijgesteld van OB o.g.v. artikel 25 Wet OB (KOR)" }, { subtotal: "", tax: "", total: "100.00" }),
  c("thousands", { lines: "Verbouwing    € 12.500,00", sums: "Subtotaal    € 12.500,00\nBTW 21%    € 2.625,00\nTotaal    € 15.125,00" }, { subtotal: "12500.00", tax: "2625.00", total: "15125.00" }),
  // Who sends it
  c("van", { head: "FACTUUR\nVan: Loodgietersbedrijf Van Dam B.V.\nAan: Northwind Outdoor" }), c("one-man", { head: "Studio Noor\nTekst en ontwerp\nLijsterlaan 4, 3521 GH Utrecht\n\nFactuur" }, { vendor: "Studio Noor" }),
];
