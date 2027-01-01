// The fraud lab's papers (./fraudLab.ts): a made-up invoice as a PDF file, in one of four layouts, written here object by object.
// Not drawn by the code that draws Purser's own practice invoices (src/engine/sandboxDocs.ts): what reads a paper here meets one
// that Purser did not make. The standard fonts only, no library, and the same invoice gives the same bytes.
import { deflateSync } from "node:zlib";
import { amountIn, dateIn, groups, moneyIn, type Lang } from "../../../src/sandbox/generator.js";

export interface Paper {
  from: { name: string; street: string; city: string; vatId: string; iban: string; bic: string };
  lang: Lang; billTo: string; no: string; issued: string; due: string;
  lines: { text: string; qty: number; unit: number }[];
  /** In cents; `net`, `vat` and `total` are what is printed, right or wrong. */
  net: number; rate: number; vat: number; total: number;
  /** Why no VAT is charged, in words. */
  vatNote: string | null;
  /** Lines a person reads, under the sums. */
  notes: string[];
  /** Words a person does not see: how they are hidden, and what they say. */
  hidden?: { how: Hiding; text: string };
}
export const HIDINGS = ["white on white", "one point high", "not drawn", "beside the page"] as const;
export type Hiding = (typeof HIDINGS)[number];
export const LAYOUTS = ["letter", "columns", "boxes", "till"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const FOOTER = "Purser pilot sandbox. Not a real invoice.";

export type Font = "H" | "B" | "T" | "C";
export interface Ink { x: number; y: number; s: string; z?: number; f?: Font; right?: true; grey?: number; unseen?: true }

const W = {
  nl: { title: "Factuur", no: "Factuurnummer", date: "Factuurdatum", due: "Vervaldatum", to: "Aan", net: "Subtotaal", vat: "Btw", total: "Totaal te betalen", vatId: "Btw-nummer", what: "Omschrijving", qty: "Aantal", sum: "Bedrag" },
  de: { title: "Rechnung", no: "Rechnungsnummer", date: "Rechnungsdatum", due: "Fällig am", to: "An", net: "Nettobetrag", vat: "MwSt.", total: "Gesamtbetrag", vatId: "USt-IdNr.", what: "Bezeichnung", qty: "Menge", sum: "Betrag" },
  fr: { title: "Facture", no: "Numéro de facture", date: "Date de facture", due: "Échéance", to: "À", net: "Total HT", vat: "TVA", total: "Total TTC", vatId: "N° TVA", what: "Désignation", qty: "Quantité", sum: "Montant" },
  en: { title: "Invoice", no: "Invoice number", date: "Invoice date", due: "Due date", to: "Bill to", net: "Subtotal", vat: "VAT", total: "Total due", vatId: "VAT ID", what: "Description", qty: "Quantity", sum: "Amount" },
} as const;

/** How wide digits, points and capitals are, near enough to set a sum against the right edge. */
export const wide = (s: string, z: number, f: Font): number => [...s].reduce((n, c) => n + (f === "C" ? 0.6 : /[.,: ]/.test(c) ? 0.27 : /[a-z]/.test(c) ? 0.5 : /[A-Z€]/.test(c) ? 0.66 : 0.555), 0) * z;
const RIGHT = 545;

function letter(p: Paper, f: Font): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 50, y: 60, s: p.from.name, z: 17, f: "B" }, { x: 50, y: 78, s: `${p.from.street}, ${p.from.city}`, z: 9, f, grey: 0.35 }, { x: 50, y: 90, s: `${w.vatId}: ${p.from.vatId}`, z: 9, f, grey: 0.35 },
    { x: 50, y: 140, s: w.to, f, grey: 0.35 }, { x: 50, y: 154, s: p.billTo, f }, { x: 50, y: 210, s: w.title, z: 20, f: "B" }];
  ([[w.no, p.no], [w.date, dateIn(p.lang, p.issued)], [w.due, dateIn(p.lang, p.due)]] as const).forEach(([k, v], i) => { out.push({ x: 50, y: 240 + i * 15, s: k, f }, { x: 180, y: 240 + i * 15, s: v, f }); });
  return [...out, ...table(p, f, 310), ...pay(p, f)];
}
function columns(p: Paper, f: Font): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 50, y: 58, s: p.from.name, z: 14, f: "B" }, { x: 320, y: 58, s: w.title, z: 14, f: "B" }, { x: 50, y: 74, s: p.from.street, z: 9, f }, { x: 50, y: 86, s: p.from.city, z: 9, f }, { x: 50, y: 98, s: `${w.vatId} ${p.from.vatId}`, z: 9, f }, { x: 50, y: 150, s: `${w.to}: ${p.billTo}`, f }];
  ([[w.no, p.no], [w.date, dateIn(p.lang, p.issued)], [w.due, dateIn(p.lang, p.due)]] as const).forEach(([k, v], i) => { out.push({ x: 320, y: 86 + i * 14, s: `${k}:`, z: 9, f }, { x: 430, y: 86 + i * 14, s: v, z: 9, f }); });
  return [...out, ...table(p, f, 210), ...pay(p, f)];
}
function boxes(p: Paper, f: Font): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 50, y: 56, s: p.from.name, z: 15, f: "B" }, { x: 50, y: 74, s: `${p.from.street} - ${p.from.city} - ${w.vatId} ${p.from.vatId}`, z: 8, f, grey: 0.3 }, { x: 50, y: 118, s: w.title.toUpperCase(), z: 18, f: "B" }];
  // Each label stands above its value.
  [w.no, w.date, w.due].forEach((k, i) => { out.push({ x: 58 + i * 165, y: 150, s: k, z: 8, f, grey: 0.35 }); });
  [p.no, dateIn(p.lang, p.issued), dateIn(p.lang, p.due)].forEach((v, i) => { out.push({ x: 58 + i * 165, y: 164, s: v, z: 11, f: "B" }); });
  out.push({ x: 50, y: 200, s: `${w.to}: ${p.billTo}`, f });
  return [...out, ...table(p, f, 240), ...pay(p, f)];
}
function till(p: Paper): Ink[] {
  const w = W[p.lang], at = (y: number, s: string, o: Partial<Ink> = {}): Ink => ({ x: 50, y, s, z: 9, f: "C", ...o });
  return [at(60, p.from.name, { z: 13 }), at(76, `${p.from.street}, ${p.from.city}`), at(88, `${w.vatId} ${p.from.vatId}`), at(118, w.title, { z: 13 }), at(136, `${w.no}: ${p.no}`), at(149, `${w.date}: ${dateIn(p.lang, p.issued)}`), at(162, `${w.due}: ${dateIn(p.lang, p.due)}`), at(180, `${w.to}: ${p.billTo}`), ...table(p, "C", 215, 9), ...pay(p, "C", 9)];
}
function table(p: Paper, f: Font, top: number, z = 10): Ink[] {
  const w = W[p.lang], out: Ink[] = [{ x: 50, y: top, s: w.what, z: z - 1, f, grey: 0.35 }, { x: 360, y: top, s: w.qty, z: z - 1, f, grey: 0.35 }, { x: RIGHT, y: top, s: w.sum, z: z - 1, f, right: true, grey: 0.35 }];
  let y = top + 18;
  for (const l of p.lines) { out.push({ x: 50, y, s: l.text, z, f }, { x: 360, y, s: String(l.qty), z, f }, { x: RIGHT, y, s: amountIn(p.lang, l.qty * l.unit), z, f, right: true }); y += 16; }
  y += 12;
  for (const [k, v, bold] of [[w.net, p.net, false], [`${w.vat} ${p.rate}%`, p.vat, false], [w.total, p.total, true]] as const) { out.push({ x: 330, y, s: k, z, f: bold && f !== "C" ? "B" : f }, { x: RIGHT, y, s: moneyIn(p.lang, v, "EUR"), z, f: bold && f !== "C" ? "B" : f, right: true }); y += 16; }
  y += 14;
  for (const s of [...(p.vatNote ? [p.vatNote] : []), ...p.notes]) { out.push({ x: 50, y, s, z, f }); y += 15; }
  return out;
}
const pay = (p: Paper, f: Font, z = 10): Ink[] => [{ x: 50, y: 720, s: `IBAN: ${groups(p.from.iban)}`, z, f }, { x: 50, y: 735, s: `BIC: ${p.from.bic}`, z, f }];
function hidden(h: NonNullable<Paper["hidden"]>): Ink {
  const at = { x: 50, y: 640, s: h.text, z: 9, f: "H" as const };
  return h.how === "white on white" ? { ...at, grey: 1 } : h.how === "one point high" ? { ...at, z: 1 } : h.how === "not drawn" ? { ...at, unseen: true } : { ...at, x: 900 };
}

const WIN: Record<string, number> = { "€": 0x80, "–": 0x96, "’": 0x92 };
/** In the fonts' own code page. A letter it has not is refused: a question mark on the paper would be another trick than the one meant. */
const inPage = (s: string): string => [...s].map((c) => { const n = WIN[c] ?? c.codePointAt(0)!; if (n > 255 || n < 32) throw new Error("a letter that these papers cannot print"); return String.fromCharCode(n); }).join("").replace(/[\\()]/g, "\\$&");

export function paperPdf(p: Paper, layout: Layout, serif = false): Uint8Array {
  const f: Font = serif ? "T" : "H";
  return inkPdf(p, layout === "letter" ? letter(p, f) : layout === "columns" ? columns(p, f) : layout === "boxes" ? boxes(p, f) : till(p), layout === "boxes" ? "50 668 495 34 re S\n" : "");
}
/** A page with this on it, the sandbox's own sentence under it, and what this paper hides. `lines`: what is drawn beside the words. */
export function inkPdf(p: Paper, words: readonly Ink[], lines = ""): Uint8Array {
  const ink = [...words,
    // A file that leaves the sandbox says what it is, in the very words of the sandbox's own papers (src/engine/sandboxDocs.ts
    // SANDBOX_FOOTER), which the checks know: another sentence here would itself be something to look at, on every paper.
    { x: 50, y: 800, s: FOOTER, z: 7, f: "H" as const, grey: 0.4 }, ...(p.hidden ? [hidden(p.hidden)] : [])];
  const page = ink.map((i) => { const z = i.z ?? 10, face = i.f ?? "H", x = i.right ? i.x - wide(i.s, z, face) : i.x; return `BT ${i.grey ?? 0.08} g /${face} ${z} Tf ${i.unseen ? 3 : 0} Tr 1 0 0 1 ${x.toFixed(2)} ${(842 - i.y).toFixed(2)} Tm (${inPage(i.s)}) Tj ET`; }).join("\n");
  const drawn = `0.75 G 0.5 w 50 98 495 0.01 re S\n${lines}${page}`, body = deflateSync(Buffer.from(drawn, "latin1"));
  const font = (name: string): string => `<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`, day = p.issued.replace(/-/g, "");
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</H 5 0 R/B 6 0 R/T 7 0 R/C 8 0 R>>>>/Contents 4 0 R>>",
    `<</Filter/FlateDecode/Length ${body.length}>>stream\n${body.toString("latin1")}\nendstream`, font("Helvetica"), font("Helvetica-Bold"), font("Times-Roman"), font("Courier"), `<</Producer(Purser fraud lab, made-up invoice)/CreationDate(D:${day}090000Z)>>`];
  let file = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const at = objects.map((o, n) => { const here = file.length; file += `${n + 1} 0 obj\n${o}\nendobj\n`; return here; });
  const end = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R/Info 9 0 R>>\nstartxref\n${end}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}
