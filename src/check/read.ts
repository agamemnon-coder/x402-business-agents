// The free invoice check: from a file's bytes to its lines. The file is hostile until read: its size, its pages, its
// unpacked size and its text are bounded here, and the page bounds the time (it stops the worker). Nothing in it is
// run: no script, no form, no link, no attachment of a PDF is looked at, and an XML file may hold no DTD and no entity
// (src/ap/xmlStrict.ts). Whatever goes wrong ends in one of Refusal's words, never in the file's own.
import { scanPdfText, type PdfLib } from "../ap/pdfHidden.js";
import { PeppolRefused, looksLikeXml, type PeppolResult } from "../ap/peppol.js";
import { receiveStructured } from "../ap/structured.js";
import { factsOf, type Facts } from "./facts.js";
import { vatId } from "./ids.js";
import { TooBig, checkBudget } from "./pdfBudget.js";

export const LIMITS = { bytes: 10 * 1024 * 1024, pages: 20, unpacked: 48 * 1024 * 1024, chars: 120_000, lines: 1500, imagePixels: 50_000_000 } as const;
/** Why a file gives nothing to check. The page has a calm sentence for each. */
export type Refusal = "too_large" | "too_many_pages" | "too_big_inside" | "locked" | "broken" | "not_an_invoice_file" | "photo" | "empty" | "scan" | "too_much_text" | "xml_refused" | "too_slow";
export class Refused extends Error { constructor(readonly why: Refusal) { super(why); } }

export interface Paper { kind: "pdf" | "xml" | "typed"; lines: string[]; facts: Facts; hidden: { text: string }[]; pages: number; /** The page is a picture with a text layer: what was read may not be what is seen. */ layered: boolean }

/** What this file uses of pdf.js (the site's own copy, /assets/pdfjs.mjs). */
export interface PdfJs { getDocument(o: Record<string, unknown>): { promise: Promise<PdfDoc>; destroy(): Promise<void> }; OPS: Record<string, number> }
interface PdfItem { str?: string; hasEOL?: boolean; transform: number[]; width: number; height: number }
interface PdfDoc { numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: PdfItem[] }> }> }

const starts = (b: Uint8Array, ...head: number[]) => head.every((x, i) => b[i] === x);
function isPdf(b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(b.length - 5, 1024); i++) if (starts(b.subarray(i), 0x25, 0x50, 0x44, 0x46, 0x2d)) return true;
  return false;
}
const isPhoto = (b: Uint8Array) => starts(b, 0xff, 0xd8, 0xff) || starts(b, 0x89, 0x50, 0x4e, 0x47) || starts(b, 0x47, 0x49, 0x46) || (starts(b, 0x52, 0x49, 0x46, 0x46) && starts(b.subarray(8), 0x57, 0x45, 0x42, 0x50)) || (starts(b.subarray(4), 0x66, 0x74, 0x79, 0x70) && /hei|avif|mif/.test(String.fromCharCode(...b.subarray(8, 12))));

export async function readFile(bytes: Uint8Array, pdfjs: () => Promise<PdfJs>): Promise<Paper> {
  if (bytes.length === 0) throw new Refused("empty");
  if (bytes.length > LIMITS.bytes) throw new Refused("too_large");
  if (looksLikeXml(bytes)) return readXml(bytes);
  if (isPhoto(bytes)) throw new Refused("photo");
  if (!isPdf(bytes)) throw new Refused("not_an_invoice_file");
  try { await checkBudget(bytes, LIMITS.unpacked); } catch (e) { throw new Refused(e instanceof TooBig ? "too_big_inside" : "broken"); }
  return readPdf(bytes, await pdfjs());
}

const tidy = (lines: string[]) => {
  const out = lines.map((l) => l.replace(/[\p{Cc}]/gu, " ").replace(/ {3,}/g, "  ").trimEnd()).filter((l, i, a) => l.trim() || (i > 0 && a[i - 1]!.trim()));
  while (out.length && !out.at(-1)!.trim()) out.pop();
  if (out.length > LIMITS.lines || out.reduce((s, l) => s + l.length, 0) > LIMITS.chars) throw new Refused("too_much_text");
  return out;
};

async function readPdf(bytes: Uint8Array, lib: PdfJs): Promise<Paper> {
  // No eval, no fonts of the file loaded, no address to fetch anything from.
  const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, enableXfa: false, maxImageSize: LIMITS.imagePixels, verbosity: 0 });
  try {
    let doc: PdfDoc;
    try { doc = await task.promise; } catch (e) { throw new Refused((e as { name?: string } | null)?.name === "PasswordException" ? "locked" : "broken"); }
    if (doc.numPages > LIMITS.pages) throw new Refused("too_many_pages");
    let scan: Awaited<ReturnType<typeof scanPdfText>>, rows: string[], seller = "";
    try {
      scan = await scanPdfText({ getResolvedPDFJS: async () => lib, extractText: plainText } as unknown as PdfLib, doc);
      ({ rows, seller } = await rowsOf(doc, scan.hidden));
    } catch { throw new Refused("broken"); }
    if (scan.text.length > LIMITS.chars * 2) throw new Refused("too_much_text");
    const squeeze = (s: string) => s.replace(/\s+/g, "");
    // A hidden run that could not be taken out of the rows (split in the file otherwise than drawn): then the text the
    // product's own walk left without it, in the file's order.
    const left = squeeze(rows.join("\n"));
    const lines = tidy(scan.hidden.some((h) => squeeze(h.text).length > 3 && left.includes(squeeze(h.text)) && !squeeze(scan.text).includes(squeeze(h.text))) ? scan.text.split("\n") : rows);
    if (squeeze(lines.join("")).length < 20) throw new Refused("scan");
    return { kind: "pdf", lines, facts: factsOf(lines, scan.text, seller), hidden: scan.hidden, pages: doc.numPages, layered: scan.layered };
  } finally { await task.destroy().catch(() => {}); }
}

/** unpdf's extractText for scanPdfText: every page's text in the file's order. */
async function plainText(pdf: unknown): Promise<{ text: string; totalPages: number }> {
  const doc = pdf as PdfDoc, pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) pages.push((await (await doc.getPage(p)).getTextContent()).items.filter((i) => i.str != null).map((i) => i.str + (i.hasEOL ? "\n" : "")).join(""));
  return { text: pages.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n"), totalPages: doc.numPages };
}

/** The pages as rows, as a person reads them: what stands on one height is one line, left to right, columns two spaces apart. */
async function rowsOf(doc: PdfDoc, hidden: readonly { page: number; text: string }[]): Promise<{ rows: string[]; seller: string }> {
  let seller = "";
  const squeeze = (s: string) => s.replace(/\s+/g, "");
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const unseen = new Set(hidden.filter((h) => h.page === p).map((h) => squeeze(h.text)));
    const items = (await (await doc.getPage(p)).getTextContent()).items.filter((i) => i.str && i.str.trim() && !unseen.has(squeeze(i.str)))
      .map((i) => ({ s: i.str!, x: i.transform[4] ?? 0, y: i.transform[5] ?? 0, w: i.width, h: Math.abs(i.transform[3] ?? 0) || i.height || 10 }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; h: number; items: typeof items }[] = [];
    for (const it of items) {
      const row = rows.at(-1);
      if (row && Math.abs(row.y - it.y) <= Math.min(row.h, it.h) * 0.4) row.items.push(it);
      else rows.push({ y: it.y, h: it.h, items: [it] });
    }
    const cells: Cell[] = [];
    rows.forEach((row, k) => {
      if (k && rows[k - 1]!.y - row.y > row.h * 2.2) out.push("");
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
  return { rows: out, seller };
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

function readXml(bytes: Uint8Array): Paper {
  let r: PeppolResult;
  try { r = receiveStructured(bytes); } catch (e) { throw new Refused(e instanceof PeppolRefused ? "xml_refused" : "broken"); }
  const inv = r.invoice, f = factsOf(r.text.split("\n"));
  const lines = tidy(r.text.split("\n"));
  const at = (needle: string) => lines.findIndex((l) => l.replace(/\s/g, "").includes(needle.replace(/\s/g, "")));
  // The file's own fields are exact: they win over what the words read as.
  return { kind: "xml", lines, hidden: [], pages: 1, layered: false, facts: {
    ...f, supplier: inv.seller.name || inv.seller.tradingName || f.supplier, invoiceNo: inv.id, date: inv.issueDate, due: inv.dueDate, currency: inv.currency,
    subtotal: r.reading.subtotal, tax: r.reading.tax, total: r.reading.total, holder: inv.payments.find((p) => p.accountName)?.accountName ?? "",
    vat: inv.seller.vatId ? [{ ...vatId(inv.seller.vatId), line: at(inv.seller.vatId), customer: false }] : f.vat,
  } };
}
