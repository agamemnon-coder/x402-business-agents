// Text a person does not see on the page (16 Dec 2026). A PDF's text layer holds every text the file draws, also text
// drawn in the colour of what is behind it, without opacity, in the invisible rendering mode, smaller than a person
// reads, or under a shape drawn over it later. Read as it is, that text reaches the parser and a model as if the
// supplier had printed it: another account number, or a sentence that tries to steer its reader, which the approver
// looking at the page never saw. This file walks each page's drawing operations, names such text, and gives back the
// text without it. The checks hold an invoice with hidden text for a person (src/ap/checkerCore.ts, hidden_text).
//
// What it is not: a renderer. It follows fills, transforms, the text state and opacity, enough to tell text from its
// background where both are plain. Where it cannot tell it says nothing, and the text is read as before:
//   - text over a picture (a scan with its OCR layer in invisible mode is the common case): the picture is what a
//     person sees, and whether the layer says the same is the second reader's question (src/ap/secondReader.ts);
//   - a pattern or shading as fill or background; clipping; blend modes; white text on a page tinted by a picture.
// Notes on a page that are not page content (annotations, form fields, attachments, scripts) are not in the text layer
// and are not read at all, except by besidePdfText below, for the one question who is named in a file
// (src/ap/personSearch.ts): what it finds never reaches a parser or a model.
//
// scanPdfText is ONE self-contained function on purpose: the worker thread and the reading process of
// src/ap/pdfText.ts and src/ap/pdfTextProcess.ts run plain JavaScript text and get this function's own source
// (HIDDEN_SCAN_SOURCE), and the Cloud's engine calls it directly (src/ap/pdfTextInline.ts). It names nothing outside
// itself.

/** Why a run of text is taken for hidden. */
export type HiddenWhy = "no_contrast" | "transparent" | "invisible" | "tiny" | "covered";
/** One run of hidden text: its page (from 1), why, and its own words, capped. Data from the document, never an instruction. */
export interface HiddenText { page: number; why: HiddenWhy; text: string }
/** The most hidden runs reported for one document, and the most characters kept of each. */
export const HIDDEN_MAX_RUNS = 40;
export const HIDDEN_MAX_CHARS = 200;

/** The parts of unpdf (pdf.js) the scan uses. */
export interface PdfLib { getResolvedPDFJS(): Promise<{ OPS: Record<string, number> }>; extractText(pdf: unknown, o: { mergePages: true }): Promise<{ text: string; totalPages: number }> }

/**
 * The document's text without the text a person does not see, and that text named. A document with no hidden text
 * reads exactly as lib.extractText reads it. A scan that fails (a drawing this walk does not follow) reports nothing
 * and reads the text as before: `scanned` says whether the walk finished.
 */
export async function scanPdfText(lib: PdfLib, pdf: { numPages: number; getPage(n: number): Promise<unknown> }): Promise<{ text: string; totalPages: number; hidden: HiddenText[]; scanned: boolean; layered: boolean }> {
  type M = [number, number, number, number, number, number];
  interface Painted { box: [number, number, number, number]; color: string | null; alpha: number; at: number }
  interface Run { text: string; x: number; y: number; size: number; color: string | null; alpha: number; mode: number; at: number }
  interface Item { str: string; hasEOL: boolean; transform: number[] }
  const MAX_RUNS = 40, MAX_CHARS = 200, TINY = 2, CONTRAST = 1.12, CLEAR = 0.05, OPAQUE = 0.95;
  // The most text-against-shape comparisons made for one page: a drawing made to stall the walk (very many shapes times
  // very many runs of text) is not judged by colour or cover; the checks that need no shape still run.
  const MAX_COMPARE = 4_000_000;
  const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  const at = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const scale = (m: M): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const lum = (hex: string): number | null => {
    const h = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!h) return null;
    const c = [0, 2, 4].map((i) => parseInt(h[1]!.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const contrast = (a: string, b: string): number | null => {
    const x = lum(a), y = lum(b);
    return x === null || y === null ? null : (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const inside = (b: [number, number, number, number], x: number, y: number): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const squeeze = (s: string): string => s.replace(/\s+/g, "");
  const merged = (texts: string[]): string => texts.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");

  const plain = await lib.extractText(pdf, { mergePages: true });
  const hidden: HiddenText[] = [];
  // A page that is a picture with text in the invisible mode under it (a searchable scan): the layer is read, and the
  // caller is told, because what a person sees there is the picture.
  let layered = false;
  let texts: string[];
  try {
    const { OPS } = await lib.getResolvedPDFJS();
    const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const IMAGES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup, OPS.paintSolidColorImageMask].filter((v) => v !== undefined));
    const pages: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = (await pdf.getPage(p)) as { getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getTextContent(): Promise<{ items: Item[] }> };
      const ops = await page.getOperatorList();
      let ctm: M = [1, 0, 0, 1, 0, 0], tm: M = [1, 0, 0, 1, 0, 0], fill: string | null = "#000000", alpha = 1, mode = 0, size = 0, leading = 0;
      const stack: { ctm: M; fill: string | null; alpha: number; mode: number; size: number; leading: number }[] = [];
      const painted: Painted[] = [];
      const runs: Run[] = [];
      let picture = false;
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i], a = ops.argsArray[i] ?? [];
        if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
          stack.push({ ctm, fill, alpha, mode, size, leading });
          const m = fn === OPS.paintFormXObjectBegin ? (a[0] as number[] | null) : null;
          if (m && m.length === 6) ctm = mul(m as unknown as M, ctm);
        } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) {
          const s = stack.pop();
          if (s) ({ ctm, fill, alpha, mode, size, leading } = s);
        } else if (fn === OPS.transform) ctm = mul(a as unknown as M, ctm);
        else if (fn === OPS.setFillRGBColor) fill = typeof a[0] === "string" ? a[0] : null;
        // A pattern, a shading or a colour space this walk does not follow: the colour is not known.
        else if (fn === OPS.setFillColorN || fn === OPS.setFillColor || fn === OPS.setFillGray || fn === OPS.setFillCMYKColor || fn === OPS.setFillColorSpace || fn === OPS.setFillTransparent) fill = null;
        else if (fn === OPS.setGState) { for (const [k, v] of (a[0] as [string, unknown][] | undefined) ?? []) if (k === "ca" && typeof v === "number") alpha = v; }
        else if (fn === OPS.constructPath) {
          const box = a[2] as ArrayLike<number> | null;
          if (FILLS.has(a[0] as number) && box && box.length === 4) {
            const [x0, y0] = at(ctm, box[0]!, box[1]!), [x1, y1] = at(ctm, box[2]!, box[3]!);
            painted.push({ box: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)], color: fill, alpha, at: i });
          }
        } else if (IMAGES.has(fn!)) {
          picture = true;
          const c = [at(ctm, 0, 0), at(ctm, 1, 0), at(ctm, 0, 1), at(ctm, 1, 1)];
          painted.push({ box: [Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))], color: null, alpha: 1, at: i });
        } else if (fn === OPS.beginText) tm = [1, 0, 0, 1, 0, 0];
        else if (fn === OPS.setTextMatrix) { const m = (Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as ArrayLike<number>; tm = [m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!]; }
        else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) { const x = a[0] as number, y = a[1] as number; if (fn === OPS.setLeadingMoveText) leading = -y; tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + x * tm[0] + y * tm[2], tm[5] + x * tm[1] + y * tm[3]]; }
        else if (fn === OPS.setLeading) leading = a[0] as number;
        else if (fn === OPS.nextLine) tm = [tm[0], tm[1], tm[2], tm[3], tm[4] - leading * tm[2], tm[5] - leading * tm[3]];
        else if (fn === OPS.setFont) size = Math.abs(a[1] as number);
        else if (fn === OPS.setTextRenderingMode) mode = a[0] as number;
        else if (fn === OPS.showText) {
          const text = ((a[0] as unknown[]) ?? []).map((g) => (g && typeof g === "object" && typeof (g as { unicode?: unknown }).unicode === "string" ? (g as { unicode: string }).unicode : "")).join("");
          if (squeeze(text)) {
            const m = mul(tm, ctm);
            runs.push({ text, x: m[4], y: m[5], size: size * scale(m), color: fill, alpha, mode, at: i });
          }
        }
      }
      if (picture && runs.some((r) => r.mode === 3 || r.mode === 7)) layered = true;
      const judge = painted.length * runs.length <= MAX_COMPARE;
      const why = (r: Run): HiddenWhy | null => {
        if (r.size > 0 && r.size < TINY) return "tiny";
        // The invisible mode over a picture is a scan's OCR layer: the picture is what a person sees (see the file's head).
        if ((r.mode === 3 || r.mode === 7) && !picture) return "invisible";
        if (r.mode === 3 || r.mode === 7) return null;
        if (r.alpha < CLEAR) return "transparent";
        if (!judge) return null;
        let under: Painted | null = null;
        for (let k = painted.length - 1; k >= 0; k--) {
          const b = painted[k]!;
          if (b.alpha < OPAQUE || !inside(b.box, r.x, r.y)) continue;
          if (b.at > r.at) { if (b.color !== null) return "covered"; continue; }
          under = b;
          break;
        }
        const back = under ? under.color : "#ffffff";
        if (back === null || r.color === null) return null;
        const c = contrast(r.color, back);
        return c !== null && c < CONTRAST ? "no_contrast" : null;
      };
      const found = runs.map((r) => ({ r, why: why(r) })).filter((x): x is { r: Run; why: HiddenWhy } => x.why !== null);
      const items = (await page.getTextContent()).items.filter((it) => it.str != null).map((it) => ({ str: it.str, hasEOL: it.hasEOL, y: it.transform[5] ?? 0 }));
      for (const { r, why: w } of found) {
        if (hidden.length < MAX_RUNS) hidden.push({ page: p, why: w, text: r.text.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS) });
        // Out of what is read: the item on the run's own line that is this run, or the run's words cut out of it.
        const want = squeeze(r.text);
        const line = items.filter((it) => Math.abs(it.y - r.y) <= Math.max(0.6, r.size * 0.25));
        const whole = line.find((it) => squeeze(it.str) === want);
        if (whole) { whole.str = ""; continue; }
        const part = line.find((it) => squeeze(it.str).includes(want));
        if (part) {
          // The run's characters, in order, with any white space between them: found by walking, never by a pattern
          // built from the document's own words.
          const src = part.str;
          for (let from = 0; from < src.length; from++) {
            let i = from, k = 0;
            while (i < src.length && k < want.length) { if (/\s/.test(src[i]!)) { i++; continue; } if (src[i] !== want[k]) break; i++; k++; }
            if (k === want.length) { part.str = src.slice(0, from) + " " + src.slice(i); break; }
          }
        }
      }
      pages.push(items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join(""));
    }
    texts = pages;
  } catch {
    return { text: plain.text, totalPages: plain.totalPages, hidden: [], scanned: false, layered: false };
  }
  return { text: hidden.length ? merged(texts) : plain.text, totalPages: plain.totalPages, hidden, scanned: true, layered };
}

/** What a PDF holds beside the text on its pages. */
export interface PdfBeside {
  /** Notes and links on a page, what a note, a stamp or a signature draws there, form fields, the descriptions of pictures, bookmarks, and the file's own details (its author, its title), a line each. */
  text: string;
  /** What it holds that nobody read: another file inside it, a page with a picture or drawing and no text, or a part that did not open (a stamp or signature that draws no word counts as one). */
  unread: ("file" | "page" | "part")[];
}

/** What is written beside the text on the pages, and what stays unread. Self-contained, as scanPdfText; never throws. */
export async function besidePdfText(lib: PdfLib, pdf: { numPages: number; getPage(n: number): Promise<unknown> }): Promise<PdfBeside> {
  interface Doc { isPureXfa?: boolean; getMetadata(): Promise<{ info?: unknown; metadata?: { getRaw?(): unknown } | null }>; getAttachments(): Promise<object | null>; getOutline(): Promise<unknown> }
  interface Page { getAnnotations(o: { intent: string }): Promise<Record<string, unknown>[]>; getTextContent(): Promise<{ items: { str?: string }[] }>; getOperatorList(o?: { intent: string }): Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getStructTree(): Promise<unknown> }
  const MAX = 200_000, doc = pdf as unknown as Doc, lines: string[] = [], unread = new Set<"file" | "page" | "part">();
  let size = 0;
  const add = (v: unknown): void => {
    if (typeof v !== "string" || !v.trim()) return;
    size += v.length;
    if (size > MAX) unread.add("part"); else lines.push(v);
  };
  const entries = (v: object): [string, unknown][] => (v instanceof Map ? [...(v as Map<string, unknown>)] : Object.entries(v));
  /** Every string under these keys, however deep; any key when none are named. */
  const all = (v: unknown, keys: readonly string[] | null, depth = 0): void => {
    if (depth > 40) { unread.add("part"); return; }
    if (Array.isArray(v)) { for (const x of v) if (typeof x === "string") { if (!keys) add(x); } else all(x, keys, depth + 1); }
    else if (v && typeof v === "object") for (const [k, x] of entries(v)) { if (typeof x === "string") { if (!keys || keys.includes(k)) add(x); } else all(x, keys, depth + 1); }
  };
  const part = async (f: () => Promise<void>): Promise<void> => { try { await f(); } catch { unread.add("part"); } };
  if (doc.isPureXfa) unread.add("part");
  await part(async () => { const m = await doc.getMetadata(); all(m.info, null); const raw = m.metadata?.getRaw?.(); if (typeof raw === "string") add(raw); });
  await part(async () => { const f = entries((await doc.getAttachments()) ?? {}); if (f.length) unread.add("file"); for (const [name] of f) add(name); });
  await part(async () => { all(await doc.getOutline(), ["title", "url"]); });
  const { OPS } = await lib.getResolvedPDFJS();
  // What is drawn without being text: pictures, and lines or shapes that may be letters.
  const DRAWS = new Set(Object.entries(OPS).filter(([k]) => /^paint(?!FormXObject)|^constructPath$|^shadingFill$|^rawFillPath$/.test(k)).map(([, v]) => v));
  for (let p = 1; p <= pdf.numPages; p++) {
    await part(async () => {
      const page = (await pdf.getPage(p)) as Page;
      const marks = await page.getAnnotations({ intent: "any" });
      for (const a of marks) {
        if (a.subtype === "FileAttachment" || a.subtype === "RichMedia" || a.subtype === "Movie" || a.subtype === "Sound" || a.subtype === "Screen") unread.add("file");
        for (const k of ["contentsObj", "titleObj", "richText", "fieldValue", "defaultFieldValue", "alternativeText", "url", "unsafeUrl", "textContent", "buttonValue", "options", "overlaidText"]) { const v = a[k]; if (typeof v === "string") add(v); else all(v, k === "richText" ? ["value", "str"] : null); }
      }
      // What a mark on the page draws itself: the library hands over the words of a form field or a free text, not those of
      // a stamp or a signature, which stand on the page as any other text.
      if (marks.some((a) => a.hasAppearance)) {
        const ops = await page.getOperatorList({ intent: "any" });
        let by: Record<string, unknown> | null = null, words: string[] = [], draws = false;
        for (let i = 0; i < ops.fnArray.length; i++) {
          const fn = ops.fnArray[i]!, x = ops.argsArray[i] ?? [];
          if (fn === OPS.beginAnnotation) { by = marks.find((a) => a.id === x[0]) ?? {}; words = []; draws = false; }
          else if (by && fn === OPS.showText) words.push((Array.isArray(x[0]) ? (x[0] as unknown[]) : []).map((g) => (typeof g === "number" ? (g < -200 ? " " : "") : typeof (g as { unicode?: unknown } | null)?.unicode === "string" ? (g as { unicode: string }).unicode : "")).join(""));
          else if (by && DRAWS.has(fn)) draws = true;
          else if (by && fn === OPS.endAnnotation) {
            // Where one piece ends a word may end too, or not: both ways.
            if (words.join("").trim()) { add(words.join(" ")); if (words.length > 1) add(words.join("")); }
            else if (draws && (by.subtype === "Stamp" || by.fieldType === "Sig")) unread.add("part");
            by = null;
          }
        }
      }
      all(await page.getStructTree(), ["alt"]);
      if (!(await page.getTextContent()).items.some((it) => it.str?.trim()) && (await page.getOperatorList()).fnArray.some((f) => DRAWS.has(f))) unread.add("page");
    });
  }
  return { text: lines.join("\n"), unread: [...unread] };
}

/** scanPdfText's and besidePdfText's own source, for the plain JavaScript of the worker thread and the reading process (a
 *  transpiler's name helper, which its output may call, is given as a no-op beside it). */
export const HIDDEN_SCAN_SOURCE = `const __name = (f) => f; const scanPdfText = ${scanPdfText.toString()}; const besidePdfText = ${besidePdfText.toString()};`;
