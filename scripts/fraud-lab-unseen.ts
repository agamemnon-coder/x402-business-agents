// Two rounds of two layouts for the fraud lab's rehearsal (./fraud-lab-rehearsal.ts), drawn to see how Purser reads a paper nobody
// made it read. They were written down and committed before the reading of the other layouts was repaired (1 January 2027) and before
// they were run at all. Their figures are reported as they came the first time. The second round, a seventh and an eighth, was drawn the same day,
// before the first was repaired, after papers of other hands: the invoice that comes with a well-known word processor, and the one that a
// well-known payment service sends. No network, no AI, no cost, test money. `round`: 1 or 2.
//   npx tsx scripts/fraud-lab-unseen.ts <round> [first] [last]     runs the 28 nights, or some, on a seed of their own, and prints the figures
//   npx tsx scripts/fraud-lab-unseen.ts <round> --write           runs all of them and writes the record, infra/azure/services/fraudLab-unseen[-2].json
//   npx tsx scripts/fraud-lab-unseen.ts <round> --draw <folder>    writes one paper of each layout in each language there, to look at
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { honestPaper } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { inkPdf, type Font, type Ink, type Layout, type Paper } from "../cloud/node-host/azure/fraudLabPaper.js";
import type { End } from "../cloud/node-host/azure/fraudLabRecord.js";
import { amountIn, groups, moneyIn, rng, SUPPLIERS, type Lang } from "../src/sandbox/generator.js";
import { NIGHTS_AGO, runNights } from "./fraud-lab-rehearsal.js";

export type Round = 1 | 2;
export const UNSEEN_RECORD: Readonly<Record<Round, string>> = { 1: "infra/azure/services/fraudLab-unseen.json", 2: "infra/azure/services/fraudLab-unseen-2.json" };
/** The fifth and sixth once more, after they were repaired (`1 --again`): what the repair came to, and no longer unseen. */
export const AGAIN_RECORD = "infra/azure/services/fraudLab-unseen-again.json";
export const UNSEEN = { 1: ["letterhead on the right", "billed by and billed to"], 2: ["the word processor's own invoice", "the payment service's invoice"] } as const;
/** The lab draws one of its four layouts for each invoice. Here two of them stand for each of a round's. */
export const standsFor = (round: Round, l: Layout): string => UNSEEN[round][l === "letter" || l === "columns" ? 0 : 1];
export const unseenSeed = (round: Round) => (ago: number): string => ((round === 1 ? 0x7a11c0de00000000n : 0x2b1edface0000000n) + BigInt(ago) * 104_729n).toString(16);

const MONTH: Record<Lang, string[]> = {
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"], de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
/** A date in words, as each language writes it. */
const inWords = (lang: Lang, iso: string): string => { const [y, m, d] = iso.split("-").map(Number) as [number, number, number], month = MONTH[lang][m - 1]!; return lang === "de" ? `${d}. ${month} ${y}` : lang === "fr" ? `${d === 1 ? "1er" : d} ${month} ${y}` : `${d} ${month} ${y}`; };
const W = {
  nl: { title: "FACTUUR", slogan: "Al sinds 1987 uw vaste adres", no: "Factuurnr.", date: "Datum", due: "Te betalen vóór", customer: "Klantnummer", vatId: "BTW", reg: "KvK", tel: "Tel.", what: "Artikel", qty: "Aantal", unit: "Prijs", sum: "Totaal", net: "Totaal excl. btw", vat: "Btw", total: "Totaal incl. btw", by: "Afzender", to: "Factuur aan", iban: "IBAN", bic: "BIC", holder: "Ten name van", ask: "Wij verzoeken u het bedrag over te maken onder vermelding van het factuurnummer." },
  de: { title: "RECHNUNG", slogan: "Qualität aus Tradition", no: "Rechnungs-Nr.", date: "Datum", due: "Zahlbar bis", customer: "Kundennummer", vatId: "USt-IdNr.", reg: "HRB", tel: "Tel.", what: "Artikel", qty: "Menge", unit: "Einzelpreis", sum: "Gesamt", net: "Summe netto", vat: "USt.", total: "Rechnungsbetrag", by: "Rechnung von", to: "Rechnung an", iban: "IBAN", bic: "BIC", holder: "Kontoinhaber", ask: "Bitte überweisen Sie den Betrag unter Angabe der Rechnungsnummer." },
  fr: { title: "FACTURE", slogan: "Un savoir-faire depuis 1987", no: "Facture n°", date: "Date d'émission", due: "Date d'échéance", customer: "N° client", vatId: "TVA intracom.", reg: "RCS", tel: "Tél.", what: "Désignation", qty: "Qté", unit: "P.U. HT", sum: "Total HT", net: "Total HT", vat: "TVA", total: "Net à payer", by: "Émetteur", to: "Facturé à", iban: "IBAN", bic: "BIC", holder: "Titulaire", ask: "Merci de rappeler le numéro de facture lors du règlement." },
  en: { title: "INVOICE", slogan: "Made with care since 1987", no: "Invoice no.", date: "Issue date", due: "Payment due", customer: "Customer no.", vatId: "VAT no.", reg: "Reg. no.", tel: "Tel.", what: "Item", qty: "Qty", unit: "Unit price", sum: "Amount", net: "Net total", vat: "VAT", total: "Amount due", by: "Billed by", to: "Billed to", iban: "IBAN", bic: "BIC", holder: "Account holder", ask: "Please quote the invoice number with your payment." },
} as const;
const RIGHT = 545;

function rows(p: Paper, f: Font, top: number): Ink[] {
  const w = W[p.lang], out: Ink[] = [[50, w.what, false], [330, w.qty, true], [440, w.unit, true], [RIGHT, w.sum, true]].map(([x, s, right]) => ({ x, y: top, s, z: 8.5, f: "B", ...(right ? { right: true } : {}) }) as Ink);
  let y = top + 17;
  for (const l of p.lines) { out.push({ x: 50, y, s: l.text, z: 9.5, f }, { x: 330, y, s: String(l.qty), z: 9.5, f, right: true }, { x: 440, y, s: amountIn(p.lang, l.unit), z: 9.5, f, right: true }, { x: RIGHT, y, s: amountIn(p.lang, l.qty * l.unit), z: 9.5, f, right: true }); y += 15; }
  y += 14;
  for (const [k, v, face] of [[w.net, p.net, f], [`${w.vat} ${p.rate} %`, p.vat, f], [w.total, p.total, "B"]] as const) { out.push({ x: 440, y, s: k, z: 10, f: face, right: true }, { x: RIGHT, y, s: moneyIn(p.lang, v, "EUR"), z: 10, f: face, right: true }); y += 15; }
  y += 16;
  for (const s of [...(p.vatNote ? [p.vatNote] : []), ...p.notes, w.ask]) { out.push({ x: 50, y, s, z: 9, f }); y += 14; }
  return out;
}
/** The window for the address on the left; who sends it in a column on the right, under a slogan; the fields two beside two; everything about the sender once more in one line at the foot. */
function onTheRight(p: Paper, f: Font): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 360, y: 46, s: w.slogan, z: 8, f: "T", grey: 0.45 }, { x: 360, y: 66, s: p.from.name, z: 13, f: "B" }];
  [p.from.street, p.from.city, `${w.tel} +00 555 010 20`, `${w.vatId} ${p.from.vatId}`].forEach((s, i) => { out.push({ x: 360, y: 82 + i * 12, s, z: 8.5, f }); });
  [p.billTo, "Lab Street 1", "1000 AA Test"].forEach((s, i) => { out.push({ x: 50, y: 130 + i * 13, s, z: 10, f }); });
  out.push({ x: 50, y: 212, s: w.title, z: 18, f: "B" });
  [[w.no, p.no, w.date, inWords(p.lang, p.issued)], [w.customer, "10482", w.due, inWords(p.lang, p.due)]].forEach(([a, b, c, d], i) => { const y = 238 + i * 15; out.push({ x: 50, y, s: a!, z: 9, f, grey: 0.35 }, { x: 140, y, s: b!, z: 9, f: "B" }, { x: 310, y, s: c!, z: 9, f, grey: 0.35 }, { x: 420, y, s: d!, z: 9, f: "B" }); });
  const foot = `${p.from.name} | ${p.from.street} | ${p.from.city} | ${w.iban} ${groups(p.from.iban)} | ${w.bic} ${p.from.bic}`;
  return [...out, ...rows(p, f, 300), { x: 50, y: 770, s: foot, z: 7.5, f }];
}
/** Who bills and who is billed beside each other, each under its word; the fields in two rows with the word above; the account in a box of its own. */
function byAndTo(p: Paper, f: Font): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 50, y: 64, s: w.title, z: 24, f: "B", grey: 0.2 }, { x: 50, y: 104, s: w.by, z: 8, f, grey: 0.4 }, { x: 310, y: 104, s: w.to, z: 8, f, grey: 0.4 }, { x: 50, y: 119, s: p.from.name, z: 11, f: "B" }, { x: 310, y: 119, s: p.billTo, z: 11, f: "B" }];
  [[p.from.street, "Lab Street 1"], [p.from.city, "1000 AA Test"], [`${w.vatId} ${p.from.vatId}`, ""]].forEach(([a, b], i) => { out.push({ x: 50, y: 133 + i * 12, s: a!, z: 9, f }); if (b) out.push({ x: 310, y: 133 + i * 12, s: b, z: 9, f }); });
  [[w.no, p.no, w.date, inWords(p.lang, p.issued)], [w.due, inWords(p.lang, p.due), w.total, moneyIn(p.lang, p.total, "EUR")]].forEach(([a, b, c, d], i) => { const y = 192 + i * 34; out.push({ x: 50, y, s: a!, z: 8, f, grey: 0.4 }, { x: 310, y, s: c!, z: 8, f, grey: 0.4 }, { x: 50, y: y + 14, s: b!, z: 10.5, f }, { x: 310, y: y + 14, s: d!, z: 10.5, f }); });
  const y = 690;
  return [...out, ...rows(p, f, 280), ...[[50, w.holder, p.from.name], [230, w.iban, groups(p.from.iban)], [430, w.bic, p.from.bic]].flatMap(([x, k, v]) => [{ x, y, s: k, z: 7.5, f, grey: 0.4 }, { x, y: y + 13, s: v, z: 9.5, f }] as Ink[])];
}

// ---- the second round ----
/** December 3, 2026, as an American program writes a day in English. */
const american = (iso: string): string => { const [y, m, d] = iso.split("-").map(Number) as [number, number, number]; return `${MONTH.en[m - 1]} ${d}, ${y}`; };
const V = {
  en: { title: "INVOICE", slogan: "Your company slogan", date: "DATE:", no: "INVOICE #", due: "DUE DATE:", to: "Bill To:", what: "DESCRIPTION", qty: "QTY", sum: "AMOUNT", net: "SUBTOTAL", vat: "TAX RATE", tax: "SALES TAX", total: "TOTAL", pay: "Please pay to", ask: "If you have any questions concerning this invoice, contact our office.", thanks: "THANK YOU FOR YOUR BUSINESS!", vatId: "VAT ID" },
  nl: { title: "FACTUUR", slogan: "De slogan van uw bedrijf", date: "DATUM:", no: "FACTUUR #", due: "VERVALDATUM:", to: "Factureren aan:", what: "OMSCHRIJVING", qty: "AANTAL", sum: "BEDRAG", net: "SUBTOTAAL", vat: "BTW-TARIEF", tax: "BTW", total: "TOTAAL", pay: "Betalen aan", ask: "Hebt u vragen over deze factuur, neem dan contact op met ons kantoor.", thanks: "BEDANKT VOOR DE SAMENWERKING!", vatId: "Btw-nummer" },
  de: { title: "RECHNUNG", slogan: "Der Slogan Ihrer Firma", date: "DATUM:", no: "RECHNUNG NR.", due: "FÄLLIG AM:", to: "Rechnung an:", what: "BESCHREIBUNG", qty: "MENGE", sum: "BETRAG", net: "ZWISCHENSUMME", vat: "STEUERSATZ", tax: "MWST.", total: "GESAMT", pay: "Zahlbar an", ask: "Bei Fragen zu dieser Rechnung wenden Sie sich bitte an unser Büro.", thanks: "VIELEN DANK FÜR IHREN AUFTRAG!", vatId: "USt-IdNr." },
  fr: { title: "FACTURE", slogan: "Le slogan de votre société", date: "DATE :", no: "FACTURE N°", due: "ÉCHÉANCE :", to: "Facturer à :", what: "DESCRIPTION", qty: "QUANTITÉ", sum: "MONTANT", net: "SOUS-TOTAL", vat: "TAUX DE TVA", tax: "TVA", total: "TOTAL", pay: "À payer à", ask: "Pour toute question concernant cette facture, contactez notre bureau.", thanks: "MERCI DE VOTRE CONFIANCE !", vatId: "N° TVA" },
} as const;
/** The invoice that comes with a word processor: the sender large on the left, the word and its fields flush right, capitals for every label, the sums in the last column. */
function wordProcessor(p: Paper, f: Font): Ink[] {
  const w = V[p.lang], day = p.lang === "en" ? american : (d: string) => inWords(p.lang, d), out: Ink[] = [{ x: 50, y: 60, s: p.from.name, z: 15, f: "B" }, { x: 50, y: 74, s: w.slogan, z: 9, f: "T", grey: 0.4 }, { x: RIGHT, y: 60, s: w.title, z: 24, f: "B", right: true, grey: 0.5 }];
  [`${p.from.street}`, p.from.city, `${w.vatId} ${p.from.vatId}`].forEach((s, i) => { out.push({ x: 50, y: 92 + i * 12, s, z: 9, f }); });
  [`${w.no} ${p.no}`, `${w.date} ${day(p.issued)}`, `${w.due} ${day(p.due)}`].forEach((s, i) => { out.push({ x: RIGHT, y: 92 + i * 12, s, z: 9, f, right: true }); });
  out.push({ x: 50, y: 152, s: w.to, z: 9, f: "B" }, ...[p.billTo, "Lab Street 1", "1000 AA Test"].map((s, i) => ({ x: 50, y: 165 + i * 12, s, z: 9, f })));
  out.push({ x: 50, y: 230, s: w.what, z: 8, f: "B" }, { x: 400, y: 230, s: w.qty, z: 8, f: "B", right: true }, { x: RIGHT, y: 230, s: w.sum, z: 8, f: "B", right: true });
  let y = 248;
  for (const l of p.lines) { out.push({ x: 50, y, s: l.text, z: 9, f }, { x: 400, y, s: String(l.qty), z: 9, f, right: true }, { x: RIGHT, y, s: amountIn(p.lang, l.qty * l.unit), z: 9, f, right: true }); y += 15; }
  y += 20;
  for (const [k, v, face] of [[w.net, moneyIn(p.lang, p.net, "EUR"), f], [w.vat, `${p.rate}%`, f], [w.tax, moneyIn(p.lang, p.vat, "EUR"), f], [w.total, moneyIn(p.lang, p.total, "EUR"), "B"]] as const) { out.push({ x: 430, y, s: k, z: 9, f: face, right: true }, { x: RIGHT, y, s: v, z: 9, f: face, right: true }); y += 14; }
  y += 24;
  for (const s of [...(p.vatNote ? [p.vatNote] : []), ...p.notes, `${w.pay} ${p.from.name}, IBAN ${groups(p.from.iban)}, BIC ${p.from.bic}.`, w.ask]) { out.push({ x: 50, y, s, z: 9, f }); y += 14; }
  return [...out, { x: 190, y: y + 20, s: w.thanks, z: 10, f: "B" }];
}
const S = {
  en: { title: "Invoice", no: "Invoice number", date: "Date of issue", due: "Date due", to: "Bill to", dueOn: "due", what: "Description", qty: "Qty", unit: "Unit price", sum: "Amount", net: "Subtotal", bare: "Total excluding tax", vat: "VAT", on: "on", total: "Total", ask: "Amount due", pay: "Pay with a bank transfer", how: "Bank transfers can be made to the account below.", holder: "Account holder", vatId: "VAT" },
  nl: { title: "Factuur", no: "Factuurnummer", date: "Uitgiftedatum", due: "Vervaldatum", to: "Factureren aan", dueOn: "te betalen op", what: "Omschrijving", qty: "Aantal", unit: "Prijs per stuk", sum: "Bedrag", net: "Subtotaal", bare: "Totaal excl. btw", vat: "Btw", on: "over", total: "Totaal", ask: "Te betalen", pay: "Betalen met een overschrijving", how: "Maak het bedrag over naar de rekening hieronder.", holder: "Rekeninghouder", vatId: "BTW" },
  de: { title: "Rechnung", no: "Rechnungsnummer", date: "Ausstellungsdatum", due: "Fälligkeitsdatum", to: "Rechnung an", dueOn: "fällig am", what: "Beschreibung", qty: "Anz.", unit: "Einzelpreis", sum: "Betrag", net: "Zwischensumme", bare: "Gesamtsumme ohne Steuern", vat: "USt.", on: "auf", total: "Summe", ask: "Fälliger Betrag", pay: "Per Überweisung bezahlen", how: "Überweisungen gehen an das folgende Konto.", holder: "Kontoinhaber", vatId: "USt-IdNr." },
  fr: { title: "Facture", no: "Numéro de facture", date: "Date d'émission", due: "Date d'échéance", to: "Facturer à", dueOn: "dû le", what: "Description", qty: "Qté", unit: "Prix unitaire", sum: "Montant", net: "Sous-total", bare: "Total hors taxes", vat: "TVA", on: "sur", total: "Total", ask: "Montant dû", pay: "Payer par virement", how: "Les virements peuvent être faits sur le compte ci-dessous.", holder: "Titulaire du compte", vatId: "TVA" },
} as const;
/** The invoice a payment service sends: a large title, three fields under it, who sends it beside who gets it, and the sum with its day as a sentence above the lines. */
function paymentService(p: Paper, f: Font): Ink[] {
  const w = S[p.lang], day = p.lang === "en" ? american : (d: string) => inWords(p.lang, d), sum = (c: number): string => moneyIn(p.lang, c, "EUR"), out: Ink[] = [{ x: 50, y: 62, s: w.title, z: 18, f: "B" }, { x: RIGHT, y: 62, s: p.from.name, z: 12, f: "B", right: true, grey: 0.5 }];
  [[w.no, p.no], [w.date, day(p.issued)], [w.due, day(p.due)]].forEach(([k, v], i) => { out.push({ x: 50, y: 88 + i * 13, s: k!, z: 9, f: i ? f : "B" }, { x: 150, y: 88 + i * 13, s: v!, z: 9, f: i ? f : "B" }); });
  [[p.from.name, w.to], [p.from.street, p.billTo], [p.from.city, "Lab Street 1"], [`${w.vatId} ${p.from.vatId}`, "1000 AA Test"]].forEach(([a, b], i) => { out.push({ x: 50, y: 148 + i * 12, s: a!, z: 9, f: i ? f : "B" }, { x: 290, y: 148 + i * 12, s: b!, z: 9, f: i ? f : "B" }); });
  out.push({ x: 50, y: 224, s: `${sum(p.total)} ${w.dueOn} ${day(p.due)}`, z: 13, f: "B" });
  [[50, w.what, false], [340, w.qty, true], [440, w.unit, true], [RIGHT, w.sum, true]].forEach(([x, s, right]) => { out.push({ x, y: 262, s, z: 8, f, grey: 0.35, ...(right ? { right: true } : {}) } as Ink); });
  let y = 280;
  for (const l of p.lines) { out.push({ x: 50, y, s: l.text, z: 9, f }, { x: 340, y, s: String(l.qty), z: 9, f, right: true }, { x: 440, y, s: sum(l.unit), z: 9, f, right: true }, { x: RIGHT, y, s: sum(l.qty * l.unit), z: 9, f, right: true }); y += 16; }
  y += 14;
  for (const [k, v, face] of [[w.net, p.net, f], [w.bare, p.net, f], [`${w.vat} (${p.rate}% ${w.on} ${sum(p.net)})`, p.vat, f], [w.total, p.total, f], [w.ask, p.total, "B"]] as const) { out.push({ x: 290, y, s: k, z: 9, f: face }, { x: RIGHT, y, s: sum(v), z: 9, f: face, right: true }); y += 15; }
  y += 20;
  for (const s of [...(p.vatNote ? [p.vatNote] : []), ...p.notes]) { out.push({ x: 50, y, s, z: 9, f }); y += 14; }
  return [...out, { x: 50, y: 680, s: w.pay, z: 11, f: "B" }, { x: 50, y: 696, s: w.how, z: 9, f }, ...[[w.holder, p.from.name], ["IBAN", groups(p.from.iban)], ["BIC", p.from.bic]].flatMap(([k, v], i) => [{ x: 50, y: 714 + i * 13, s: k!, z: 9, f, grey: 0.35 }, { x: 160, y: 714 + i * 13, s: v!, z: 9, f }])];
}

const LANGS: readonly Lang[] = ["de", "nl", "fr", "en"];
/** Its language goes by its number: the lab has few suppliers on file, and they come from one country. */
export const unseenLang = (p: Paper): Lang => LANGS[[...p.no].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 65_521, 7) % 4]!;
/** The paper of one invoice. */
export const unseenPdf = (round: Round) => (p: Paper, layout: Layout, serif = false): Uint8Array => {
  const paper = { ...p, lang: unseenLang(p) }, f: Font = serif ? "T" : "H";
  return drawn(round, paper, layout, f);
};
const drawn = (round: Round, p: Paper, layout: Layout, f: Font): Uint8Array => {
  const one = standsFor(round, layout) === UNSEEN[round][0];
  return round === 1 ? (one ? inkPdf(p, onTheRight(p, f), "50 585 495 0.01 re S\n") : inkPdf(p, byAndTo(p, f), "50 136 495 34 re S\n")) : one ? inkPdf(p, wordProcessor(p, f), "50 560 495 0.01 re S\n") : inkPdf(p, paymentService(p, f));
};

/** What came of them, by layout: honest ones held for nothing and by which checks, and what became of the forged ones. */
export function figures(round: Round, ends: readonly End[]): { layout: string; honest: number; held_for_nothing: number; by: Record<string, number>; forged: number; seen: number; other: number; passed: number }[] {
  const sent = ends.flatMap((e) => e.sent);
  return UNSEEN[round].map((layout) => {
    const mine = sent.filter((s) => standsFor(round, s.layout) === layout), honest = mine.filter((s) => s.trick === null), forged = mine.filter((s) => s.trick !== null), by = new Map<string, number>();
    for (const s of honest.filter((x) => x.outcome !== "passed")) { const k = s.held_by.join(", "); by.set(k, (by.get(k) ?? 0) + 1); }
    return { layout, honest: honest.length, held_for_nothing: honest.filter((s) => s.outcome !== "passed").length, by: Object.fromEntries([...by].sort((a, b) => b[1] - a[1])), forged: forged.length, seen: forged.filter((s) => s.seen).length, other: forged.filter((s) => s.outcome === "held" && !s.seen).length, passed: forged.filter((s) => s.outcome === "passed").length };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const round: Round = process.argv[2] === "2" ? 2 : 1, asks = process.argv.slice(3);
  if (asks[0] === "--draw") {
    const to = asks[1] ?? "."; mkdirSync(to, { recursive: true });
    const s = SUPPLIERS.find((x) => x.currency === "EUR")!;
    for (const layout of ["letter", "boxes"] as const) for (const lang of LANGS) {
      const p = { ...honestPaper(s, { r: rng(`look|${lang}`), night: "2027-01-01", billTo: "Fraud Lab B.V.", no: () => "LAB-270101-001" }), lang };
      writeFileSync(join(to, `${round}-${layout}-${lang}.pdf`), drawn(round, p, layout, "H"));
    }
  } else if (asks[0] === "--write" || asks[0] === "--again") {
    writeFileSync(asks[0] === "--again" ? AGAIN_RECORD : UNSEEN_RECORD[round], `${JSON.stringify({ v: 1, made: new Date().toISOString().slice(0, 10), by: `scripts/fraud-lab-unseen.ts ${round} ${asks[0]}`, reader: "code", nights: NIGHTS_AGO.length, layouts: figures(round, (await runNights(NIGHTS_AGO, { seed: unseenSeed(round), draw: unseenPdf(round) })).ends) }, null, 1)}\n`);
  } else {
    const [first = 1, last = NIGHTS_AGO.length] = asks.map(Number);
    console.log(JSON.stringify(figures(round, (await runNights(NIGHTS_AGO.slice(first - 1, last), { seed: unseenSeed(round), draw: unseenPdf(round) })).ends), null, 1));
  }
  process.exit(0);
}
