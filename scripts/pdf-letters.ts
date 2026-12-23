// The letters of Purser's own PDFs: writes cloud/src/pdfLetters.gen.ts. Run once, and again when the typeface changes:
//   npx tsx scripts/pdf-letters.ts
//
// The site's typeface is a variable woff2 (src/ui/mona-sans.woff2), and the Worker carries no font engine to embed one
// (cloud/wrangler.jsonc swaps fontkit for a stub). So the work is done here, once: the outlines of the letters a
// statement needs, in two weights, become two small static TrueType programs, already deflated, that a PDF takes as they
// are (cloud/src/savingsPdf.ts puts them in with pdfkit's own objects). Real text, not pictures of it: it can be
// selected, searched and read aloud. Beside them the widths and the kerning, which the page is laid out with.
//
// The licence (SIL OFL 1.1, src/ui/mona-sans-LICENSE.txt) allows this: a changed version stays under the same licence,
// keeps the copyright line and does not use the reserved name, so the programs are named PurserText and PurserStrong.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

interface Glyph { advanceWidth: number; path: { commands: { command: string; args: number[] }[] } }
interface Font { getVariation(o: { wght: number; wdth: number }): Font; layout(s: string): { glyphs: Glyph[]; positions: { xAdvance: number }[] }; glyphForCodePoint(c: number): Glyph; hasGlyphForCodePoint(c: number): boolean; ascent: number; descent: number; capHeight: number }

const HERE = new URL(".", import.meta.url);
const fromPdfkit = createRequire(createRequire(import.meta.url).resolve("pdfkit"));
const CUTS = { text: { wght: 430, wdth: 100, name: "PurserText" }, strong: { wght: 630, wdth: 100, name: "PurserStrong" } } as const;

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)).join("");
/** What a byte of the PDF's text stands for: byte 32 is the first. ASCII, the Latin-1 letters, then the marks a statement uses. */
const LETTERS = range(0x20, 0x7e) + range(0xc0, 0xff).replace("×", "").replace("÷", "") + "Œœı" + "“”‘’„‚–—…•·€£§°×÷−";
/**
 * After them, the ten figures in one width, for columns: the text's own, each in the middle of the same space. (The
 * typeface's own set of one width has a struck zero and a footed one, which read as code and not as money.)
 */
const DIGITS = "0123456789", DIGIT_WIDTH = 612;
const FIRST = 32, TAB_FIRST = FIRST + LETTERS.length;
if (TAB_FIRST + 10 > 256) throw new Error("More letters than one byte can name");

const u16 = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2)); return b; };
const u32 = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };

interface Pt { x: number; y: number; on: boolean }
/** An outline as TrueType's contours: whole units, no closing point twice, no point the format already implies. */
function contours(g: Glyph): Pt[][] {
  const out: Pt[][] = [];
  for (const { command, args } of g.path.commands) {
    const p = args.map((v) => Math.round(v)), now = out[out.length - 1];
    if (command === "moveTo") out.push([{ x: p[0]!, y: p[1]!, on: true }]);
    else if (command === "lineTo") now!.push({ x: p[0]!, y: p[1]!, on: true });
    else if (command === "quadraticCurveTo") now!.push({ x: p[0]!, y: p[1]!, on: false }, { x: p[2]!, y: p[3]!, on: true });
    else if (command !== "closePath") throw new Error(`An outline command TrueType has not: ${command}`);
  }
  return out.map((c) => {
    const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
    let pts = c.filter((p, i) => !(i && p.on && c[i - 1]!.on && same(p, c[i - 1]!)));
    if (pts.length > 1 && same(pts[0]!, pts[pts.length - 1]!) && pts[pts.length - 1]!.on) pts = pts.slice(0, -1);
    return pts.filter((p, i) => { const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[(i + 1) % pts.length]!; return !(i && p.on && !a.on && !b.on && a.x + b.x === 2 * p.x && a.y + b.y === 2 * p.y); });
  }).filter((c) => c.length > 2);
}

function glyf(cs: Pt[][]): { data: Buffer; points: number; contours: number; box: number[] } {
  if (!cs.length) return { data: Buffer.alloc(0), points: 0, contours: 0, box: [0, 0, 0, 0] };
  const all = cs.flat(), xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  let n = -1, px = 0, py = 0;
  const ends = cs.map((c) => (n += c.length)), flags: number[] = [], dx: Buffer[] = [], dy: Buffer[] = [];
  const delta = (d: number, short: number, same: number, to: Buffer[]) => {
    if (d === 0) return same;
    if (Math.abs(d) < 256) { to.push(Buffer.from([Math.abs(d)])); return short | (d > 0 ? same : 0); }
    to.push(u16(d)); return 0;
  };
  all.forEach((p, i) => { flags.push((p.on ? 1 : 0) | (i ? 0 : 0x40) | delta(p.x - px, 2, 16, dx) | delta(p.y - py, 4, 32, dy)); px = p.x; py = p.y; });
  const packed: number[] = [];
  for (let i = 0; i < flags.length;) { let r = 1; while (r < 256 && flags[i + r] === flags[i]) r++; if (r > 2) packed.push(flags[i]! | 8, r - 1); else for (let k = 0; k < r; k++) packed.push(flags[i]!); i += r; }
  const data = Buffer.concat([u16(cs.length, ...box), u16(...ends), u16(0), Buffer.from(packed), ...dx, ...dy]);
  return { data: data.length % 2 ? Buffer.concat([data, Buffer.alloc(1)]) : data, points: all.length, contours: cs.length, box };
}

/** A static TrueType program with one byte per glyph: its cmap answers the PDF's own bytes, so no encoding is needed. */
function program(name: string, glyphs: Glyph[], f: Font): Buffer {
  const drawn = [glyf([[{ x: 60, y: 0, on: true }, { x: 60, y: 700, on: true }, { x: 440, y: 700, on: true }, { x: 440, y: 0, on: true }]]), ...glyphs.map((g) => glyf(contours(g)))];
  const adv = [500, ...glyphs.map((g) => Math.round(g.advanceWidth))], count = drawn.length;
  let at = 0; const loca = [0, ...drawn.map((d) => (at += d.data.length))].map((v) => v / 2);
  const box = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...drawn.map((d) => d.box[i]!)));
  const bytes = Buffer.alloc(256); glyphs.forEach((_, i) => { bytes[FIRST + i] = i + 1; });
  const mac = Buffer.concat([u16(0, 262, 0), bytes]);
  const last = 0xf000 + FIRST + glyphs.length - 1, sym = u16(4, 32, 0, 4, 4, 1, 0, last, 0xffff, 0, 0xf000 + FIRST, 0xffff, 1 - (0xf000 + FIRST), 1, 0, 0);
  const str = Buffer.from(name, "latin1"), wide = Buffer.from([...name].flatMap((c) => [0, c.charCodeAt(0)])), copy = Buffer.from("Copyright 2022 The Mona Sans Project Authors (https://github.com/github/mona-sans). SIL Open Font License 1.1.", "latin1");
  const copyWide = Buffer.from([...copy].flatMap((c) => [0, c]));
  const names = [[0, copy, copyWide], [1, str, wide], [2, Buffer.from("Regular"), Buffer.from([..."Regular"].flatMap((c) => [0, c.charCodeAt(0)]))], [4, str, wide], [6, str, wide]] as [number, Buffer, Buffer][];
  let off = 0; const store: Buffer[] = [];
  const recs = [...names.map(([id, a]) => ({ p: [1, 0, 0], id, b: a })), ...names.map(([id, , b]) => ({ p: [3, 1, 0x409], id, b }))].map(({ p, id, b }) => { const r = u16(...p, id, b.length, off); off += b.length; store.push(b); return r; });
  const hhea = Buffer.concat([u32(0x10000), u16(f.ascent, f.descent, 0, Math.max(...adv), box[0]!, 0, box[2]!, 1, 0, 0, 0, 0, 0, 0, 0, count)]);
  const os2 = Buffer.concat([u16(4, 560, name.endsWith("Strong") ? 600 : 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0), Buffer.alloc(10), u32(3, 0, 0, 0), Buffer.from("PRSR"), u16(0x40, FIRST, 0xffff, f.ascent, f.descent, 0, 1100, 330), u32(1, 0), u16(517, f.capHeight, 0, 32, 2)]);
  const tables: [string, Buffer][] = [
    ["OS/2", os2], ["cmap", Buffer.concat([u16(0, 2, 1, 0), u32(20), u16(3, 0), u32(20 + mac.length), mac, sym])],
    ["glyf", Buffer.concat(drawn.map((d) => d.data))],
    ["head", Buffer.concat([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(0x000b, 1000), Buffer.alloc(16), u16(...box, 0, 8, 2, 0, 0)])],
    ["hhea", hhea], ["hmtx", Buffer.concat(adv.map((a, i) => u16(a, drawn[i]!.box[0]!)))], ["loca", u16(...loca)],
    ["maxp", Buffer.concat([u32(0x10000), u16(count, Math.max(...drawn.map((d) => d.points)), Math.max(...drawn.map((d) => d.contours)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)])],
    ["name", Buffer.concat([u16(0, recs.length, 6 + recs.length * 12), ...recs, ...store])], ["post", u32(0x30000, 0, 0xff9c0032, 0, 0, 0, 0, 0)],
  ];
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const sum = (b: Buffer) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + b.readUInt32BE(i)) >>> 0; return s; };
  const n = tables.length, e = Math.floor(Math.log2(n)); let pos = 12 + n * 16;
  const dir = tables.map(([tag, b]) => { const r = Buffer.concat([Buffer.from(tag), u32(sum(pad(b)), pos, b.length)]); pos += pad(b).length; return r; });
  const file = Buffer.concat([u32(0x10000), u16(n, 16 << e, e, n * 16 - (16 << e)), ...dir, ...tables.map(([, b]) => pad(b))]);
  const head = tables.slice(0, 3).reduce((a, [, b]) => a + pad(b).length, 12 + n * 16);
  file.writeUInt32BE((0xb1b0afba - sum(file)) >>> 0, head + 8);
  return file;
}

/** Kerning between plain letters and the marks around them; an accented letter kerns as its plain one, a hyphen and a figure not at all (they would read as the number). Pairs under 8 units are left out. */
const KERNED = range(0x41, 0x5a) + range(0x61, 0x7a) + ".,:;'’”“„/";
function kerning(f: Font): Record<string, string> {
  const out: Record<string, string> = {}, alone = new Map([...KERNED].map((c) => [c, f.layout(c).positions[0]!.xAdvance]));
  for (const a of KERNED) {
    let s = "";
    for (const b of KERNED) { const l = f.layout(a + b); if (l.glyphs.length !== 2) continue; const k = Math.round(l.positions[0]!.xAdvance - alone.get(a)!); if (Math.abs(k) >= 8) s += `${b}${k}`; }
    if (s) out[a] = s;
  }
  return out;
}

export function pdfLettersFile(): string {
  const base = (fromPdfkit("fontkit") as { openSync(p: string): Font }).openSync(fileURLToPath(new URL("../src/ui/mona-sans.woff2", HERE)));
  for (const c of LETTERS) if (!base.hasGlyphForCodePoint(c.codePointAt(0)!)) throw new Error(`The typeface has no ${c}`);
  const cuts = Object.entries(CUTS).map(([cut, { name, wght, wdth }]) => {
    const f = base.getVariation({ wght, wdth });
    const of = (c: string) => f.glyphForCodePoint(c.codePointAt(0)!);
    const even = (g: Glyph): Glyph => { const by = Math.round((DIGIT_WIDTH - g.advanceWidth) / 2); return { advanceWidth: DIGIT_WIDTH, path: { commands: g.path.commands.map(({ command, args }) => ({ command, args: args.map((v, i) => (i % 2 ? v : v + by)) })) } }; };
    const glyphs = [...[...LETTERS].map(of), ...[...DIGITS].map((c) => even(of(c)))];
    const file = program(name, glyphs, f);
    return `  ${cut}: {\n    name: ${JSON.stringify(name)}, bytes: ${file.length},\n    widths: ${JSON.stringify(glyphs.map((g) => Math.round(g.advanceWidth)))},\n    kern: ${JSON.stringify(kerning(f))},\n    file: ${JSON.stringify(deflateSync(file, { level: 9 }).toString("base64"))},\n  },`;
  });
  return `// Generated by scripts/pdf-letters.ts from src/ui/mona-sans.woff2. Do not edit.
// The letters of Purser's own PDFs in two weights: a static TrueType program each (deflated, in base64), its widths in
// thousandths of the size, and its kerning (after a letter: the next one and by how much it moves).
//
// Derived from Mona Sans, Copyright 2022 The Mona Sans Project Authors (https://github.com/github/mona-sans), under the
// SIL Open Font License 1.1 (src/ui/mona-sans-LICENSE.txt), and still under that licence. The reserved name is not used.
/** What a byte of the text stands for, from byte ${FIRST}; after them, from \`tabular\`, the figures 0 to 9 in one width. */
export const PDF_LETTERS = { first: ${FIRST}, tabular: ${TAB_FIRST}, letters: ${JSON.stringify(LETTERS)}, ascent: ${base.ascent}, descent: ${base.descent}, cap: ${base.capHeight} } as const;
export interface PdfCut { name: string; bytes: number; widths: number[]; kern: Record<string, string>; file: string }
export const PDF_CUTS: Record<"text" | "strong", PdfCut> = {
${cuts.join("\n")}
};
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = pdfLettersFile();
  writeFileSync(new URL("../cloud/src/pdfLetters.gen.ts", HERE), out);
  console.log(`cloud/src/pdfLetters.gen.ts: ${out.length} bytes`);
}
