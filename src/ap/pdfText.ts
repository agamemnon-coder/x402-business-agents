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
import { constants, inflateRawSync, inflateSync } from "node:zlib";
import { ledgerKey } from "../db/sameLedger.js";
import { HIDDEN_SCAN_SOURCE, type HiddenText, type PdfBeside } from "./pdfHidden.js";
import { CUTS_MAX, type Crop, type Cut } from "./pdfCrop.js";
import { cutLines } from "./eInvoiceText.js";
import { pastBounds } from "./textBounds.js";
import { fewMarks } from "../lib/marks.js";
import { DICT_COST, LONGEST_DICT, MOST_STREAMS, plainDict, spend, streamAt, workFor, type Work } from "../lib/pdfStreams.js";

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
 * not name itself (28 Dec 2026: "/Filter 9 0 R", or a name of no filter), which a reader looks up and nothing here follows, or a
 * dictionary that cannot be told from the texts in it.
 */
interface Stream { data: Buffer; from: number; to: number; dict: string; id: string; filters: string[]; odd: boolean }
const FILTERS = /^(?:FlateDecode|Fl|ASCIIHexDecode|AHx|ASCII85Decode|A85|LZWDecode|LZW|RunLengthDecode|RL|DCTDecode|DCT|JPXDecode|CCITTFaxDecode|CCF|JBIG2Decode|Crypt)$/;
/** A text of a PDF with each name in plain letters ("/Fl#61te" is "/Flate"). */
const plainNames = (t: string): string => t.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
function streams(buf: Buffer, work: Work = workFor(buf.length)): Stream[] {
  const out: Stream[] = [];
  let e = 0, object = -1, same = 0;
  for (let i = buf.indexOf("stream", 0, "latin1"); i !== -1; i = buf.indexOf("stream", i + 6, "latin1")) {
    // The word can stand in a text before the stream it hides: each one is looked at, also inside what another one began.
    const at = streamAt(buf, i, work);
    if (!at) continue;
    const s = at.start;
    if (e < s) e = buf.indexOf("endstream", s, "latin1");
    if (e === -1) break;
    if (out.length >= MOST_STREAMS) throw new Error(`the PDF has more than ${MOST_STREAMS} streams; it was not read`);
    // The stream's dictionary: from its object's start ("obj") to the stream keyword.
    const least = Math.max(0, i - LONGEST_DICT), from = least + Math.max(0, buf.subarray(least, i).lastIndexOf("obj", i - least, "latin1"));
    spend(work, DICT_COST * (i - from));
    const dict = plainDict(buf.toString("latin1", from, i)), said = plainNames(dict.text);
    // One object holds one stream; a few by chance.
    same = from === object ? same + 1 : 0; object = from;
    if (same > 8) throw new Error("the PDF has many streams in one object; it was not read");
    const written = [...said.matchAll(/\/F(?:ilter)?(?=[\s[/\d])\s*(\[[^\]]*\]?|\/[^\s<>[\](){}/%]*|\d+\s+\d+\s+R)/g)].map((m) => m[1]!), filters = written.flatMap((w) => [...w.matchAll(/\/([^\s<>[\](){}/%]+)/g)].map((m) => m[1]!));
    const id = /(\d+)\s+\d+\s*$/.exec(buf.toString("latin1", Math.max(0, from - 24), from))?.[1] ?? "";
    // Its own length, where it says one past the first "endstream": that word may stand in its data.
    const length = Number(/\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(said)?.[1] ?? 0), to = s + length <= buf.length ? Math.max(e, s + length) : e;
    out.push({ data: buf.subarray(s, to), from: s, to: e, dict: said, id, filters, odd: !dict.sound || written.some((w) => /\d\s+R/.test(w)) || filters.some((f) => !FILTERS.test(f)) });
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
/** Its size is known before it is made: a sign "z" is four bytes. More than `most` is a RangeError. */
const fromA85 = (b: Buffer, most = Infinity): Buffer => {
  let i = 0, end = b.length, zeros = 0;
  while (i < b.length && b[i]! <= 32) i++;
  if (b[i] === 60 && b[i + 1] === 126) i += 2;
  for (let k = i; k < b.length; k++) { if (b[k] === 126 && b[k + 1] === 62) { end = k; break; } if (b[k] === 122) zeros++; }
  const size = 4 * zeros + 4 * Math.ceil((end - i - zeros) / 5);
  if (4 * zeros > most) throw new RangeError("more than may be decoded");
  const out = Buffer.allocUnsafe(size);
  let n = 0, v = 0, held = 0;
  for (; i < end; i++) {
    const c = b[i]! - 33;
    if (c === 89 && held === 0) { out.fill(0, n, n + 4); n += 4; continue; }
    if (c < 0 || c > 84) continue;
    v = v * 85 + c;
    if (++held === 5) { out[n++] = (v >>> 24) & 255; out[n++] = (v >>> 16) & 255; out[n++] = (v >>> 8) & 255; out[n++] = v & 255; v = held = 0; }
  }
  if (held) { for (let k = held; k < 5; k++) v = v * 85 + 84; for (let k = 3; k > 4 - held; k--) out[n++] = (v >>> (8 * k)) & 255; }
  return out.subarray(0, n);
};

/** A stream's data with its text encodings taken off, up to the deflate; what is looked at for it is counted. */
function plainPart(st: Stream, most: number, work: Work): Buffer {
  let data = st.data;
  for (const f of st.filters) {
    if (!HEX.has(f) && !A85.has(f)) break;
    spend(work, 2 * data.length);
    data = HEX.has(f) ? fromHex(data) : fromA85(data, most);
  }
  spend(work, data.length);
  return data;
}

/**
 * What a deflated part gives, as a PDF reader takes it: a checksum that is wrong stops no reader, and of a damaged part it keeps what
 * came before the damage. `cut`: it ends where its data ends, so more of it may stand behind.
 */
function inflated(data: Buffer, most: number, work: Work): { out: Buffer; cut: boolean } {
  const body = data.subarray(2), opts = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: most };
  const tried = (b: Buffer, o: object): Buffer | null => { spend(work, b.length); try { return inflateRawSync(b, o); } catch (e) { if (tooLong(e)) throw e; return null; } };
  const whole = tried(body, { maxOutputLength: most });
  if (whole) return { out: whole, cut: false };
  const short = tried(body, opts);
  if (short) return { out: short, cut: true };
  let good = 0, bad = body.length, out: Buffer = Buffer.alloc(0);
  while (bad - good > 1) { const mid = (good + bad) >> 1, b = tried(body.subarray(0, mid), opts); if (b) { good = mid; out = b; } else bad = mid; }
  return { out, cut: false };
}

/** Whether a page's words are drawn in it: "BT", and within reach behind it one of the signs that show a text. */
function drawsWords(b: Buffer): boolean {
  if (/\sBT\s/.test(b.toString("latin1", 0, 100_000))) return true;
  if (b.length <= 1_000_000 || !b.includes("BT")) return false;
  const t = b.toString("latin1"), show = /Tj|TJ|'|"/g;
  let next = -1;
  for (const m of t.matchAll(/(?:^|\s)BT\s/g)) {
    if (next < m.index) { show.lastIndex = m.index; next = show.exec(t)?.index ?? Infinity; }
    if (next - m.index <= 2_010) return true;
  }
  return false;
}

/**
 * Throws when the PDF's compressed streams (and deflate inside deflate) decode to more than `max` bytes together. A
 * stream's whole filter chain is followed (red team round 4: Flate behind ASCIIHex counted as nothing, and decoded to
 * gigabytes in the reader): ASCIIHex and ASCII85 are decoded here, LZW and RunLength are refused. A stream that is
 * not deflate is left for the reader; one cut short or damaged counts what it gives. What a decoder looks at counts as well,
 * also what it skips (Work). Returns what they decode to.
 */
export function checkDecodedSize(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): number {
  let left = max, drawn = 0;
  const tooBig = () => new Error(`the PDF's compressed streams decoded would be more than ${mb(max)} (a compression bomb?); it was not read`);
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const work = workFor(raw.length);
  const words = (b: Buffer): void => { if (drawsWords(b)) drawn += b.length; if (drawn > PDF_MAX_DRAWN_BYTES) throw new Error(`the PDF's pages hold more than ${mb(PDF_MAX_DRAWN_BYTES)} of words and lines, far more than an invoice; it was not read`); };
  for (const st of streams(raw, work)) {
    if (st.filters.some((f) => EXPANDING.has(f))) throw new Error(`the PDF uses the ${st.filters.find((f) => EXPANDING.has(f))} filter, which an invoice never needs; it was not read`);
    if (st.odd) throw new Error("the PDF names a stream's filter in a way that cannot be followed; it was not read");
    let data = st.data;
    if (!st.filters.length) { spend(work, data.length); words(data); }
    // The text encodings before the deflate: decoded here, counted, and their output checked like any stream.
    for (const f of st.filters) {
      if (FLATE.has(f)) break;
      if (!HEX.has(f) && !A85.has(f)) break;
      spend(work, 2 * data.length);
      try { data = HEX.has(f) ? fromHex(data) : fromA85(data, left); } catch (e) { if (tooLong(e)) throw tooBig(); throw e; }
      left -= data.length;
      if (left < 0) throw tooBig();
    }
    for (let depth = 0; depth < 4 && looksZlib(data); depth++) {
      let out: Buffer;
      try {
        const got = inflated(data, Math.max(1, left + 1), work);
        out = got.out;
        // Cut short where the word "endstream" stands: a reader that knows its length reads on, so what follows counts too.
        if (got.cut && data === st.data && st.to + 9 < raw.length) { const on = inflated(raw.subarray(st.from), Math.max(1, left + 1), work).out; if (on.length > out.length) out = on; }
      } catch (e) {
        if (tooLong(e)) throw tooBig();
        throw e;
      }
      left -= out.length;
      if (left < 0) throw tooBig();
      // By what stands in it, not by what the file calls it: words are shown with these.
      words(out);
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
  const work = workFor(raw.length);
  try { for (const st of streams(raw, work)) {
    const data = plainPart(st, left, work);
    if (data !== st.data && says(data, FILE)) return true;
    if (!looksZlib(data)) continue;
      const out = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) });
      left -= out.length;
      if (says(out, FILE)) return true;
  } } catch { return null; }
  return says(raw, LOCKED) ? null : false;
}

/** The largest picture that is opened, in points: a page of A4 at 300 to the inch has 8.7 million. A larger one is left out by the reader. */
export const PDF_MAX_PICTURE = 16_000_000;
/** What /None may stand for beside ink: a mask, a print setting, the ends of a line, a list, a border. Each a key, and all that may stand in its value. */
const NONE_FOR: Record<string, RegExp> = {
  "/SMask": /^\/None$/, "/PrintScaling": /^\/None$/, "/Duplex": /^\/None$/, "/S": /^\/None$/, "/ListNumbering": /^\/None$/, "/TextDecorationType": /^\/None$/,
  "/LE": /^\/(?:None|Square|Circle|Diamond|OpenArrow|ClosedArrow|Butt|ROpenArrow|RClosedArrow|Slash)$/,
  "/BorderStyle": /^\/(?:None|Hidden|Dotted|Dashed|Solid|Double|Groove|Ridge|Inset|Outset)$/,
};
/** Whether a transfer function stands in it that is one: not a name (the usual two), nor a list of names. */
function transfers(t: string, work: Work): boolean {
  const value = /\d+\s+\d+\s+R\b|<<|\[(?=\s*[/\d<])(?!(?:\s*\/[^\s<>[\](){}/%]+)+\s*\])/y;
  for (const m of t.matchAll(/\/TR2?(?![^\s<>[\](){}/%])/g)) {
    let i = m.index + m[0].length;
    for (; i < t.length; i++) { if (t[i] === "%") while (i < t.length && t[i] !== "\n" && t[i] !== "\r") i++; else if (!/[\s\0]/.test(t[i]!)) break; }
    spend(work, i - m.index);
    value.lastIndex = i;
    if (value.test(t)) return true;
  }
  return false;
}
/** A picture's dictionary that says plainly how large it is, and no larger than is opened here. */
function pictureOpens(dict: string): boolean {
  const whole = (v: (string | PdfDict)[] | undefined): number => (v?.length === 1 && /^\+?\d+(?:\.0*)?$/.test(String(v[0])) ? Number(v[0]) : NaN);
  const pictures = dicts(dict, new Map(), null).filter((d) => d["/Subtype"]?.[0] === "/Image");
  return pictures.length > 0 && pictures.every((d) => whole(d["/Width"] ?? d["/W"]) * whole(d["/Height"] ?? d["/H"]) <= PDF_MAX_PICTURE);
}
/**
 * Whether the PDF says something about its drawing that a viewer follows and our reader does not, read from the file's own
 * objects (28 Dec 2026): ink that is none ("/Separation /None": nothing is printed, the reader made it black), a transfer
 * function (every colour turned into another), or a picture too large to open here. The page can then show another amount than
 * the text says, so nobody checked it and a person looks. The same name says ordinary things too ("/SMask /None" in most files
 * of a drawing program or a browser): each one is counted wherever it stands, and has to be the whole value of such a key.
 */
export function drawsUnseen(bytes: Uint8Array, max: number = PDF_MAX_DECODED_BYTES): boolean {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts: { text: string; first: number | null }[] = [];
  let left = max, from = 0;
  const rest: string[] = [];
  const nones = (t: string): number => t.match(/\/None(?![^\s<>[\](){}/%])/g)?.length ?? 0;
  try {
    const work = workFor(raw.length);
    let said = 0;
    const heard = (t: string): boolean => { const p = t.includes("#") ? plainNames(t) : t; said += nones(p); return transfers(p, work); };
    if (heard(raw.toString("latin1"))) return true;
    for (const st of streams(raw, work)) {
      rest.push(raw.toString("latin1", from, st.from)); from = Math.max(from, st.to);
      if (/\/Subtype\s*(?:\/Image\b|\d)/.test(st.dict) && !pictureOpens(st.dict)) return true;
      // Only a part with a table of objects in it holds objects.
      if (!/\/First\b/.test(st.dict)) continue;
      const first = firstOf(st);
      let data = plainPart(st, left, work);
      if (looksZlib(data)) { data = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) }); left -= data.length; }
      const text = data.toString("latin1");
      if (first === null || first > headOf(text) || heard(text)) return true;
      parts.push({ text, first });
    }
    if (!said) return false;
    parts.push({ text: rest.join("") + raw.toString("latin1", from), first: null });
    const objects = new Map<string, PdfDict | string>();
    for (const p of parts) for (const d of dicts(p.text, objects, p.first)) for (const [key, all] of Object.entries(NONE_FOR)) {
      const v = d[key];
      if (v?.length && v.every((x) => typeof x === "string" && all.test(x))) said -= v.filter((x) => x === "/None").length;
    }
    return said > 0;
  } catch { return true; }
}
/** How far the numbers and places at the beginning of a packed part go. */
const headOf = (text: string): number => /^[\d\s\0]*/.exec(text)![0].length;
/** Where a part's first object stands, as it says itself; null when it does not say it once and plainly. */
const firstOf = (st: Stream): number | null => { const m = [...st.dict.matchAll(/\/First(?![^\s<>[\](){}/%])\s*(\d+(?!\d|\s+\d+\s+R))?/g)]; return m.length === 1 && m[0]![1] ? Number(m[0]![1]) : null; };

/** A dictionary of the PDF: its keys, each with what follows it (a name, a reference, a dictionary, a list). */
interface PdfDict { [key: string]: (string | PdfDict)[] }
/** The most dictionaries, and the most of all other signs, that are taken out of one text; an invoice has some thousands. */
const MOST_DICTS = 200_000, MOST_SIGNS = 4_000_000;
/**
 * Every dictionary written in this text, those inside others too, and by its number each object that is one, or a name. Each
 * object is read by itself, from where it begins: nothing written before it changes what it says. `first`: the text is a packed
 * part, with its objects' numbers and places before that; else each object says its own number ("7 0 obj").
 */
function dicts(text: string, objects: Map<string, PdfDict | string>, first: number | null): PdfDict[] {
  const all: PdfDict[] = [], begins: [string, number, number][] = [];
  if (first !== null) {
    first = Math.min(first, headOf(text)); // one that says it begins later than it does is read from where it does
    const nums = text.slice(0, first).trim().split(/\s+/);
    for (let i = 0; i + 1 < nums.length; i += 2) { const from = first + Number(nums[i + 1]); if (from >= first) begins.push([nums[i]!, from, text.length]); }
    begins.sort((a, b) => a[1] - b[1]).forEach((b, i) => { if (i) begins[i - 1]![2] = b[1]; });
  } else {
    begins.push(["", 0, text.length]);
    for (const m of text.matchAll(/(?<!\d)(\d{1,10})\s{1,20}\d{1,5}\s{1,20}obj(?![a-z])/g)) { begins.at(-1)![2] = m.index; begins.push([m[1]!, m.index + m[0].length, text.length]); }
  }
  let signs = 0;
  for (const [id, from, to] of begins) {
    if (id) objects.delete(id);
    if (to <= from) continue;
    const open: { dict: PdfDict; key: string; list: number }[] = [];
    const put = (v: string | PdfDict): void => {
      const top = open.at(-1);
      if (top) { if (top.key) top.dict[top.key]!.push(v); } else if (id && !objects.has(id)) objects.set(id, v);
    };
    for (const [t] of plainDict(text.slice(from, to)).text.matchAll(/<<|>>|[[\]]|\/[^\s<>[\](){}/%]*|<[0-9A-Fa-f\s]*>?|\(\)|[^\s<>[\](){}/%]+/g)) {
      if (++signs > MOST_SIGNS || all.length > MOST_DICTS) throw new Error("more dictionaries than an invoice holds");
      if (t === "<<") { const dict: PdfDict = Object.create(null) as PdfDict; all.push(dict); put(dict); open.push({ dict, key: "", list: 0 }); }
      else if (t === ">>") open.pop();
      else if (t === "[" || t === "]") { const top = open.at(-1); if (top) top.list += t === "[" ? 1 : -1; }
      else if (t[0] === "/") {
        const name = t.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), top = open.at(-1);
        // After a key comes its value, which may be a name too, or a list of them.
        if (top && top.list <= 0 && (!top.key || top.dict[top.key]!.length)) { top.key = name; top.dict[name] = []; } else put(name);
      } else if (open.length) put(t);
    }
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
  const work = workFor(raw.length);
  let left = max, from = 0, rest = "";
  const opened = (st: Stream): string => {
    let data = plainPart(st, left, work);
    if (looksZlib(data)) { data = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, left) }); left -= data.length; }
    return data.toString("latin1");
  };
  const packed: Stream[] = [];
  try {
    for (const st of streams(raw, work)) {
      rest += raw.toString("latin1", from, st.from); from = Math.max(from, st.to);
      if (/\/ObjStm\b/.test(st.dict)) packed.push(st);
      // Only a letter table has no other use for these words; a page's content is not looked at.
      else if (st.id && !/\/(?:Subtype|Type|Length1)\b/.test(st.dict.replace(/\/Type\s*\/CMap\b/, "")) && /\bbegin(?:bf|cid)(?:char|range)\s*</.test(opened(st))) tables.add(st.id); else tables.delete(st.id);
    }
    for (const d of dicts(rest + raw.toString("latin1", from), objects, null)) fonts.push(d);
    for (const st of packed) { const first = firstOf(st); if (first === null) return true; for (const d of dicts(opened(st), objects, first)) fonts.push(d); }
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
/** Cuts parts out of a scan's pages (./pdfCrop.ts); null for a part that cannot be cut. */
export type PdfCropper = (bytes: Uint8Array, cuts: readonly Cut[]) => Promise<(Crop | null)[]>;
/** The host's reader did not get to this PDF (no place in time, or with `timedOut` its time ran out): nothing is known against the file, so it may be read again. */
export class PdfNotRead extends Error {
  constructor(message: string, readonly timedOut: boolean) { super(message); }
}

let cropper: PdfCropper | null = null, kept = false;
let reader: PdfReader | null = null;
let readerMs = PDF_MAX_MS, atOnce = PDF_READS_AT_ONCE;
/**
 * A runtime without worker threads (the engine in a Durable Object) sets its own reader once at start
 * (src/ap/pdfTextInline.ts); null puts the worker thread back. The decode budget is checked first either way. A read
 * is waited for at most `maxMs`, and keeps its place among PDF_READS_AT_ONCE no longer; what bounds its CPU time and
 * memory is that runtime's own limit on a request, not PDF_WORKER_HEAP_MB.
 * `keep` (1 January 2027): this one stays, whoever asks for another later. The Node server runs the engines of Purser Cloud,
 * and each of those sets the reader of a Worker when it opens, which would bring every stranger's file back beside the keys
 * (cloud/node-host/main.ts). `crop`: what cuts a line out of a scan there. Only null, which no host gives, ends it: for a test.
 */
export function usePdfReader(r: PdfReader | null, maxMs = PDF_MAX_MS, o: { keep?: true; crop?: PdfCropper; /** Fewer at once than PDF_READS_AT_ONCE, where each takes more of the machine. */ atOnce?: number } = {}): void {
  if (kept && r && !o.keep) return;
  kept = o.keep === true; cropper = o.crop ?? null; reader = r; readerMs = maxMs; atOnce = o.atOnce ?? PDF_READS_AT_ONCE; places.clear(); line.clear(); spent.clear();
}
/** Parts of a scan's pages, each as a picture of its own; null for each that could not be cut, and for all where nothing here can. */
export async function pdfCrops(bytes: Uint8Array, cuts: readonly Cut[], opts: PdfTextOptions = {}): Promise<(Crop | null)[]> {
  const crop = cropper, none = cuts.map(() => null);
  if (!crop || !cuts.length || cuts.length > CUTS_MAX || !cuts.every((c) => [c.page, c.x, c.y, c.w, c.h].every(Number.isFinite))) return none;
  try {
    const mine = await place(checkDecodedSize(bytes, opts.maxDecodedBytes ?? PDF_MAX_DECODED_BYTES), whoOf(opts));
    try { const got = await crop(bytes, cuts); return got.length === cuts.length ? got : none; } finally { free(mine); }
  } catch { return none; }
}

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
const places = new Set<Place>();
interface Place { who: object; from: number; until: number; bytes: number }
/**
 * Who waits for one (2 January 2027). The places go round by company: first the one that used them least of late, in steps of half a read's
 * time, and among those the one that came first. Without it, two companies that each send one slow PDF after another took every place as it came free, by
 * chance, and honest ones beside them were given up. A waiter that did not look for a second has gone with its request, and holds nobody up.
 */
const line = new Set<{ who: object; seen: number }>();
/** How long each company's reads took, halved every 30 seconds: what is long ago counts no more. */
const spent = new Map<object, { ms: number; at: number }>();
/** A read that names no ledger shares one turn with the others that name none. */
const NOBODY = {};
const whoOf = (o: PdfTextOptions): object => (o.ledger ? ledgerKey(o.ledger) : NOBODY);
const GONE_MS = 1_000, HALF_MS = 30_000;
const faded = (s: { ms: number; at: number } | undefined, now: number): number => (s ? s.ms * 2 ** ((s.at - now) / HALF_MS) : 0);
/** Ends a read: its place is free, and its time is its company's. One that kept it past its end counts to that end. */
function free(p: Place): void {
  if (!places.delete(p)) return;
  const now = Date.now();
  spent.set(p.who, { ms: faded(spent.get(p.who), now) + Math.max(0, Math.min(now, p.until) - p.from), at: now });
  for (const [who, s] of spent) if (faded(s, now) < 1) spent.delete(who);
}
/** Whether this one is next. The line is in order of arrival, so of two that used as much the first stays. */
function next(me: { who: object; seen: number }, now: number): boolean {
  const used = (who: object) => { let ms = faded(spent.get(who), now); for (const p of places) if (p.who === who) ms += now - p.from; return Math.floor((2 * ms) / readerMs); };
  let first = me, least = Infinity;
  for (const w of line) {
    if (now - w.seen > GONE_MS) { line.delete(w); continue; }
    const u = used(w.who);
    if (u < least) { first = w; least = u; }
  }
  return first === me;
}

/** Waits for a place, for at most three reads' time; past it the PDF is not read, and its invoice waits for a person. */
async function place(bytes: number, who: object): Promise<Place> {
  const waitMs = 3 * readerMs, giveUp = Date.now() + waitMs, me = { who, seen: 0 };
  for (;;) {
    const now = Date.now();
    me.seen = now; line.add(me);
    let held = 0;
    for (const p of places) { if (p.until <= now) free(p); else held += p.bytes; }
    if ((!places.size || (places.size < atOnce && held + bytes <= PDF_MAX_DECODED_BYTES)) && next(me, now)) {
      const mine = { who, from: now, until: now + readerMs, bytes };
      line.delete(me); places.add(mine);
      return mine;
    }
    if (now >= giveUp) { line.delete(me); throw new PdfNotRead(`other PDFs were being read for ${waitMs / 1000} s; this one was not read`, false); }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** One PDF through the host's reader: in a place of its own, for at most its time. */
async function readByHost(read: PdfReader, bytes: Uint8Array, decoded: number, beside: boolean, who: object): Promise<PdfRead> {
  const mine = await place(decoded, who), ms = readerMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([beside ? read(bytes, PDF_MAX_PAGES, true) : read(bytes, PDF_MAX_PAGES), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PdfNotRead(`reading the PDF took longer than ${ms / 1000} s; it was given up`, true)), ms);
    })]);
  } finally {
    clearTimeout(timer);
    free(mine);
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
    if (read) return readByHost(read, bytes, decoded, opts.beside === true, whoOf(opts));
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
