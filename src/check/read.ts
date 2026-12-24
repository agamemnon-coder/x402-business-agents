// The free invoice check: from a file's bytes to its lines. The file is hostile until read: its size, its pages, its
// unpacked size and its text are bounded here, and the page bounds the time (it stops the worker). Nothing in it is
// run: no script, no form, no link, no attachment of a PDF is looked at, and an XML file may hold no DTD and no entity
// (src/ap/xmlStrict.ts). Whatever goes wrong ends in one of Refusal's words, never in the file's own.
import { scanPdfText, type PdfLib } from "../ap/pdfHidden.js";
import type { PeppolResult } from "../ap/peppol.js";
import { amountsOn, ibanValid, labelled } from "../ap/reading.js";
import { TO_PAY_WORDS, plainLabel } from "./labels.js";
import { accountsIn, factsOf, type AccountOn, type Facts } from "./facts.js";
import { vatId } from "./ids.js";
import { notesOn, whatLiesOver, type Over, type OverlayPage } from "./overlay.js";
import { accountsUnseen, goneLines, replaced } from "./unseen.js";
import { TooBig, checkBudget, withinMemory } from "./pdfBudget.js";

export const LIMITS = { bytes: 10 * 1024 * 1024, pages: 20, unpacked: 48 * 1024 * 1024, chars: 120_000, lines: 1500, imagePixels: 50_000_000 } as const;
/** Why a file gives nothing to check. The page has a calm sentence for each. */
export type Refusal = "too_large" | "too_many_pages" | "too_big_inside" | "locked" | "broken" | "not_an_invoice_file" | "photo" | "empty" | "scan" | "too_much_text" | "xml_refused" | "too_slow" | "no_reader";
export class Refused extends Error { constructor(readonly why: Refusal) { super(why); } }

export interface Paper { kind: "pdf" | "xml" | "typed"; lines: string[]; facts: Facts; hidden: { text: string }[]; pages: number; /** The page is a picture with a text layer: what was read may not be what is seen. */ layered: boolean; /** Lines a picture lies over, and lines that are a note or a filled field: see overlay.ts. */ covered?: Marked[]; notes?: Marked[]; /** Pages of which hardly anything was read, though something is drawn on them. */ unread?: number[]; /** Accounts the file holds and the page does not show. */ unseen?: string[]; /** Other text of the page a person does not see: beside it, without ink, on a layer that is off. */ beside?: string[] }
export interface Marked { line: number; text: string }

/** What this file uses of pdf.js (the site's own copy, /assets/pdfjs.mjs). */
export interface PdfJs { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDoc>; destroy(): Promise<void> }; OPS: Record<string, number> }
interface PdfItem { str?: string; hasEOL?: boolean; transform: number[]; width: number; height: number }
interface PdfDoc { numPages: number; getOptionalContentConfig?(): Promise<{ isVisible(group: unknown): boolean }>; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: PdfItem[] }> } & OverlayPage> }

const starts = (b: Uint8Array, ...head: number[]) => head.every((x, i) => b[i] === x);
function isPdf(b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(b.length - 5, 1024); i++) if (starts(b.subarray(i), 0x25, 0x50, 0x44, 0x46, 0x2d)) return true;
  return false;
}
const isPhoto = (b: Uint8Array) => starts(b, 0xff, 0xd8, 0xff) || starts(b, 0x89, 0x50, 0x4e, 0x47) || starts(b, 0x47, 0x49, 0x46) || (starts(b, 0x52, 0x49, 0x46, 0x46) && starts(b.subarray(8), 0x57, 0x45, 0x42, 0x50)) || (starts(b.subarray(4), 0x66, 0x74, 0x79, 0x70) && /hei|avif|mif/.test(String.fromCharCode(...b.subarray(8, 12))));

/** The product's own reader of e-invoices (src/check/xml.ts), a file of its own: most visitors bring a PDF. */
export interface XmlReader { receiveStructured(bytes: Uint8Array): PeppolResult & { format?: string }; parseXmlStrict(bytes: Uint8Array): Element; PeppolRefused: abstract new (...a: never[]) => Error }
interface Element { local: string; text: string; children: Element[] }
/** Whether it opens as XML does: "<?" or "<" and a letter, after a mark and blanks. */
const isXml = (b: Uint8Array) => { let k = starts(b, 0xef, 0xbb, 0xbf) ? 3 : 0; while (k < 64 && [0x20, 0x09, 0x0a, 0x0d].includes(b[k] ?? 0)) k++; return b[k] === 0x3c && (b[k + 1] === 0x3f || (b[k + 1]! >= 0x41 && b[k + 1]! <= 0x7a)); };

export async function readFile(bytes: Uint8Array, pdfjs: () => Promise<PdfJs>, xml: () => Promise<XmlReader>): Promise<Paper> {
  if (bytes.length === 0) throw new Refused("empty");
  if (bytes.length > LIMITS.bytes) throw new Refused("too_large");
  if (isXml(bytes)) {
    let reader: XmlReader;
    try { reader = await xml(); } catch { throw new Refused("no_reader"); }
    return readXml(bytes, reader);
  }
  if (isPhoto(bytes)) throw new Refused("photo");
  if (!isPdf(bytes)) throw new Refused("not_an_invoice_file");
  try { checkBudget(bytes, LIMITS.unpacked); } catch (e) { throw new Refused(e instanceof TooBig ? "too_big_inside" : "broken"); }
  let lib: PdfJs;
  // The reader itself did not load: that is this site's failure, never the file's.
  try { lib = await pdfjs(); } catch { throw new Refused("no_reader"); }
  try { return await withinMemory(() => readPdf(bytes, lib)); } catch (e) { throw e instanceof TooBig ? new Refused("too_big_inside") : e; }
}

const LONG = 240, PIECE = /\S[^]{0,398}(?:\S(?=\s|$)|[^])/gu;
const tidy = (lines: string[]) => {
  // A line far longer than a page is wide holds many sentences: each is judged, and quoted, on its own.
  const short = (l: string): string[] => (l.length <= LONG ? [l] : l.split(/(?<=[^\d\s.]{3}[.!?;])\s+/u).flatMap((s) => s.match(PIECE) ?? []));
  const out = lines.flatMap((l) => short(l.replace(/[\p{Cc}]/gu, " ").replace(/ {3,}/g, "  ").trimEnd())).filter((l, i, a) => l.trim() || (i > 0 && a[i - 1]!.trim()));
  while (out.length && !out.at(-1)!.trim()) out.pop();
  if (out.length > LIMITS.lines || out.reduce((s, l) => s + l.length, 0) > LIMITS.chars) throw new Refused("too_much_text");
  return out;
};

async function readPdf(bytes: Uint8Array, lib: PdfJs): Promise<Paper> {
  // No eval, no fonts of the file loaded, no address to fetch anything from.
  const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, enableXfa: false, maxImageSize: LIMITS.imagePixels, isOffscreenCanvasSupported: false, isImageDecoderSupported: false, verbosity: 0 });
  const squeeze = (s: string) => s.replace(/\s+/g, "");
  try {
    let doc: PdfDoc;
    try { doc = await task.promise; } catch (e) { throw new Refused((e as { name?: string } | null)?.name === "PasswordException" ? "locked" : "broken"); }
    if (doc.numPages > LIMITS.pages) throw new Refused("too_many_pages");
    let scan: Awaited<ReturnType<typeof scanPdfText>>, rows: string[], seller = "";
    const under: string[] = [], onTop: string[] = [], quiet: string[] = [], unread: number[] = [];
    let hidden: { page: number; text: string }[], pages: string[][], unseen: string[], beside: string[];
    try {
      scan = await scanPdfText({ getResolvedPDFJS: async () => lib, extractText: plainText } as unknown as PdfLib, doc);
      const over: Over[] = [], layers = await doc.getOptionalContentConfig?.().catch(() => undefined), isOn = (g: unknown) => { try { return !g || !layers || layers.isVisible(g); } catch { return true; } };
      for (let p = 1; p <= doc.numPages; p++) { const page = await doc.getPage(p), o = await whatLiesOver(page, lib.OPS, isOn); over.push(o); if (o.wordless || o.lost || !scan.scanned) unread.push(p); onTop.push(...await notesOn(page, quiet, o.drawn)); }
      // "Covered" there goes by a shape's outer box and "no contrast" by the last solid one; here by what lies there: a frame around the page covers nothing, and white on a see-through dark band is read.
      const parts = scan.hidden.filter((h) => { const o = over[h.page - 1]!, t = squeeze(h.text); return o.lost || (h.why === "covered" ? o.covered.some((c) => squeeze(c).startsWith(t)) : h.why !== "no_contrast" || goneLines(o.letters).some((l) => squeeze(l).includes(t)) || (t.length < 3 && o.letters.some((l) => l.gone && l.s === t[0]))); });
      // A page often draws one letter at a time: the hidden ones are named by the line they make.
      const whole = (o: Over, mine: string[], why?: string[]) => { const made = mine.length ? goneLines(o.letters, why).filter((l) => mine.some((t) => squeeze(l).includes(squeeze(t)))) : []; return made.length ? made : mine; };
      hidden = over.flatMap((o, k) => whole(o, parts.filter((h) => h.page === k + 1).map((h) => h.text)).map((text) => ({ page: k + 1, text })));
      under.push(...over.flatMap((o, k) => whole(o, o.covered, ["under"]).filter((t) => !hidden.some((h) => h.page === k + 1 && (squeeze(h.text).includes(squeeze(t)) || squeeze(t).startsWith(squeeze(h.text)))))));
      unseen = accountsUnseen(over.map((o) => o.letters));
      const aside = over.flatMap((o, k) => goneLines(o.letters, ["beside", "no_ink", "off"]).filter((t) => !hidden.some((h) => h.page === k + 1 && squeeze(h.text) === squeeze(t))).map((text) => ({ page: k + 1, text })));
      beside = [...new Set(aside.map((a) => a.text.trim()))];
      ({ pages, seller } = await rowsOf(doc, [...parts, ...hidden, ...aside, ...over.flatMap((o, k) => replaced(o.letters).map((text) => ({ page: k + 1, text })))])); rows = pages.flat();
    } catch { throw new Refused("broken"); }
    if (scan.text.length > LIMITS.chars * 2) throw new Refused("too_much_text");
    // A hidden run that could not be taken out of the rows (split in the file otherwise than drawn): then the text the
    // product's own walk left without it, in the file's order.
    const left = squeeze(rows.join("\n"));
    const lines = tidy(hidden.some((h) => squeeze(h.text).length > 3 && left.includes(squeeze(h.text)) && !squeeze(scan.text).includes(squeeze(h.text))) ? scan.text.split("\n") : rows);
    // Notes and filled fields stand on the paper as their own lines, below the page's text: they are read like it.
    const notes: Marked[] = [];
    if (onTop.length) lines.push("");
    for (const text of onTop.slice(0, 40)) { notes.push({ line: text ? lines.length : -1, text: text.replace(/\s+/g, " ") }); if (text) lines.push(...tidy(text.split(/[\r\n]+/))); }
    if (squeeze(lines.join("")).length < 20) throw new Refused("scan");
    const covered = under.slice(0, 200).map((text) => ({ text, line: lines.findIndex((l) => squeeze(l).includes(squeeze(text))) }));
    const facts = shown(factsOf(lines, [scan.text, ...onTop].join("\n"), seller), unseen), printed = new Set(facts.accounts.map((a) => a.iban)), second = facts.second ?? secondInvoice(pages, lines), alsoToPay = second === undefined ? otherToPay(pages, lines) : undefined;
    return { kind: "pdf", lines, facts: { ...facts, ...(second === undefined ? {} : { second }), ...(alsoToPay ? { alsoToPay } : {}) }, hidden, unread, pages: doc.numPages, layered: scan.layered && !beside.length, covered, notes, unseen: [...new Set([...unseen, ...accountsIn(quiet).map((a) => a.iban).filter((n) => !printed.has(n))])].slice(0, 10), beside };
  } finally { await task.destroy().catch(() => {}); }
}

/** An account nobody sees is no choice to pay to, unless the paper shows no other: then it is what lies under a picture. */
function shown(f: Facts, unseen: readonly string[]): Facts { const left = f.accounts.filter((a) => !unseen.includes(a.iban)); return left.length ? { ...f, accounts: left } : f; }

/** unpdf's extractText for scanPdfText: every page's text in the file's order. */
async function plainText(pdf: unknown): Promise<{ text: string; totalPages: number }> {
  const doc = pdf as PdfDoc, pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) pages.push((await (await doc.getPage(p)).getTextContent()).items.filter((i) => i.str != null).map((i) => i.str + (i.hasEOL ? "\n" : "")).join(""));
  return { text: pages.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n"), totalPages: doc.numPages };
}

/** The pages as rows, as a person reads them: what stands on one height is one line, left to right, columns two spaces apart. */
async function rowsOf(doc: PdfDoc, hidden: readonly { page: number; text: string }[]): Promise<{ pages: string[][]; seller: string }> {
  let seller = "";
  const squeeze = (s: string) => s.replace(/\s+/g, "");
  const pages: string[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const out: string[] = []; pages.push(out);
    const unseen = new Set(hidden.filter((h) => h.page === p).map((h) => squeeze(h.text)));
    const written = (await (await doc.getPage(p)).getTextContent()).items.filter((i) => i.str && i.str.trim() && !unseen.has(squeeze(i.str))), turn = turned(written);
    const items = written.map((i) => { const [, , c = 0, d = 0, x = 0, y = 0] = i.transform; return { s: i.str!, x: x * turn.cos + y * turn.sin, y: y * turn.cos - x * turn.sin, w: i.width, h: Math.hypot(c, d) || i.height || 10 }; })
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; h: number; items: typeof items }[] = [];
    for (const part of sideBySide(items)) for (const [k, it] of part.entries()) {
      const row = k ? rows.at(-1) : undefined;
      if (row && Math.abs(row.y - it.y) <= Math.min(row.h, it.h) * 0.4) row.items.push(it);
      else rows.push({ y: it.y, h: it.h, items: [it] });
    }
    const cells: Cell[] = [];
    rows.forEach((row, k) => {
      if (k && Math.abs(rows[k - 1]!.y - row.y) > row.h * 2.2) out.push("");
      let line = "", end = 0;
      for (const it of row.items.sort((a, b) => a.x - b.x)) {
        const gap = it.x - end;
        if (!line || gap > it.h * 1.2) cells.push({ x: it.x, y: row.y, h: row.h, s: it.s }); else cells.at(-1)!.s += (gap > it.h * 0.12 ? " " : "") + it.s;
        line += (line ? (gap > it.h * 1.2 ? "  " : gap > it.h * 0.12 && !/\s$/.test(line) ? " " : "") : "") + it.s;
        end = it.x + it.w;
      }
      out.push(line);
    });
    out.push("");
    if (p === 1) seller = sellerInColumn(cells);
  }
  return { pages, seller };
}

/** Which way most of a page's text runs, in quarter turns: a page stored on its side is read along its own lines. */
function turned(items: readonly PdfItem[]): { cos: number; sin: number } {
  const n = [0, 0, 0, 0];
  for (const i of items) n[(Math.round(Math.atan2(i.transform[1] ?? 0, i.transform[0] ?? 1) / (Math.PI / 2)) + 4) % 4]! += i.str!.length;
  const q = n.indexOf(Math.max(...n));
  return { cos: [1, 0, -1, 0][q]!, sin: [0, 1, 0, -1][q]! };
}

/** The line where another invoice starts, when a later page is an invoice of its own: another number that names nothing on the first, or other sums with their own subtotal and VAT. */
function secondInvoice(pages: readonly string[][], lines: readonly string[]): number | undefined {
  if (pages.length < 2) return undefined;
  const own = pages.map((rows, k) => ({ k, text: rows.join("\n"), f: factsOf(rows) })).filter(({ f }) => f.total && (f.invoiceNo || (f.subtotal && f.tax))), a = own[0];
  const b = own.slice(1).find(({ text, f }) => (f.invoiceNo && a!.f.invoiceNo && f.invoiceNo !== a!.f.invoiceNo && !text.includes(a!.f.invoiceNo)) || (f.total !== a!.f.total && [f, a!.f].every((x) => x.subtotal && x.tax)));
  if (!b) return undefined;
  let before = pages.slice(0, b.k).flat().filter((l) => l.trim()).length;
  return lines.findIndex((l) => !!l.trim() && before-- === 0);
}

/** Another amount to pay on a later page than the first one, which the first page does not print anywhere. */
function otherToPay(pages: readonly string[][], lines: readonly string[]): Facts["alsoToPay"] {
  const toPay = pages.map((rows) => rows.flatMap((l) => { const x = TO_PAY_WORDS.test(l) ? labelled(plainLabel(l).trim()) : null; return x?.kind === "total" && Number(x.amount) > 0 ? [{ l, amount: x.amount }] : []; }));
  const k = pages.findIndex((rows, i) => toPay[i]!.length > 0 || !!factsOf(rows).total), first = k < 0 ? "" : toPay[k]!.at(-1)?.amount ?? factsOf(pages[k]!).total;
  if (!first) return undefined;
  const printed = new Set(pages[k]!.flatMap((l) => amountsOn(plainLabel(l)).map((a) => a.amount)));
  // Parts that together are the first amount (a G-account and the rest) are no other amount.
  const parts = (p: { amount: string }[]) => Math.abs(p.reduce((n, o) => n + Number(o.amount), 0) - Number(first)) < 0.005;
  for (const p of toPay.slice(k + 1)) if (!parts(p)) for (const o of p) if (o.amount !== first && !printed.has(o.amount)) return { line: lines.lastIndexOf(o.l), first, other: o.amount };
  return undefined;
}

interface Placed { s: string; x: number; y: number; w: number; h: number }
/** A page whose text stands in two blocks beside each other, each with lines at its own heights (an address strip beside the table): the blocks one after the other, so no line is made of two. A table's columns share their heights and stay rows. */
function sideBySide<T extends Placed>(items: readonly T[]): T[][] {
  if (items.length < 12 || items.length > 4000) return [[...items]];
  let best: { from: number; to: number; x: number; score: number } | null = null;
  for (const x of [...new Set(items.map((i) => Math.round(i.x)))].slice(0, 80)) {
    let from = 0;
    for (let k = 0; k <= items.length; k++) {
      const it = items[k];
      if (it && !(it.x < x - 2 && it.x + it.w > x - 6)) continue;
      const band = items.slice(from, k), left = band.filter((i) => i.x < x - 2), right = band.filter((i) => i.x >= x - 2);
      const heights = (a: readonly T[]) => a.filter((i, n) => !n || a[n - 1]!.y - i.y > i.h * 0.4);
      const l = heights(left), r = heights(right);
      if (l.length >= 6 && r.length >= 6) {
        // Both ways: a column of amounts is short beside the text, and yet each of its lines stands beside one. Three such lines in a row are a table.
        const beside = (a: readonly T[], b: readonly T[]) => a.map((i) => b.some((o) => Math.abs(o.y - i.y) < 0.7));
        const a = beside(l, r), b = beside(r, l), share = (x: boolean[]) => x.filter(Boolean).length / x.length, level = Math.max(share(a), share(b)), score = band.length * (1 - level);
        if ([a, b].some((x) => x.some((_, n) => x[n] && x[n + 1] && x[n + 2]))) { from = k + 1; continue; }
        if (level < 0.4 && (!best || score > best.score)) best = { from, to: k, x, score };
      }
      from = k + 1;
    }
  }
  if (!best) return [[...items]];
  const { from, to, x } = best, band = items.slice(from, to);
  return [items.slice(0, from), band.filter((i) => i.x < x - 2), band.filter((i) => i.x >= x - 2), items.slice(to)].filter((p) => p.length);
}

interface Cell { x: number; y: number; h: number; s: string }
const REGISTRATION = /^\s*(kvk|k\.v\.k|kamer van koophandel|btw|b\.t\.w|vat\b|iban)/i;
/** The seller of a letterhead beside the reader's own address: the top of the column that holds the registration numbers. */
function sellerInColumn(cells: readonly Cell[]): string {
  const at = cells.findIndex((c) => REGISTRATION.test(c.s) && /\d{6}/.test(c.s.replace(/\s/g, "")) && !/\b(uw|klant|your|customer)\b/i.test(c.s));
  if (at < 0) return "";
  let top = cells[at]!;
  const from = top;
  for (const c of cells.slice(0, at).reverse()) if (Math.abs(c.x - from.x) <= 3 && c.y > top.y && c.y - top.y <= Math.max(top.h, c.h) * 3.2) top = c;
  return top !== from && /\p{L}{3}/u.test(top.s) && !REGISTRATION.test(top.s) && !/^(aan|bill to|to|factuur|invoice)\b/i.test(top.s) && !/\d{4}|:$/.test(top.s) ? top.s.trim() : "";
}

/** Every other sentence of the file, and every other account: a payment's instruction, a line's note, a footer. The two parties' own fields and a file inside it are no sentences. */
function alsoSaid(root: Element, written: string): string[] {
  const bare = (s: string) => s.replace(/\s+/g, "").toLowerCase(), had = bare(written), out = new Set<string>();
  const walk = (e: Element) => {
    if (/Party$|^Podmiot|BinaryObject$|^Nagl/.test(e.local)) return;
    const t = e.text.trim();
    if (t && !e.children.length && !had.includes(bare(t)) && (t.split(/\s+/).filter((w) => /\p{L}{2}/u.test(w)).length >= 3 || accountsIn([`IBAN ${t}`]).length > 0)) for (const l of t.split(/[\r\n]+/)) if (l.trim()) out.add(l.trim());
    e.children.forEach(walk);
  };
  root.children.forEach(walk);
  return [...out];
}

function readXml(bytes: Uint8Array, { receiveStructured, parseXmlStrict, PeppolRefused }: XmlReader): Paper {
  let r: ReturnType<XmlReader["receiveStructured"]>;
  try { r = receiveStructured(bytes); } catch (e) { throw new Refused(e instanceof PeppolRefused ? "xml_refused" : "broken"); }
  const inv = r.invoice;
  // What was paid before, on its own line above the total: without it the paper would not add up.
  const paidBefore = /^-?\d/.test(inv.totals.prepaid) && Number(inv.totals.prepaid) ? `Paid before ${inv.currency} ${Number(inv.totals.prepaid).toFixed(2)}` : "";
  const also = alsoSaid(parseXmlStrict(bytes), r.text), lines = tidy([...r.text.split("\n").flatMap((l) => (paidBefore && l.startsWith("Total due ") ? [paidBefore, l] : [l])), ...(also.length ? ["", ...also] : [])]), f = factsOf(lines);
  // A date may carry its time zone ("2026-12-01Z"): the day is what counts.
  const day = (d: string) => /^\d{4}-\d{2}-\d{2}(?=$|Z|[+-]\d{2}:|T)/.exec(d)?.[0] ?? "";
  const at = (needle: string) => lines.findIndex((l) => l.replace(/\s/g, "").includes(needle.replace(/\s/g, "")));
  // What stands in the payment field is the account to pay to, whatever it looks like; one without an IBAN's form is a country's own number.
  const paid = [...new Set(inv.payments.map((p) => p.account.toUpperCase().replace(/^\s*IBAN[\s:]*/, "").replace(/^(?=[A-Z]{2}[\s.-]?\d{2})[A-Z0-9\s.-]+$/, (a) => a.replace(/[\s.-]/g, ""))).filter(Boolean))], ibans = paid.filter((a) => /^[A-Z]{2}\d{2}/.test(a));
  const accounts: AccountOn[] = ibans.map((iban) => ({ iban: iban.slice(0, 40), ok: ibanValid(iban), line: at(iban) }));
  // The file's own fields are exact: they win over what the words read as.
  return { kind: "xml", lines, hidden: [], pages: 1, layered: false, facts: {
    ...f, second: undefined, supplier: inv.seller.name || inv.seller.tradingName || f.supplier, invoiceNo: inv.id, date: day(inv.issueDate), due: day(inv.dueDate), ...(inv.kind === "credit_note" ? { credit: true } : {}), currency: inv.currency,
    subtotal: r.reading.subtotal, tax: r.reading.tax, total: r.reading.total, // The Polish form has the bank's name there, not the holder's.
    holder: r.format === "ksef-fa2" ? "" : inv.payments.find((p) => p.accountName)?.accountName || inv.payee?.name || "",
    accounts: [...accounts, ...f.accounts.filter((a) => !ibans.includes(a.iban))], domestic: f.domestic || paid.length > ibans.length,
    vat: inv.seller.vatId ? [{ ...vatId(inv.seller.vatId), line: at(inv.seller.vatId), customer: false }] : f.vat,
  } };
}
