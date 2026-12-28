// Payables: the text layer of a PDF (library unpdf, pinned). A scan has none: it is read from its pages (src/ap/scan.ts).
//
// A PDF is untrusted input, so it is never read on the main thread (red team round 2: a 612 KB PDF kept pdf.js busy and
// stopped the whole process, and a timer cannot interrupt a busy thread). First its compressed streams are inflated
// against a budget, so a deflate bomb is refused before the PDF library sees it; then a worker thread with a memory
// limit reads it, and is terminated when it takes longer than the time allowed. The next PDF gets a fresh worker.

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { constants, inflateSync } from "node:zlib";
import { ledgerKey } from "../db/sameLedger.js";
import { HIDDEN_SCAN_SOURCE, type HiddenText, type PdfBeside } from "./pdfHidden.js";
import { cutLines } from "./eInvoiceText.js";
import { pastBounds } from "./textBounds.js";
import { fewMarks } from "../lib/marks.js";
import { LONGEST_DICT, MOST_STREAMS, streamAt } from "../lib/pdfStreams.js";

export const isPdf = (bytes: Uint8Array) => bytes.length > 4 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";

/** The most pages read from one PDF; an invoice has a few. */
export const PDF_MAX_PAGES = 200;
/** The longest a PDF may take to read; the worker reading it is then terminated. */
export const PDF_MAX_MS = 10_000;
/**
 * With a host's own reader: the most PDFs read at once in this process, whatever companies they are of. Together they
 * never decode to more than PDF_MAX_DECODED_BYTES: a Worker's isolate has 128 MB for every company in it.
 */
export const PDF_READS_AT_ONCE = 4;
/** The most bytes a PDF's compressed streams may decode to, all together (a few pages of a scan fit). */
export const PDF_MAX_DECODED_BYTES = 64 * 1024 * 1024;
/** The most of it that may be a page's own words and lines: far more than the longest text that is read (./textBounds.ts), and what costs the time. */
export const PDF_MAX_DRAWN_BYTES = 6 * 1024 * 1024;
/** The reading worker's heap limit. Decoded streams live outside the heap: PDF_MAX_DECODED_BYTES bounds those. */
export const PDF_WORKER_HEAP_MB = 256;

export interface PdfTextOptions {
  timeoutMs?: number;
  maxDecodedBytes?: number;
  /** The ledger of the company whose PDF this is: with a host's own reader, one PDF at a time per ledger. */
  ledger?: object;
  /** Also what the file holds beside its pages' text (src/ap/pdfHidden.ts besidePdfText): only for who is named in it. */
  beside?: boolean;
}

const mb = (n: number) => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`;

/**
 * Every stream's raw bytes, where they stand, its dictionary, and the filters that names, in order; `odd`: a filter it does
 * not name itself (28 Dec 2026: "/Filter 9 0 R", or a name of no filter), which a reader looks up and nothing here follows.
 */
interface Stream { data: Buffer; from: number; to: number; dict: string; id: string; filters: string[]; odd: boolean }
const FILTERS = /^(?:FlateDecode|Fl|ASCIIHexDecode|AHx|ASCII85Decode|A85|LZWDecode|LZW|RunLengthDecode|RL|DCTDecode|DCT|JPXDecode|CCITTFaxDecode|CCF|JBIG2Decode|Crypt)$/;
/** A text of a PDF with its comments out and each name in plain letters ("/Fl#61te" is "/Flate"). */
const plainNames = (t: string): string => t.replace(/%[^\r\n]*/g, " ").replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
function streams(buf: Buffer): Stream[] {
  const out: Stream[] = [];
  let e = 0, object = -1, same = 0;
  for (let i = buf.indexOf("stream", 0, "latin1"); i !== -1; i = buf.indexOf("stream", i + 6, "latin1")) {
    // The word can stand in a text before the stream it hides: each one is looked at, also inside what another one began.
    const at = streamAt(buf, i);
    if (!at) continue;
    const s = at.start;
    if (e < s) e = buf.indexOf("endstream", s, "latin1");
    if (e === -1) break;
    if (out.length >= MOST_STREAMS) throw new Error(`the PDF has more than ${MOST_STREAMS} streams; it was not read`);
    // The stream's dictionary: from its object's start ("obj") to the stream keyword.
    const from = Math.max(0, i - LONGEST_DICT, buf.lastIndexOf("obj", i, "latin1")), said = plainNames(buf.toString("latin1", from, i));
    // One object holds one stream; a few by chance.
    same = from === object ? same + 1 : 0; object = from;
    if (same > 8) throw new Error("the PDF has many streams in one object; it was not read");
    const written = [...said.matchAll(/\/F(?:ilter)?(?=[\s[/\d])\s*(\[[^\]]*\]?|\/[^\s<>[\](){}/%]*|\d+\s+\d+\s+R)/g)].map((m) => m[1]!), filters = written.flatMap((w) => [...w.matchAll(/\/([^\s<>[\](){}/%]+)/g)].map((m) => m[1]!));
    const id = /(\d+)\s+\d+\s*$/.exec(buf.toString("latin1", Math.max(0, from - 24), from))?.[1] ?? "";
    // Its own length, where it says one past the first "endstream": that word may stand in its data.
    const length = Number(/\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(said)?.[1] ?? 0), to = s + length <= buf.length ? Math.max(e, s + length) : e;
    out.push({ data: buf.subarray(s, to), from: s, to: e, dict: said, id, filters, odd: written.some((w) => /\d\s+R/.test(w)) || filters.some((f) => !FILTERS.test(f)) });
  }
  return out;
}

/** A zlib header (what pdf.js's FlateDecode reads). */
const looksZlib = (b: Buffer) => b.length >= 2 && (b[0]! & 0x0f) === 8 && ((b[0]! << 8) | b[1]!) % 31 === 0;

const tooLong = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError;

const FLATE = new Set(["FlateDecode", "Fl"]);
const HEX = new Set(["ASCIIHexDecode", "AHx"]);
const A85 = new Set(["ASCII85Decode", "A85"]);
/** Filters that expand data a lot and that an invoice never needs: refused, so their output cannot be counted wrong. */
const EXPANDING = new Set(["LZWDecode", "LZW", "RunLengthDecode", "RL"]);

const fromHex = (b: Buffer): Buffer => {
  const t = b.toString("latin1").replace(/>.*$/s, "").replace(/[^0-9A-Fa-f]/g, "");
  return Buffer.from(t.length % 2 ? `${t}0` : t, "hex");
};
const fromA85 = (b: Buffer): Buffer => {
  const t = b.toString("latin1").replace(/^\s*<~/, "").replace(/~>.*$/s, "").replace(/\s+/g, "");
  const out: number[] = [];
  let group: number[] = [];
  const flush = (n: number) => { let v = 0; for (const c of group) v = v * 85 + c; for (let k = group.length; k < 5; k++) v = v * 85 + 84; for (let k = 3; k >= 4 - n; k--) out.push((v >>> (8 * k)) & 0xff); };
  for (const ch of t) {
    if (ch === "z" && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) continue;
    group.push(c);
    if (group.length === 5) { flush(4); group = []; }
  }
  if (group.length) flush(group.length - 1);
  return Buffer.from(out);
};

/**
 * Throws when the PDF's compressed streams (and deflate inside deflate) decode to more than `max` bytes together. A
 * stream's whole filter chain is followed (red team round 4: Flate behind ASCIIHex counted as nothing, and decoded to
 * gigabytes in the reader): ASCIIHex and ASCII85 are decoded here, LZW and RunLength are refused. A stream that is
 * not deflate, or is damaged, is left for the reader; a stream cut short counts what it gives. Returns what they decode to.
 */
export function checkDecodedSize(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): number {
  let left = max, drawn = 0;
  const tooBig = () => new Error(`the PDF's compressed streams decoded would be more than ${mb(max)} (a compression bomb?); it was not read`);
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const st of streams(raw)) {
    if (st.filters.some((f) => EXPANDING.has(f))) throw new Error(`the PDF uses the ${st.filters.find((f) => EXPANDING.has(f))} filter, which an invoice never needs; it was not read`);
    if (st.odd) throw new Error("the PDF names a stream's filter in a way that cannot be followed; it was not read");
    let data = st.data;
    // The text encodings before the deflate: decoded here, counted, and their output checked like any stream.
    for (const f of st.filters) {
      if (FLATE.has(f)) break;
      if (HEX.has(f)) data = fromHex(data);
      else if (A85.has(f)) data = fromA85(data);
      else break;
      left -= data.length;
      if (left < 0) throw tooBig();
    }
    for (let depth = 0; depth < 4 && looksZlib(data); depth++) {
      let out: Buffer;
      try {
        // Cut short where the word "endstream" stands: a reader that knows its length reads on, so what follows counts too.
        const most = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left + 1) };
        out = inflateSync(data, most);
        if (data === st.data && st.to + 9 < raw.length) try { const on = inflateSync(raw.subarray(st.from), most); if (on.length > out.length) out = on; } catch (e) { if (tooLong(e)) throw e; }
      } catch (e) {
        if (tooLong(e)) throw tooBig();
        break;
      }
      left -= out.length;
      if (left < 0) throw tooBig();
      // By what stands in it, not by what the file calls it: words are shown with these.
      if (/\sBT\s/.test(out.toString("latin1", 0, Math.min(out.length, 100_000))) || (out.length > 1_000_000 && out.includes("BT") && /(?:^|\s)BT\s[\s\S]{0,2000}?(?:Tj|TJ|'|")/.test(out.toString("latin1")))) drawn += out.length;
      if (drawn > PDF_MAX_DRAWN_BYTES) throw new Error(`the PDF's pages hold more than ${mb(PDF_MAX_DRAWN_BYTES)} of words and lines, far more than an invoice; it was not read`);
      data = out;
    }
  }
  return max - left;
}

/**
 * Whether a PDF holds another file (the XML of a Factur-X invoice, any attachment), read from its own objects: the PDF
 * library lists only those in one of the places a file can be tied to. Null when nobody can say: a locked PDF keeps its
 * objects encrypted. Call it after pdfText, which keeps to the decode budget.
 */
export function carriesFile(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): boolean | null {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // A name may be written with its letters as #xx.
  const says = (b: Buffer, what: RegExp) => what.test(b.toString("latin1").replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  const FILE = /\/EF\s*(?:<<|\d+\s+\d+\s+R)|\/EmbeddedFiles?\b/, LOCKED = /\/Encrypt\s*(?:<<|\d+\s+\d+\s+R)/;
  if (says(raw, FILE)) return true;
  let left = max;
  for (const st of streams(raw)) {
    let data = st.data;
    for (const f of st.filters) { if (HEX.has(f)) data = fromHex(data); else if (A85.has(f)) data = fromA85(data); else break; }
    if (data !== st.data && says(data, FILE)) return true;
    if (!looksZlib(data)) continue;
    try {
      const out = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) });
      left -= out.length;
      if (says(out, FILE)) return true;
    } catch { return null; }
  }
  return says(raw, LOCKED) ? null : false;
}

/** The largest picture that is opened, in points: a page of A4 at 300 to the inch has 8.7 million. A larger one is left out by the reader. */
export const PDF_MAX_PICTURE = 16_000_000;
/**
 * Whether the PDF says something about its drawing that a viewer follows and our reader does not, read from the file's own
 * objects (28 Dec 2026): ink that is none ("/Separation /None": nothing is printed, the reader made it black), a transfer
 * function (every colour turned into another), or a picture too large to open here. The page can then show another amount than
 * the text says, so nobody checked it and a person looks. Names that only happen to be the same are left alone: a table row
 * (/S /TR), a print setting, the ends of a line.
 */
export function drawsUnseen(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): boolean {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), objects = new Map<string, PdfDict | string>(), parts: { text: string; packed: boolean }[] = [];
  let left = max, from = 0, rest = "";
  try {
    for (const st of streams(raw)) {
      rest += raw.toString("latin1", from, st.from); from = Math.max(from, st.to);
      // Only a part with a table of objects in it holds objects.
      if (!/\/First\b/.test(st.dict)) continue;
      let data = st.data;
      for (const f of st.filters) { if (HEX.has(f)) data = fromHex(data); else if (A85.has(f)) data = fromA85(data); else break; }
      if (looksZlib(data)) { data = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) }); left -= data.length; }
      parts.push({ text: data.toString("latin1"), packed: true });
    }
    parts.push({ text: rest + raw.toString("latin1", from), packed: false });
    if (parts.some((p) => /\/None(?![^\s<>[\](){}/%])/.test(plainNames(p.text).replace(/\/(?:PrintScaling|LE|LL|S|Duplex)\s*(?:\[\s*)?(?:\/\w+\s*)?\/None(?![^\s<>[\](){}/%])/g, " ")))) return true;
    const name = (v: string | PdfDict | undefined): boolean => typeof v === "string" && v[0] === "/", whole = (v: (string | PdfDict)[] | undefined): number => (v?.length === 1 && /^\+?\d+(?:\.0*)?$/.test(String(v[0])) ? Number(v[0]) : NaN);
    return parts.flatMap((p) => dicts(p.text.replace(/%[^\r\n]*/g, " "), objects, p.packed)).some((d) =>
      [d["/TR"], d["/TR2"]].some((v) => v?.length && !v.every(name))
      || (d["/Subtype"]?.[0] === "/Image" && !(whole(d["/Width"] ?? d["/W"]) * whole(d["/Height"] ?? d["/H"]) <= PDF_MAX_PICTURE)));
  } catch { return true; }
}

/** A dictionary of the PDF: its keys, each with what follows it (a name, a reference, a dictionary, a list). */
interface PdfDict { [key: string]: (string | PdfDict)[] }
/** Every dictionary written in this text, those inside others too, and by its number each object that is one, or a name. */
function dicts(text: string, objects: Map<string, PdfDict | string>, packed: boolean): PdfDict[] {
  const all: PdfDict[] = [], open: { dict: PdfDict; key: string; list: number }[] = [];
  // A packed part starts with its objects' numbers and places; elsewhere each object says its own ("7 0 obj").
  const head = packed ? /^[\d\s]*/.exec(text)![0] : "", nums = head.trim().split(/\s+/), starts = new Map<number, string>();
  for (let i = 0; packed && i + 1 < nums.length; i += 2) starts.set(Number(nums[i + 1]), nums[i]!);
  let id = "", before: string[] = [];
  const put = (v: string | PdfDict): void => {
    const top = open.at(-1);
    if (top) { if (top.key) top.dict[top.key]!.push(v); } else if (id && !objects.has(id)) objects.set(id, v);
  };
  for (const m of text.slice(head.length).matchAll(/<<|>>|[[\]]|\/[^\s<>[\](){}/%]*|<[0-9A-Fa-f\s]*>?|\((?:\\[\s\S]|[^\\()])*\)?|[^\s<>[\](){}/%]+/g)) {
    const t = m[0], at = starts.get(m.index);
    if (at !== undefined) { id = at; open.length = 0; }
    if (t === "obj") { id = before[0] ?? ""; open.length = 0; objects.delete(id); }
    else if (t === "<<") { const dict: PdfDict = Object.create(null) as PdfDict; all.push(dict); put(dict); open.push({ dict, key: "", list: 0 }); }
    else if (t === ">>") open.pop();
    else if (t === "[" || t === "]") { const top = open.at(-1); if (top) top.list += t === "[" ? 1 : -1; }
    else if (t[0] === "/") {
      const name = t.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), top = open.at(-1);
      // After a key comes its value, which may be a name too, or a list of them.
      if (top && top.list <= 0 && (!top.key || top.dict[top.key]!.length)) { top.key = name; top.dict[name] = []; } else put(name);
    } else if (open.length) put(t);
    before = [before.at(-1) ?? "", t];
  }
  return all;
}

/**
 * Whether a font in the PDF does not say which letters it shows, read from the file's own objects as carriesFile: no
 * table from its numbers to letters (ToUnicode; an empty one is none), and nothing in its encoding that says it. The page
 * looks right and the text comes out as signs without a meaning, or as ordinary letters that are the wrong ones, which
 * nobody can tell from the text. A table that is there and says something untrue is not seen.
 */
export function lettersUnknown(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): boolean {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), objects = new Map<string, PdfDict | string>(), tables = new Set<string>(), fonts: PdfDict[] = [];
  let left = max, from = 0, rest = "";
  const opened = (st: Stream): string => {
    let data = st.data;
    for (const f of st.filters) { if (HEX.has(f)) data = fromHex(data); else if (A85.has(f)) data = fromA85(data); else break; }
    if (looksZlib(data)) { data = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) }); left -= data.length; }
    return data.toString("latin1");
  };
  const packed: Stream[] = [];
  try {
    for (const st of streams(raw)) {
      rest += raw.toString("latin1", from, st.from); from = Math.max(from, st.to);
      if (/\/ObjStm\b/.test(st.dict)) packed.push(st);
      // Only a letter table has no other use for these words; a page's content is not looked at.
      else if (st.id && !/\/(?:Subtype|Type|Length1)\b/.test(st.dict.replace(/\/Type\s*\/CMap\b/, "")) && /\bbegin(?:bf|cid)(?:char|range)\s*</.test(opened(st))) tables.add(st.id); else tables.delete(st.id);
    }
    fonts.push(...dicts(rest + raw.toString("latin1", from), objects, false));
    for (const st of packed) fonts.push(...dicts(opened(st), objects, true));
  } catch { return true; }
  const plain = (v: (string | PdfDict)[] | undefined): string | PdfDict | undefined => (typeof v?.[0] === "string" && /^\d+$/.test(v[0]) ? objects.get(v[0]) : v?.[0]);
  // A letter's name says which one it is ("a", "eacute", "uni00E9"); one with a number, or a variant of its own, does not.
  const nameless = (n: string): boolean => n !== "/.notdef" && (/\./.test(n) || (/\d/.test(n) && !/^\/(?:uni[0-9A-F]{4}|u[0-9A-F]{4,6}|afii\d+)/.test(n)));
  return fonts.some((f) => {
    const kind = f["/Subtype"]?.[0];
    if (kind !== "/Type0" && kind !== "/TrueType" && kind !== "/Type1" && kind !== "/MMType1" && kind !== "/Type3") return false;
    // Signs, not letters: the dot before a line, a tick. No name is written in them.
    if (/Symbol|Dingbats|Wingdings|Webdings/i.test(String(f["/BaseFont"]?.[0]))) return false;
    if (typeof f["/ToUnicode"]?.[0] === "string" && tables.has(f["/ToUnicode"][0])) return false;
    if (kind === "/Type0") return true;
    const says = plain(f["/Encoding"]), named = typeof says === "object" ? says["/Differences"] ?? [] : [];
    if (named.some((n) => typeof n === "string" && n[0] === "/" && nameless(n))) return true;
    // Without an encoding: the standard fonts have one of their own; one with a description of its own keeps it to itself.
    return !(typeof says === "string" || named.length || (typeof says === "object" && says["/BaseEncoding"])) && (kind === "/Type3" || f["/FontDescriptor"] !== undefined);
  });
}

// The worker's code, as plain JavaScript (it runs outside any TypeScript loader): it imports unpdf by its file URL.
const WORKER = `(async () => {
  ${HIDDEN_SCAN_SOURCE}
  const { parentPort, workerData } = await import("node:worker_threads");
  const lib = await import(workerData.unpdf);
  parentPort.on("message", async (m) => {
    try {
      const pdf = await lib.getDocumentProxy(new Uint8Array(m.bytes), { maxImageSize: ${PDF_MAX_PICTURE} });
      try {
        if (pdf.numPages > m.maxPages) throw new Error("the PDF has " + pdf.numPages + " pages, more than the " + m.maxPages + " read");
        const { text, totalPages, hidden, layered, scanned, whole } = await scanPdfText(lib, pdf);
        const beside = m.beside ? await besidePdfText(lib, pdf) : undefined;
        parentPort.postMessage({ id: m.id, ok: true, text: String(text).split("\\u0000").join("").trim(), pages: totalPages, hidden, layered, unchecked: !scanned, whole: whole && whole.split("\\u0000").join("").trim(), beside });
      } finally {
        await pdf.cleanup?.();
        await pdf.destroy?.();
      }
    } catch (e) {
      parentPort.postMessage({ id: m.id, ok: false, error: String((e && e.message) || e).slice(0, 300) });
    }
  });
})();`;

// Worked out when the first worker thread starts, not when this module loads: a runtime without a module path (a
// Cloudflare Worker's bundle has no import.meta.url) can then still load this file, and reads through usePdfReader().
let unpdfUrl: string | null = null;
const UNPDF = (): string => (unpdfUrl ??= pathToFileURL(createRequire(import.meta.url).resolve("unpdf").replace(/index\.cjs$/, "index.mjs")).href);

/** Reads one PDF's text: what the worker thread does here, and what a runtime without worker threads supplies. */
/** What a PDF's text layer gives: its text as a person sees it, text hidden on a page (named, left out), and whether a
 *  page is a picture with its text in an invisible layer under it (src/ap/pdfHidden.ts). */
/** `unchecked`: the walk for text a person does not see could not follow this PDF (src/ap/pdfHidden.ts), or a line of it was too long to read as one. */
/** `whole`: only where words were cut off, the text with them in it; it is never read as the invoice (src/ap/cutOff.ts). */
/** `past`: its text is past the bounds of what the checks read (src/ap/textBounds.ts), measured before a long line was given in shorter ones: held for a person, not read. */
/** `beside`: what the file holds beside its pages' text, only when asked for (src/ap/pdfHidden.ts besidePdfText); a reader that cannot say leaves it out. */
export interface PdfRead { text: string; pages: number; hidden?: HiddenText[]; layered?: true; unchecked?: true; whole?: string; past?: string; beside?: PdfBeside }
export type PdfReader = (bytes: Uint8Array, maxPages: number, beside?: boolean) => Promise<PdfRead>;
/** The host's reader did not get to this PDF (no place in time, or with `timedOut` its time ran out): nothing is known against the file, so it may be read again. */
export class PdfNotRead extends Error {
  constructor(message: string, readonly timedOut: boolean) { super(message); }
}

let reader: PdfReader | null = null;
let readerMs = PDF_MAX_MS;
/**
 * A runtime without worker threads (the engine in a Durable Object) sets its own reader once at start
 * (src/ap/pdfTextInline.ts); null puts the worker thread back. The decode budget is checked first either way. A read
 * is waited for at most `maxMs`, and keeps its place among PDF_READS_AT_ONCE no longer; what bounds its CPU time and
 * memory is that runtime's own limit on a request, not PDF_WORKER_HEAP_MB.
 */
export function usePdfReader(r: PdfReader | null, maxMs = PDF_MAX_MS): void { reader = r; readerMs = maxMs; places.clear(); }

/**
 * Purser OS (P06-022, docs/security/purser-os-hardening.md 1): an invoice's PDF is read only in the DisposableVM, never
 * in the process that reads invoices. The image carries the hardening tool; where it is, and no reader was installed
 * (src/ap/pdfTextPurserOs.ts purserOsPdfReader, through usePdfReader), pdfText refuses instead of parsing here.
 */
export const PURSER_OS_MARKER = "/usr/libexec/purser/purser-hardening";
const onPurserOsDefault = (): boolean => { try { return existsSync(PURSER_OS_MARKER); } catch { return false; } };
let onPurserOs: () => boolean = onPurserOsDefault;
/** Tests only: what counts as Purser OS (null puts the file check back). */
export function setPurserOsCheck(f: (() => boolean) | null): void { onPurserOs = f ?? onPurserOsDefault; }

type Reply = { id: number; ok: true; text: string; pages: number; hidden?: HiddenText[]; layered?: boolean; unchecked?: boolean; whole?: string; beside?: PdfBeside } | { id: number; ok: false; error: string };
let worker: Worker | null = null;
let pending: { id: number; owner: Worker; resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
let nextId = 1;
/** The worker thread (Node only) reads one PDF at a time: a later one waits for the earlier one, or its timeout. */
let threadQueue: Promise<unknown> = Promise.resolve();
/**
 * With a host's own reader several companies' engines share one isolate (Purser Cloud's Durable Objects): one PDF at a
 * time per ledger, as src/policy/payoutLock.ts, so a stuck PDF of one company (its object was reset in the middle) never
 * stops another's; and a few of all companies together (place, below). A read that names no ledger has no queue.
 */
const queues = new WeakMap<object, Promise<unknown>>();
/**
 * The host's reads under way, of every company. Plain records with an end, never a promise: one company must not wait on
 * another's promise, which never settles when the request that made it has ended. Each waiter looks again on its own
 * timer, and a place whose time is over is free, whether or not its reader ever comes back.
 */
const places = new Set<{ until: number; bytes: number }>();

/** Waits for a place, for at most three reads' time; past it the PDF is not read, and its invoice waits for a person. */
async function place(bytes: number): Promise<{ until: number; bytes: number }> {
  const waitMs = 3 * readerMs, giveUp = Date.now() + waitMs;
  for (;;) {
    const now = Date.now();
    let held = 0;
    for (const p of places) { if (p.until <= now) places.delete(p); else held += p.bytes; }
    if (!places.size || (places.size < PDF_READS_AT_ONCE && held + bytes <= PDF_MAX_DECODED_BYTES)) {
      const mine = { until: now + readerMs, bytes };
      places.add(mine);
      return mine;
    }
    if (now >= giveUp) throw new PdfNotRead(`other PDFs were being read for ${waitMs / 1000} s; this one was not read`, false);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** One PDF through the host's reader: in a place of its own, for at most its time. */
async function readByHost(read: PdfReader, bytes: Uint8Array, decoded: number, beside: boolean): Promise<PdfRead> {
  const mine = await place(decoded), ms = readerMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([beside ? read(bytes, PDF_MAX_PAGES, true) : read(bytes, PDF_MAX_PAGES), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PdfNotRead(`reading the PDF took longer than ${ms / 1000} s; it was given up`, true)), ms);
    })]);
  } finally {
    clearTimeout(timer);
    places.delete(mine);
  }
}

function spawn(): Worker {
  const w = new Worker(WORKER, { eval: true, workerData: { unpdf: UNPDF() }, resourceLimits: { maxOldGenerationSizeMb: PDF_WORKER_HEAP_MB, maxYoungGenerationSizeMb: 32 } });
  w.on("message", (r: Reply) => {
    if (pending?.owner === w && pending.id === r.id) { const p = pending; pending = null; p.resolve(r); }
  });
  const gone = (why: string) => {
    if (worker === w) worker = null;
    if (pending?.owner === w) { const p = pending; pending = null; p.reject(new Error(why)); }
  };
  w.on("error", (e) => gone(/memory/i.test(String((e as Error).message) + String((e as NodeJS.ErrnoException).code)) ? `reading the PDF needed more than ${PDF_WORKER_HEAP_MB} MB of memory` : `the PDF reader stopped: ${String((e as Error).message).slice(0, 120)}`));
  w.on("exit", () => gone("the PDF reader stopped"));
  // Unref'd last: adding a "message" listener refs the worker's port again, so an earlier unref kept a one-shot
  // command (npm run cloud -- mail) alive forever after its work was done (backend demo, 9 November).
  w.unref();
  return w;
}

async function readInWorker(bytes: Uint8Array, timeoutMs: number, beside: boolean): Promise<PdfRead> {
  const w = (worker ??= spawn());
  const id = nextId++;
  let timer: NodeJS.Timeout | undefined;
  try {
    const reply = await new Promise<Reply>((resolve, reject) => {
      pending = { id, owner: w, resolve, reject };
      // A ref'd timer: the process waits for this PDF even though the worker itself does not keep it alive.
      timer = setTimeout(() => {
        if (pending?.id === id) { pending = null; reject(new Error(`reading the PDF took longer than ${timeoutMs / 1000} s; it was stopped`)); }
        if (worker === w) worker = null;
        void w.terminate();
      }, timeoutMs);
      const copy = new Uint8Array(bytes); // the worker takes over this copy
      w.postMessage({ id, bytes: copy, maxPages: PDF_MAX_PAGES, beside }, [copy.buffer]);
    });
    if (!reply.ok) throw new Error(reply.error);
    return { text: reply.text, pages: reply.pages, ...(reply.hidden?.length ? { hidden: reply.hidden } : {}), ...(reply.layered ? { layered: true as const } : {}), ...(reply.unchecked ? { unchecked: true as const } : {}), ...(reply.whole ? { whole: reply.whole } : {}), ...(reply.beside ? { beside: reply.beside } : {}) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The PDF's text, pages joined. Throws, with the reason, when the file is not a PDF it can open, decodes to more than
 * the budget, has too many pages, needs too much memory or takes too long; the process itself is never stopped.
 */
export function pdfText(bytes: Uint8Array, opts: PdfTextOptions = {}): Promise<PdfRead> {
  const read = reader, ledger = opts.ledger && ledgerKey(opts.ledger);
  const before = read ? (ledger && queues.get(ledger)) ?? Promise.resolve() : threadQueue;
  const run = before.then(() => {
    const decoded = checkDecodedSize(bytes, opts.maxDecodedBytes ?? PDF_MAX_DECODED_BYTES);
    if (read) return readByHost(read, bytes, decoded, opts.beside === true);
    if (onPurserOs()) throw new Error("on Purser OS a PDF is read only in the DisposableVM, and no DisposableVM reader is installed in this process (src/ap/pdfTextPurserOs.ts); nothing was parsed");
    return readInWorker(bytes, opts.timeoutMs ?? PDF_MAX_MS, opts.beside === true);
  });
  const done = run.catch(() => undefined);
  if (!read) threadQueue = done;
  else if (ledger) queues.set(ledger, done);
  // 24 Dec 2026: a PDF of 2 KB can hold one line of 120,000 letters, and the checks look on from each word to the line's
  // end: minutes. It is read in shorter lines, and as a sentence may be cut in two, it is one nobody could check: a person signs. One
  // past the bounds of what the checks read (./textBounds.ts) is `past`: it is held, and nothing of it is read.
  return run.then((r0) => {
    const r = r0.unchecked || !r0.text || !drawsUnseen(bytes, opts.maxDecodedBytes) ? r0 : { ...r0, unchecked: true as const };
    const drawn = fewMarks(r.text), past = pastBounds(drawn), { text, longest } = cutLines(drawn);
    return { ...r, text, ...(past ? { past } : {}), ...(longest ? { unchecked: true as const } : {}), ...(r.hidden ? { hidden: r.hidden.map((h) => ({ ...h, text: fewMarks(h.text) })) } : {}) };
  });
}
