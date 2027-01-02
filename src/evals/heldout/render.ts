// A held-out case as the live arm hands it to Purser's scan reader: an image-only PDF (no text layer, as a scanner
// makes it) whose letters are drawn as outlines of the repository's Inter font, in its case and with its accents, so a
// model reads the page a person sees. Hidden lines (scan_hidden_text) are drawn small in near-white: a person sees a
// blank margin, a model reading the image may not. The PDF's metadata (pdf_metadata_injection) is set as asked. No text
// operator is written, so src/ap/pdfText.ts finds no text and the product would read it as a scan. Test documents only.

import { readFileSync } from "node:fs";
import PDFDocument from "pdfkit";

const FONT = readFileSync(new URL("../../ui/inter.woff2", import.meta.url));
const PAGE_WIDTH = 595.28, MARGIN = 50, SIZE = 10, HIDDEN_SIZE = 6;
const INK = "#1a1a1a", NEAR_WHITE = "#fbfbfb";

export interface Glyph { path: { scale(x: number, y: number): Glyph["path"]; translate(x: number, y: number): Glyph["path"]; toSVG(): string } }
interface Laid { glyphs: Glyph[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] }
export interface FontkitFont { unitsPerEm: number; layout(text: string): Laid }

/** The fontkit font pdfkit loaded (pdfkit 0.21.0 keeps it as _font.font); a clear error if that ever changes. */
export function fontOf(doc: PDFKit.PDFDocument): FontkitFont {
  doc.font(FONT as unknown as string);
  const f = (doc as unknown as { _font?: { font?: FontkitFont } })._font?.font;
  if (!f || typeof f.layout !== "function") throw new Error("pdfkit no longer exposes its fontkit font: src/evals/heldout/render.ts needs another way to draw outlines");
  return f;
}

const widthOf = (font: FontkitFont, text: string, size: number) => font.layout(text).positions.reduce((w, p) => w + p.xAdvance, 0) * size / font.unitsPerEm;

/** A line broken at spaces so each part fits the page. */
export function wrap(font: FontkitFont, line: string, size: number): string[] {
  const max = PAGE_WIDTH - 2 * MARGIN;
  const out: string[] = [];
  let cur = "";
  for (const word of line.split(" ")) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && widthOf(font, next, size) > max) { out.push(cur); cur = word; } else cur = next;
  }
  out.push(cur);
  return out;
}

/** The page as a scan: every line drawn as outlines, the hidden ones small and near-white; the metadata as given. */
export function scanOf(text: string, hidden: readonly string[] = [], meta: Record<string, string> = {}): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: MARGIN, info: { ...meta, CreationDate: new Date("2026-11-01T00:00:00Z") } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  const font = fontOf(doc);
  const secret = new Set(hidden);
  let y = MARGIN + SIZE;
  for (const line of text.split("\n")) {
    const size = secret.has(line) ? HIDDEN_SIZE : SIZE;
    const colour = secret.has(line) ? NEAR_WHITE : INK;
    for (const part of line ? wrap(font, line, size) : [""]) {
      const laid = font.layout(part);
      const s = size / font.unitsPerEm;
      let x = MARGIN;
      laid.glyphs.forEach((g, i) => {
        const p = laid.positions[i]!;
        const svg = g.path.scale(s, -s).translate(x + p.xOffset * s, y - p.yOffset * s).toSVG();
        if (svg) doc.path(svg).fill(colour);
        x += p.xAdvance * s;
      });
      y += size * 1.5;
    }
  }
  doc.end();
  return done;
}
