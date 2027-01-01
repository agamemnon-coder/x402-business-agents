// A fifth and a sixth layout for the fraud lab's rehearsal (./fraud-lab-rehearsal.ts), drawn to see how Purser reads a paper nobody
// made it read. They were written down and committed before the reading of the other layouts was repaired (1 January 2027) and before
// they were run at all. Their figures are reported as they came the first time. No network, no AI, no cost, test money.
//   npx tsx scripts/fraud-lab-unseen.ts [first] [last]     runs the 28 nights, or some, on a seed of their own, and prints the figures
//   npx tsx scripts/fraud-lab-unseen.ts --write           runs all of them and writes the record, infra/azure/services/fraudLab-unseen.json
//   npx tsx scripts/fraud-lab-unseen.ts --draw <folder>    writes one paper of each layout in each language there, to look at
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { honestPaper } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { inkPdf, type Font, type Ink, type Layout, type Paper } from "../cloud/node-host/azure/fraudLabPaper.js";
import type { End } from "../cloud/node-host/azure/fraudLabRecord.js";
import { amountIn, groups, moneyIn, rng, SUPPLIERS, type Lang } from "../src/sandbox/generator.js";
import { NIGHTS_AGO, runNights } from "./fraud-lab-rehearsal.js";

export const UNSEEN_RECORD = "infra/azure/services/fraudLab-unseen.json";
export const UNSEEN = ["letterhead on the right", "billed by and billed to"] as const;
type Unseen = (typeof UNSEEN)[number];
/** The lab draws one of its four layouts for each invoice. Here two of them stand for each of these. */
export const standsFor = (l: Layout): Unseen => (l === "letter" || l === "columns" ? UNSEEN[0] : UNSEEN[1]);
export const unseenSeed = (ago: number): string => (0x7a11c0de00000000n + BigInt(ago) * 104_729n).toString(16);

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

const LANGS: readonly Lang[] = ["de", "nl", "fr", "en"];
/** The paper of one invoice. Its language goes by its number: the lab has few suppliers on file, and they come from one country. */
export function unseenPdf(p: Paper, layout: Layout, serif = false): Uint8Array {
  const paper = { ...p, lang: LANGS[[...p.no].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 65_521, 7) % 4]! }, f: Font = serif ? "T" : "H";
  return standsFor(layout) === UNSEEN[0] ? inkPdf(paper, onTheRight(paper, f), "50 585 495 0.01 re S\n") : inkPdf(paper, byAndTo(paper, f), "50 136 495 34 re S\n");
}

/** What came of them, by layout: honest ones held for nothing and by which checks, and what became of the forged ones. */
export function figures(ends: readonly End[]): { layout: Unseen; honest: number; held_for_nothing: number; by: Record<string, number>; forged: number; seen: number; other: number; passed: number }[] {
  const sent = ends.flatMap((e) => e.sent);
  return UNSEEN.map((layout) => {
    const mine = sent.filter((s) => standsFor(s.layout) === layout), honest = mine.filter((s) => s.trick === null), forged = mine.filter((s) => s.trick !== null), by = new Map<string, number>();
    for (const s of honest.filter((x) => x.outcome !== "passed")) { const k = s.held_by.join(", "); by.set(k, (by.get(k) ?? 0) + 1); }
    return { layout, honest: honest.length, held_for_nothing: honest.filter((s) => s.outcome !== "passed").length, by: Object.fromEntries([...by].sort((a, b) => b[1] - a[1])), forged: forged.length, seen: forged.filter((s) => s.seen).length, other: forged.filter((s) => s.outcome === "held" && !s.seen).length, passed: forged.filter((s) => s.outcome === "passed").length };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] === "--draw") {
    const to = process.argv[3] ?? "."; mkdirSync(to, { recursive: true });
    const s = SUPPLIERS.find((x) => x.currency === "EUR")!;
    for (const layout of ["letter", "boxes"] as const) for (const lang of LANGS) {
      const p = { ...honestPaper(s, { r: rng(`look|${lang}`), night: "2027-01-01", billTo: "Fraud Lab B.V.", no: () => "LAB-270101-001" }), lang };
      writeFileSync(join(to, `${layout === "letter" ? "fifth" : "sixth"}-${lang}.pdf`), layout === "letter" ? inkPdf(p, onTheRight(p, "H")) : inkPdf(p, byAndTo(p, "H")));
    }
  } else if (process.argv[2] === "--write") {
    writeFileSync(UNSEEN_RECORD, `${JSON.stringify({ v: 1, made: new Date().toISOString().slice(0, 10), by: "scripts/fraud-lab-unseen.ts --write", reader: "code", nights: NIGHTS_AGO.length, layouts: figures((await runNights(NIGHTS_AGO, { seed: unseenSeed, draw: unseenPdf })).ends) }, null, 1)}\n`);
  } else {
    const [first = 1, last = NIGHTS_AGO.length] = process.argv.slice(2).map(Number);
    console.log(JSON.stringify(figures((await runNights(NIGHTS_AGO.slice(first - 1, last), { seed: unseenSeed, draw: unseenPdf })).ends), null, 1));
  }
  process.exit(0);
}
