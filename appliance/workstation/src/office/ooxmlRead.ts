// Purser Office opening Word, Excel and PowerPoint files (OFFICE.md, X-591-126): a .docx into a doc (Markdown), a
// .xlsx into a sheet (its first worksheet, A1:Z200), a .pptx into slides. Read here with no library, bounded at every
// step, because the file comes from outside:
//
//   the zip     at most 25 MB in, 2,000 entries, each part read at most 16 MB inflated and 64 MB in all, the declared
//               size and CRC-32 checked against what inflates (a part that inflates further is cut off at its declared
//               size and refused: no zip bomb); no zip64, no encryption, only stored or deflated parts, no name with a
//               "..", a backslash or a leading "/", no name twice. Only the parts the reader needs are inflated.
//   the XML     read by a small scanner of tags and text, never an XML parser: a DOCTYPE or an entity declaration is
//               refused (no external entity, no billion laughs); only the five named entities and numeric ones decode.
//   the package the main part is found through _rels/.rels and must have the content type of the extension; every other
//               part through its relationships, a target that leaves the package or is external is not followed.
//   what comes  text only. A macro (vbaProject.bin), an embedded object, a picture, a link or a field code is never
//               read, run or followed; a hyperlink keeps its text. A formula is kept only when Purser's own engine
//               reads it without an error (./sheet.ts), else the value the file cached for it; a text that starts
//               with "=" is kept as text (an apostrophe before it), never as a formula. What did not fit is counted
//               and said (`notes`), never dropped silently.
import { crc32, inflateRawSync } from "node:zlib";
import { COLS, ROWS, evaluate, parseRef, refName, show } from "./sheet.js";

export const READ_LIMITS = { fileBytes: 25 * 1024 * 1024, entries: 2000, partBytes: 16 * 1024 * 1024, totalBytes: 64 * 1024 * 1024 } as const;

export class OfficeReadRefused extends Error {
  constructor(message: string) { super(message); this.name = "OfficeReadRefused"; }
}
const no = (why: string): never => { throw new OfficeReadRefused(why); };

// ---- the zip, bounded ------------------------------------------------------------------------------------------------
interface Entry { name: string; method: number; flags: number; crc: number; csize: number; usize: number; offset: number }

/** The package's directory: every entry checked, nothing inflated yet. */
export function zipEntries(b: Buffer): Map<string, Entry> {
  if (b.length > READ_LIMITS.fileBytes) no(`the file is larger than ${READ_LIMITS.fileBytes / 1024 / 1024} MB`);
  if (b.length < 22) no("not a zip (too short)");
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) no("not a zip (no end of central directory)");
  const disk = b.readUInt16LE(eocd + 4), cdDisk = b.readUInt16LE(eocd + 6), here = b.readUInt16LE(eocd + 8), count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12), cdOff = b.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || here !== count) no("a zip split over several disks is not read");
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) no("a zip64 package is not read");
  if (count > READ_LIMITS.entries) no(`more than ${READ_LIMITS.entries} parts`);
  if (cdOff + cdSize > eocd) no("the central directory lies outside the file");
  const out = new Map<string, Entry>();
  let p = cdOff;
  for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || b.readUInt32LE(p) !== 0x02014b50) no("a damaged central directory");
    const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16) >>> 0, csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24);
    const nl = b.readUInt16LE(p + 28), el = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), offset = b.readUInt32LE(p + 42);
    if (p + 46 + nl + el + cl > eocd) no("a damaged central directory");
    const name = b.subarray(p + 46, p + 46 + nl).toString(flags & 0x800 ? "utf8" : "latin1");
    if (flags & 0x1) no("an encrypted part is not read");
    if (method !== 0 && method !== 8) no(`a part compressed with method ${method} is not read`);
    if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) no("a zip64 part is not read");
    // eslint-disable-next-line no-control-regex
    if (!name || name.includes("\\") || name.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(name) || /[\u0000-\u001f]/.test(name)) no("a part with a name that could leave the package");
    if (out.has(name)) no(`the part ${name.slice(0, 80)} is in the package twice`);
    out.set(name, { name, method, flags, crc, csize, usize, offset });
    p += 46 + nl + el + cl;
  }
  return out;
}

/** A package whose parts are read on demand, each checked, all within the limits. */
export function openPackage(b: Buffer) {
  const entries = zipEntries(b);
  let total = 0;
  const cache = new Map<string, Buffer>();
  const read = (name: string): Buffer | null => {
    const hit = cache.get(name); if (hit) return hit;
    const e = entries.get(name); if (!e) return null;
    if (e.usize > READ_LIMITS.partBytes) no(`the part ${name.slice(0, 80)} is larger than ${READ_LIMITS.partBytes / 1024 / 1024} MB`);
    if (total + e.usize > READ_LIMITS.totalBytes) no(`the parts read come to more than ${READ_LIMITS.totalBytes / 1024 / 1024} MB`);
    if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) no(`the part ${name.slice(0, 80)} is damaged`);
    const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
    if (start + e.csize > b.length) no(`the part ${name.slice(0, 80)} runs past the end of the file`);
    const raw = b.subarray(start, start + e.csize);
    let data: Buffer;
    if (e.method === 0) data = Buffer.from(raw);
    else {
      try { data = inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) }); } catch { return no(`the part ${name.slice(0, 80)} inflates to more than it says, or not at all`); }
    }
    if (data.length !== e.usize || (crc32(data) >>> 0) !== e.crc) no(`the part ${name.slice(0, 80)} is not what its header says (size or CRC)`);
    total += data.length;
    cache.set(name, data);
    return data;
  };
  return { names: () => [...entries.keys()], has: (n: string) => entries.has(n), text: (n: string) => { const d = read(n); return d === null ? null : d.toString("utf8").replace(/^\uFEFF/, ""); } };
}
type Pkg = ReturnType<typeof openPackage>;

// ---- the XML, scanned ------------------------------------------------------------------------------------------------
type Tok = { k: "open" | "close" | "empty"; name: string; attrs: string } | { k: "text"; text: string };

/** Text out of XML: the five named entities and numeric ones; anything else stays as written. */
export function decodeXml(s: string): string {
  return s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/g, (m, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
    if (named) return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[named]!;
    const n = hex ? parseInt(hex, 16) : Number(dec);
    // eslint-disable-next-line no-control-regex
    return n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(String.fromCodePoint(n)) ? "" : String.fromCodePoint(n);
  });
}

export function scanXml(xml: string): Tok[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) no("an XML part with a DOCTYPE or an entity declaration is not read");
  const out: Tok[] = [];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[6] !== undefined) out.push({ k: "text", text: decodeXml(m[6]) });
    else if (m[1] !== undefined) out.push({ k: "text", text: m[1] });
    else if (m[3]) out.push({ k: m[2] ? "close" : m[5] ? "empty" : "open", name: m[3], attrs: m[4] ?? "" });
  }
  return out;
}
const attr = (attrs: string, name: string): string | null => { const m = new RegExp(`(?:^|\\s)${name.replace(/[\\^$.*+?()[\]{}|:]/g, "\\$&")}\\s*=\\s*"([^"]*)"`).exec(attrs) ?? new RegExp(`(?:^|\\s)${name.replace(/[\\^$.*+?()[\]{}|:]/g, "\\$&")}\\s*=\\s*'([^']*)'`).exec(attrs); return m ? decodeXml(m[1]!) : null; };
const local = (name: string) => name.slice(name.indexOf(":") + 1);

// ---- the package's relationships -------------------------------------------------------------------------------------
/** A part's relationships (by id): targets resolved inside the package; an external one or one that leaves it is left out. */
function rels(pkg: Pkg, part: string): Map<string, { type: string; target: string }> {
  const dir = part.includes("/") ? part.slice(0, part.lastIndexOf("/") + 1) : "";
  const relsName = `${dir}_rels/${part.slice(dir.length)}.rels`;
  const text = pkg.text(part === "" ? "_rels/.rels" : relsName);
  const out = new Map<string, { type: string; target: string }>();
  if (!text) return out;
  for (const t of scanXml(text)) {
    if (t.k === "text" || local(t.name) !== "Relationship") continue;
    const id = attr(t.attrs, "Id"), type = attr(t.attrs, "Type") ?? "", target = attr(t.attrs, "Target");
    if (!id || !target || attr(t.attrs, "TargetMode") === "External" || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const segs: string[] = [];
    for (const s of (target.startsWith("/") ? target.slice(1) : dir + target).split("/")) {
      if (s === "..") { if (!segs.length) { segs.length = 0; segs.push("\u0000"); break; } segs.pop(); } else if (s && s !== ".") segs.push(s);
    }
    if (segs[0] === "\u0000") continue;
    out.set(id, { type: type.slice(type.lastIndexOf("/") + 1), target: segs.join("/") });
  }
  return out;
}

const MAIN_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
} as const;
export type OfficeFormat = keyof typeof MAIN_TYPES;

/** The main part, which must carry the extension's content type ([Content_Types].xml): a .xlsx named .docx is refused. */
function mainPart(pkg: Pkg, format: OfficeFormat): string {
  const ct = pkg.text("[Content_Types].xml") ?? no("not an Office package (no [Content_Types].xml)");
  const main = [...rels(pkg, "").values()].find((r) => r.type === "officeDocument")?.target ?? no("not an Office package (no main part)");
  const declared = scanXml(ct).find((t) => t.k !== "text" && local(t.name) === "Override" && attr(t.attrs, "PartName") === `/${main}`);
  const type = declared && declared.k !== "text" ? attr(declared.attrs, "ContentType") : null;
  if (type !== MAIN_TYPES[format]) no(`not a .${format} (its main part is ${type ?? "of no declared type"}${type && /macroEnabled/i.test(type) ? ": a file with macros is not opened" : ""})`);
  if (!pkg.has(main)) no("the main part is missing");
  return main;
}

const activeNotes = (pkg: Pkg): string[] => {
  const names = pkg.names();
  const out: string[] = [];
  if (names.some((n) => /vbaProject\.bin$/i.test(n))) out.push("macros in the file were left out, never run");
  if (names.some((n) => /\/(embeddings|activeX)\//i.test(n))) out.push("embedded objects were left out");
  if (names.some((n) => /\/media\//i.test(n))) out.push("pictures were left out");
  return out;
};

// ---- Word ------------------------------------------------------------------------------------------------------------
const on = (attrs: string) => { const v = attr(attrs, "w:val"); return v === null || !/^(0|false|off|none)$/i.test(v); };

/** A .docx as Markdown: headings, list items, bold and italic, tables as Markdown tables; nothing else. */
export function readDocx(bytes: Buffer): { title: string; body: string; notes: string[] } {
  const pkg = openPackage(bytes);
  const main = mainPart(pkg, "docx");
  const toks = scanXml(pkg.text(main)!);
  const lines: string[] = [];
  let para: string[] | null = null, style = "", list = false, bold = false, italic = false, inRun = false, inText = false, skip = 0;
  let row: string[] | null = null, cell: string[] | null = null, tableRows = 0;
  const endPara = () => {
    if (para === null) return;
    const text = para.join("").replace(/\s+$/g, "");
    if (cell) cell.push(text);
    else {
      const h = /^Heading([1-6])$/i.exec(style), title = /^Title$/i.test(style);
      // A list item's own bullet glyph, where the file wrote one into the text, is the list's mark, not its text.
      lines.push(h ? `${"#".repeat(Number(h[1]))} ${text}` : title ? `# ${text}` : list ? `- ${text.replace(/^[•◦▪‣·]\s*/, "")}` : text);
    }
    para = null;
  };
  for (const t of toks) {
    if (t.k === "text") { if (inText && para && !skip) para.push(t.text.replace(/\n/g, " ")); continue; }
    const n = t.name;
    // Deleted text, field instructions and anything inside a drawing or an embedded object are never read.
    if (n === "w:delText" || n === "w:instrText" || n === "w:drawing" || n === "w:object" || n === "w:pict") { if (t.k === "open") skip++; else if (t.k === "close") skip = Math.max(0, skip - 1); continue; }
    if (n === "w:p") { if (t.k === "open") { para = []; style = ""; list = false; } else if (t.k === "close") endPara(); else { para = []; endPara(); } continue; }
    if (n === "w:pStyle" && t.k !== "close") { style = attr(t.attrs, "w:val") ?? ""; if (/^List/i.test(style)) list = true; continue; }
    if (n === "w:numPr" && t.k !== "close") { list = true; continue; }
    if (n === "w:r") { if (t.k === "open") { inRun = true; bold = false; italic = false; } else if (t.k === "close") inRun = false; continue; }
    if (n === "w:b" && t.k !== "close" && inRun) { bold = on(t.attrs); continue; }
    if (n === "w:i" && t.k !== "close" && inRun) { italic = on(t.attrs); continue; }
    if (n === "w:t") {
      if (t.k === "open") { inText = true; if (para && !skip) para.push(bold ? "**" : "", italic ? "*" : ""); }
      else if (t.k === "close") { inText = false; if (para && !skip) para.push(italic ? "*" : "", bold ? "**" : ""); }
      continue;
    }
    if ((n === "w:tab") && t.k !== "close" && para && inRun) { para.push("\t"); continue; }
    if ((n === "w:br" || n === "w:cr") && t.k !== "close" && para && inRun) { para.push(cell ? " " : "  \n"); continue; }
    if (n === "w:tbl" && t.k === "open") { endPara(); tableRows = 0; continue; }
    if (n === "w:tr") {
      if (t.k === "open") row = [];
      else if (t.k === "close" && row) {
        // A table is one block: its rows on lines of their own, the line under the first row marking it a header.
        const line = `| ${row.map((c) => c.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")).join(" | ")} |`;
        if (++tableRows === 1) lines.push(`${line}\n|${row.map(() => "---").join("|")}|`); else lines[lines.length - 1] += `\n${line}`;
        row = null;
      }
      continue;
    }
    if (n === "w:tc") { if (t.k === "open") cell = []; else if (t.k === "close" && cell) { row?.push(cell.filter(Boolean).join(" ")); cell = null; } continue; }
  }
  const body = lines.join("\n\n").replace(/\n{3,}/g, "\n\n").replace(/\*\*\*\*|\*\*(?=\*\*)/g, "").trim();
  const notes = activeNotes(pkg);
  const max = 500_000;
  const cut = body.length > max;
  if (cut) notes.push(`the text was cut at ${max.toLocaleString("en-GB")} characters`);
  const title = (titleOf(pkg) ?? /^#+ (.+)$/m.exec(body)?.[1] ?? "Opened document").slice(0, 120);
  return { title, body: cut ? body.slice(0, max) : body, notes };
}

/** The package's own title (docProps/core.xml dc:title), if it has one. */
function titleOf(pkg: Pkg): string | null {
  const core = pkg.text("docProps/core.xml");
  if (!core) return null;
  const toks = scanXml(core);
  const i = toks.findIndex((t) => t.k === "open" && t.name === "dc:title");
  const t = i >= 0 ? toks[i + 1] : undefined;
  const s = t && t.k === "text" ? t.text.trim() : "";
  return s || null;
}

// ---- Excel -----------------------------------------------------------------------------------------------------------
/** The first worksheet of a .xlsx as Purser's cells (A1:Z200). */
export function readXlsx(bytes: Buffer): { title: string; cells: Record<string, string>; notes: string[] } {
  const pkg = openPackage(bytes);
  const main = mainPart(pkg, "xlsx");
  const wb = scanXml(pkg.text(main)!);
  const first = wb.find((t) => t.k !== "text" && local(t.name) === "sheet");
  const rid = first && first.k !== "text" ? attr(first.attrs, "r:id") : null;
  const sheetPart = rid ? rels(pkg, main).get(rid)?.target : undefined;
  if (!sheetPart || !pkg.has(sheetPart)) return no("the workbook has no worksheet to open");
  const notes = activeNotes(pkg);
  const sheets = wb.filter((t) => t.k !== "text" && local(t.name) === "sheet").length;
  if (sheets > 1) notes.push(`only the first of ${sheets} worksheets was opened`);
  // Shared strings: each <si>'s text, its phonetic runs (rPh) left out.
  const shared: string[] = [];
  const sstPart = [...rels(pkg, main).values()].find((r) => r.type === "sharedStrings")?.target;
  const sst = sstPart ? pkg.text(sstPart) : null;
  if (sst) {
    let cur: string[] | null = null, inT = false, rph = 0;
    for (const t of scanXml(sst)) {
      if (t.k === "text") { if (cur && inT && !rph) cur.push(t.text); continue; }
      const n = local(t.name);
      if (n === "si") { if (t.k === "open") cur = []; else if (t.k === "close" && cur) { shared.push(cur.join("")); cur = null; } else shared.push(""); }
      else if (n === "rPh") { if (t.k === "open") rph++; else if (t.k === "close") rph--; }
      else if (n === "t") inT = t.k === "open";
    }
  }
  const raw: Record<string, { formula: string | null; value: string }> = {};
  let outside = 0, ref: string | null = null, type = "", capture: "f" | "v" | "t" | null = null, inIs = false;
  let f: string[] = [], v: string[] = [], is: string[] = [];
  for (const t of scanXml(pkg.text(sheetPart)!)) {
    if (t.k === "text") { if (ref !== null && capture === "f") f.push(t.text); else if (ref !== null && capture === "v") v.push(t.text); else if (ref !== null && capture === "t" && inIs) is.push(t.text); continue; }
    const n = local(t.name);
    if (n === "c") {
      if (t.k === "open") { ref = attr(t.attrs, "r"); type = attr(t.attrs, "t") ?? ""; f = []; v = []; is = []; capture = null; inIs = false; }
      else if (t.k === "close" && ref !== null) {
        const value = v.join(""), formula = f.join("").trim() || null;
        const shown = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? is.join("") : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : value;
        const at = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(ref) ? parseRef(ref) : null;
        if (!at) { if (shown || formula) outside++; } else if (shown !== "" || formula) raw[refName(at.col, at.row)] = { formula, value: shown };
        ref = null;
      }
      continue;
    }
    if (ref === null) continue;
    // A shared formula's later cells (<f t="shared" si="0"/>) carry no text: their saved value is used.
    if (n === "f" || n === "v") capture = t.k === "open" ? n : null;
    else if (n === "is") inIs = t.k === "open";
    else if (n === "t" && inIs) capture = t.k === "open" ? "t" : null;
  }
  const cells: Record<string, string> = {};
  for (const [k, c] of Object.entries(raw)) cells[k] = c.formula ? `=${c.formula}` : /^=/.test(c.value) ? `'${c.value}` : c.value;
  // A formula Purser's engine cannot read, or reads to an error, becomes the value the file cached for it.
  const values = evaluate(cells);
  let kept = 0;
  for (const [k, c] of Object.entries(raw)) {
    if (!c.formula) continue;
    const shown = show(values[k] ?? "");
    if (/^#/.test(shown)) { cells[k] = /^=/.test(c.value) ? `'${c.value}` : c.value; kept++; }
  }
  if (kept) notes.push(`${kept} formula${kept === 1 ? "" : "s"} Purser's engine does not read kept as the value Excel saved`);
  if (outside) notes.push(`${outside} cell${outside === 1 ? "" : "s"} outside A1:${refName(COLS - 1, ROWS - 1)} left out`);
  let long = 0;
  for (const k of Object.keys(cells)) if (cells[k]!.length > 2000) { cells[k] = cells[k]!.slice(0, 2000); long++; }
  if (long) notes.push(`${long} long cell${long === 1 ? "" : "s"} cut at 2,000 characters`);
  return { title: (titleOf(pkg) ?? (first && first.k !== "text" ? attr(first.attrs, "name") : null) ?? "Opened sheet").slice(0, 120), cells, notes };
}

// ---- PowerPoint ------------------------------------------------------------------------------------------------------
/** A .pptx as slides: each slide's title and its other text as lines, its notes; in the presentation's order. */
export function readPptx(bytes: Buffer): { title: string; slides: { title: string; body: string; notes: string; layout: "bullets" }[]; notes: string[] } {
  const pkg = openPackage(bytes);
  const main = mainPart(pkg, "pptx");
  const mainRels = rels(pkg, main);
  const order = scanXml(pkg.text(main)!).filter((t) => t.k !== "text" && local(t.name) === "sldId").map((t) => (t.k !== "text" ? attr(t.attrs, "r:id") : null)).map((id) => (id ? mainRels.get(id)?.target : undefined)).filter((p): p is string => !!p && pkg.has(p));
  if (!order.length) no("the presentation has no slide to open");
  const notes = activeNotes(pkg);
  if (order.length > 200) notes.push(`only the first 200 of ${order.length} slides were opened`);
  const shapes = (xml: string) => {
    const out: { kind: string; name: string; paras: string[] }[] = [];
    let cur: { kind: string; name: string; paras: string[] } | null = null, para: string[] | null = null, inT = false, depth = 0;
    for (const t of scanXml(xml)) {
      if (t.k === "text") { if (para && inT) para.push(t.text); continue; }
      const n = t.name;
      if (n === "p:sp") { if (t.k === "open") { if (depth++ === 0) cur = { kind: "", name: "", paras: [] }; } else if (t.k === "close" && --depth === 0 && cur) { out.push(cur); cur = null; } continue; }
      if (!cur) continue;
      if (n === "p:cNvPr" && t.k !== "close" && !cur.name) cur.name = attr(t.attrs, "name") ?? "";
      else if (n === "p:ph" && t.k !== "close") cur.kind = attr(t.attrs, "type") ?? "body";
      else if (n === "a:p") { if (t.k === "open") para = []; else { if (para) cur.paras.push(para.join("").trim()); para = null; } }
      else if (n === "a:t") inT = t.k === "open";
      else if (n === "a:br" && para) para.push(" ");
    }
    return out;
  };
  let cut = 0;
  const slides = order.slice(0, 200).map((part) => {
    const all = shapes(pkg.text(part)!).filter((s) => !["sldNum", "dt", "ftr"].includes(s.kind) && s.name !== "Number");
    const titleShape = all.find((s) => s.kind === "title" || s.kind === "ctrTitle") ?? all.find((s) => s.name === "Title") ?? all.find((s) => s.paras.some(Boolean));
    const title = (titleShape?.paras.filter(Boolean).join(" ") ?? "").slice(0, 200);
    let body = all.filter((s) => s !== titleShape).flatMap((s) => s.paras.filter(Boolean)).map((l) => (/^[•▪◦‣-]\s*/.test(l) ? `- ${l.replace(/^[•▪◦‣-]\s*/, "")}` : l)).join("\n");
    if (body.length > 4000) { body = body.slice(0, 4000); cut++; }
    const notesPart = [...rels(pkg, part).values()].find((r) => r.type === "notesSlide")?.target;
    const notesText = notesPart && pkg.has(notesPart) ? shapes(pkg.text(notesPart)!).filter((s) => s.kind === "body").flatMap((s) => s.paras.filter(Boolean)).join("\n").slice(0, 4000) : "";
    return { title, body, notes: notesText, layout: "bullets" as const };
  });
  if (cut) notes.push(`${cut} slide${cut === 1 ? "'s" : "s'"} text cut at 4,000 characters`);
  return { title: (titleOf(pkg) ?? slides[0]?.title ?? "Opened slides").slice(0, 120) || "Opened slides", slides, notes };
}
