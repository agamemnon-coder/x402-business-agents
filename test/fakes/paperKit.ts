// PDFs written by hand, object by object, for what no drawing library makes: a font whose table of letters is missing or says
// something else than the font draws, a page turned or cropped, a layer that is off, a note, a field, an attached file. Each is
// small, made up and the same every time. The digits are drawn (from Liberation Sans, SIL OFL), so a font can be written into the file.
import { deflateSync, inflateSync } from "node:zlib";

/** A font: Helvetica in its own code page (H, bold B), any script's letters by a table and no outlines (U), or the digits' own outlines in a TrueType file (E) or drawn as pictures (P). */
export type Face = "H" | "B" | "U" | "E" | "P";
/** One piece of text: from the left and from the top of the page, in points. `set`: what is set just before it; `m`: its own matrix, in place of the size. */
export interface Say { x: number; y: number; s: string; size?: number; f?: Face; ink?: string; right?: boolean; set?: string; end?: string; m?: string }
export interface PageOf { say: (Say | string)[]; box?: string; crop?: string; turn?: number; annots?: string[]; res?: string; keys?: string }
export interface FileOf {
  pages: PageOf[]; catalog?: string; info?: string; packed?: boolean;
  /** Objects by number, from 100 on. */
  more?: Record<number, string | Buffer>;
  /** The table of letters of a font says these in place of those ("1": "9"); null: the font has no table. */
  says?: Partial<Record<Face, Record<string, string> | null>>;
  /** Letters that this font draws as nothing at all. */
  blank?: string;
  /** The font of small pictures counts sixty-four to its size, not a thousand, as a font of dots does. */
  coarse?: true;
}

/** The outlines of the digits: each piece of the drawing after "|", its points, "~" one the curve bends towards. */
const DIGITS: Record<string, string> = {
  0: "|517,344 ~517,172 456,81 ~396,-10 277,-10 ~158,-10 99,81 ~39,171 39,344 ~39,521 97,610 ~155,698 280,698 ~401,698 459,609 ~517,520 517,344|428,344 ~428,493 393,560 ~359,627 280,627 ~199,627 163,561 ~128,495 128,344 ~128,198 164,130 ~200,62 278,62 ~355,62 392,131 ~428,201 428,344",
  1: "|76,0 76,75 251,75 251,604 96,493 96,576 259,688 340,688 340,75 507,75 507,0",
  2: "|50,0 50,62 ~75,119 111,163 ~147,207 187,242 ~226,277 265,308 ~304,338 335,368 ~366,398 385,432 ~405,465 405,507 ~405,563 372,595 ~338,626 279,626 ~223,626 187,595 ~150,565 144,510 54,518 ~64,601 124,649 ~185,698 279,698 ~383,698 439,649 ~495,600 495,510 ~495,470 477,430 ~458,391 422,351 ~386,312 284,229 ~228,183 195,146 ~162,109 147,75 506,75 506,0",
  3: "|512,190 ~512,95 452,42 ~391,-10 279,-10 ~174,-10 112,37 ~50,84 38,177 129,185 ~146,63 279,63 ~345,63 383,96 ~421,128 421,193 ~421,249 378,281 ~334,312 253,312 203,312 203,388 251,388 ~323,388 363,420 ~403,451 403,507 ~403,562 370,594 ~338,626 274,626 ~216,626 180,596 ~144,566 138,512 50,519 ~60,604 120,651 ~180,698 275,698 ~378,698 436,650 ~493,602 493,516 ~493,450 456,409 ~419,368 349,353 349,351 ~426,343 469,299 ~512,256 512,190",
  4: "|430,156 430,0 347,0 347,156 23,156 23,224 338,688 430,688 430,225 527,225 527,156|347,589 ~346,586 333,563 ~321,540 314,531 138,271 112,235 104,225 347,225",
  5: "|514,224 ~514,115 449,53 ~385,-10 270,-10 ~174,-10 115,32 ~56,74 40,154 129,164 ~157,62 272,62 ~343,62 383,105 ~423,147 423,222 ~423,287 383,327 ~342,367 274,367 ~238,367 208,356 ~177,345 146,318 60,318 83,688 474,688 474,613 163,613 150,395 ~207,439 292,439 ~394,439 454,379 ~514,320 514,224",
  6: "|512,225 ~512,116 453,53 ~394,-10 290,-10 ~174,-10 112,77 ~51,163 51,328 ~51,507 115,603 ~179,698 297,698 ~453,698 493,558 409,543 ~383,627 296,627 ~221,627 179,557 ~138,487 138,354 ~162,398 206,422 ~249,445 305,445 ~400,445 456,385 ~512,326 512,225|423,221 ~423,296 386,336 ~350,377 284,377 ~223,377 185,341 ~147,305 147,242 ~147,163 186,112 ~226,61 287,61 ~351,61 387,104 ~423,146 423,221",
  7: "|506,617 ~400,456 357,364 ~313,273 292,184 ~270,95 270,0 178,0 ~178,132 234,278 ~290,423 421,613 51,613 51,688 506,688",
  8: "|513,192 ~513,97 452,43 ~392,-10 278,-10 ~168,-10 106,42 ~43,95 43,191 ~43,258 82,304 ~121,350 181,360 181,362 ~125,375 92,419 ~60,463 60,522 ~60,601 118,649 ~177,698 276,698 ~378,698 437,650 ~496,603 496,521 ~496,462 463,418 ~430,374 374,363 374,361 ~439,350 476,305 ~513,260 513,192|404,516 ~404,633 276,633 ~214,633 182,604 ~149,574 149,516 ~149,457 183,426 ~216,395 277,395 ~339,395 372,424 ~404,452 404,516|421,200 ~421,264 383,297 ~345,329 276,329 ~209,329 172,294 ~134,259 134,198 ~134,56 279,56 ~351,56 386,91 ~421,125 421,200",
  9: "|509,358 ~509,181 444,85 ~379,-10 260,-10 ~179,-10 131,24 ~82,58 61,134 145,147 ~171,61 261,61 ~337,61 378,131 ~420,202 422,332 ~402,288 355,261 ~308,235 251,235 ~158,235 103,298 ~47,362 47,467 ~47,575 107,636 ~168,698 276,698 ~391,698 450,613 ~509,528 509,358|413,443 ~413,526 375,576 ~337,627 273,627 ~209,627 173,584 ~136,541 136,467 ~136,392 173,348 ~209,304 272,304 ~310,304 343,322 ~375,339 394,371 ~413,402 413,443",
  ".": "|90,0 90,105 186,105 186,0", ",": "|110,-110 170,0 110,0 110,100 200,100 200,0", "-": "|45,230 45,310 288,310 288,230",
};
/** A drawing's pieces, each a row of points: on the line, or one a curve bends towards. */
const pieces = (c: string, blank: string): { x: number; y: number; on: boolean }[][] => (blank.includes(c) ? "" : DIGITS[c] ?? (c === " " ? "" : "|60,0 60,500 440,500 440,0")).split("|").slice(1).map((p) => {
  const all = p.trim().split(/\s+/).map((q) => { const [x, y] = q.replace("~", "").split(",").map(Number); return { x: x!, y: y!, on: q[0] !== "~" }; });
  const a = all[0]!, z = all.at(-1)!; return all.length > 1 && z.on && a.x === z.x && a.y === z.y ? all.slice(0, -1) : all;
});
const u16 = (...v: number[]): Buffer => { const b = Buffer.alloc(v.length * 2); v.forEach((x, i) => b.writeInt16BE((x << 16) >> 16, i * 2)); return b; }, u32 = (...v: number[]): Buffer => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };

/** A TrueType file with these letters as its glyphs 1 and on. */
function trueType(chars: string[], blank: string): Buffer {
  const glyphs = ["", ...chars].map((c) => {
    const ps = c ? pieces(c, blank) : []; if (!ps.length) return Buffer.alloc(0);
    const all = ps.flat(), xs = all.map((p) => p.x), ys = all.map((p) => p.y); let n = -1, px = 0, py = 0;
    const b = Buffer.concat([u16(ps.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), u16(...ps.map((p) => (n += p.length))), u16(0), Buffer.from(all.map((p) => (p.on ? 1 : 0))), u16(...all.map((p) => { const d = p.x - px; px = p.x; return d; })), u16(...all.map((p) => { const d = p.y - py; py = p.y; return d; }))]);
    return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  });
  const at = [0]; for (const g of glyphs) at.push(at.at(-1)! + g.length);
  const n = glyphs.length, tables: Record<string, Buffer> = {
    glyf: Buffer.concat(glyphs), head: Buffer.concat([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(3, 1000), Buffer.alloc(16), u16(0, -200, 1000, 800, 0, 8, 2, 1, 0)]), hhea: Buffer.concat([u32(0x10000), u16(800, -200, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, n)]),
    hmtx: u16(...["", ...chars].flatMap((c) => [wide(c || "0", 1000), 0])), loca: u32(...at), maxp: Buffer.concat([u32(0x10000), u16(n, 100, 8, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)]),
  };
  const names = Object.keys(tables).sort(), dir: Buffer[] = []; let off = 12 + 16 * names.length; const body: Buffer[] = [];
  for (const k of names) { const t = tables[k]!, pad = Buffer.alloc((4 - (t.length % 4)) % 4); dir.push(Buffer.from(k), u32(0, off, t.length)); body.push(t, pad); off += t.length + pad.length; }
  return Buffer.concat([u32(0x10000), u16(names.length, 64, 2, names.length * 16 - 64), ...dir, ...body]);
}

/** How wide a letter is, near enough: in thousandths of its size. */
const wide = (c: string, size: number): number => ((/[\u2e80-\u9fff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/.test(c) ? 1 : /[.,:;/!Itf \u00a0\u202f]/.test(c) ? .278 : /[ijl]/.test(c) ? .222 : /['|]/.test(c) ? .2 : /[r()-]/.test(c) ? .333 : /[sckvxyzJ]/.test(c) ? .5 : /[mM]/.test(c) ? .833 : /[wGOQCDNRUHw]/.test(c) ? .722 : /[W]/.test(c) ? .944 : /[%]/.test(c) ? .889 : /[FTLZ]/.test(c) ? .6 : /[A-Z]/.test(c) ? .667 : .556) * size);
export const width = (s: string, size: number): number => [...s].reduce((n, c) => n + wide(c, size), 0);
const WIN: Record<string, number> = { "€": 0x80, "\u201a": 0x82, "\u201e": 0x84, "\u2026": 0x85, "\u0160": 0x8a, "\u017d": 0x8e, "\u2018": 0x91, "\u2019": 0x92, "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97, "\u0161": 0x9a, "\u017e": 0x9e };
const latin = (s: string): string => `(${[...s].map((c) => String.fromCharCode(WIN[c] ?? (c.codePointAt(0)! < 256 ? c.codePointAt(0)! : 63))).join("").replace(/[\\()]/g, "\\$&")})`;
const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, "0");
const utf16 = (s: string): string => Array.from({ length: s.length }, (_, i) => hex4(s.charCodeAt(i))).join("");

export function pdfFile(o: FileOf): Buffer {
  const objects = new Map<number, Buffer>(), bin = (s: string | Buffer): Buffer => (Buffer.isBuffer(s) ? s : Buffer.from(s, "latin1")), blank = o.blank ?? "";
  const stream = (dict: string, data: string | Buffer): Buffer => { const raw = bin(data), d = o.packed === false ? raw : deflateSync(raw); return Buffer.concat([bin(`<<${dict}${o.packed === false ? "" : "/Filter/FlateDecode"}/Length ${d.length}>>stream\n`), d, bin("\nendstream")]); };
  const table = (codes: [string, string][]): string => `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def /CMapType 2 def 1 begincodespacerange <${"0".repeat(codes[0]?.[0].length ?? 4)}> <${"F".repeat(codes[0]?.[0].length ?? 4)}> endcodespacerange ${codes.length} beginbfchar ${codes.map(([a, b]) => `<${a}> <${utf16(b)}>`).join("\n")} endbfchar endcmap end end`;
  const chars = (f: Face): string[] => [...new Set(o.pages.flatMap((p) => p.say).filter((x): x is Say => typeof x !== "string" && (x.f ?? "H") === f).flatMap((x) => [...x.s]))];
  const used: Record<"U" | "E" | "P", string[]> = { U: chars("U"), E: chars("E"), P: chars("P") }, fonts: string[] = ["/H 10 0 R", "/B 11 0 R"], as = (f: Face, c: string): string => o.says?.[f]?.[c] ?? c;
  const code = (f: "U" | "E" | "P", c: string): number => used[f].indexOf(c) + 1;
  for (const [f, n, name] of [["H", 10, "Helvetica"], ["B", 11, "Helvetica-Bold"]] as const) {
    const says = o.says?.[f]; if (says) objects.set(n + 10, stream("", table(Object.entries(says).map(([a, b]) => [(WIN[a] ?? a.charCodeAt(0)).toString(16).padStart(2, "0"), b]))));
    objects.set(n, bin(`<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding${says ? `/ToUnicode ${n + 10} 0 R` : ""}>>`));
  }
  for (const [f, n] of [["U", 30], ["E", 40]] as const) if (used[f].length) {
    const all = used[f]; fonts.push(`/${f} ${n} 0 R`);
    objects.set(n, bin(`<</Type/Font/Subtype/Type0/BaseFont/AAAAAA+Paper${f}/Encoding/Identity-H/DescendantFonts[${n + 1} 0 R]${o.says?.[f] === null ? "" : `/ToUnicode ${n + 2} 0 R`}>>`));
    objects.set(n + 1, bin(`<</Type/Font/Subtype/CIDFontType2/BaseFont/AAAAAA+Paper${f}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/CIDToGIDMap/Identity/W[1[${all.map((c) => Math.round(wide(c, 1000))).join(" ")}]]/FontDescriptor ${n + 3} 0 R>>`));
    objects.set(n + 2, stream("", table(all.map((c) => [hex4(code(f, c)), as(f, c)]))));
    objects.set(n + 3, bin(`<</Type/FontDescriptor/FontName/AAAAAA+Paper${f}/Flags 4/FontBBox[0 -200 1000 800]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80${f === "E" ? `/FontFile2 ${n + 4} 0 R` : ""}>>`));
    if (f === "E") { const ttf = trueType(all, blank); objects.set(n + 4, stream(`/Length1 ${ttf.length}`, ttf)); }
  }
  if (used.P.length) {
    const all = used.P, k64 = o.coarse ? .064 : 1; fonts.push("/P 50 0 R");
    all.forEach((c, i) => objects.set(60 + i, stream("", `${(wide(c, 1000) * k64).toFixed(2)} 0 d0 ${pieces(c, blank).map((q) => q.map((v) => ({ ...v, x: +(v.x * k64).toFixed(2), y: +(v.y * k64).toFixed(2) }))).map((p) => { let s = "", at = p[0]!; s += `${at.x} ${at.y} m `; const q = [...p.slice(1), p[0]!]; for (let k = 0; k < q.length; k++) { const a = q[k]!; if (a.on) { s += `${a.x} ${a.y} l `; at = a; } else { const z = q[++k]!; const t = (u: number, v: number) => (u + 2 * (v - u) / 3).toFixed(1); s += `${t(at.x, a.x)} ${t(at.y, a.y)} ${t(z.x, a.x)} ${t(z.y, a.y)} ${z.x} ${z.y} c `; at = z; } } return `${s}h`; }).join(" ")} f`)));
    objects.set(50, bin(`<</Type/Font/Subtype/Type3/FontBBox[${[0, -200, 1000, 800].map((v) => v * k64).join(" ")}]/FontMatrix[${o.coarse ? ".015625 0 0 .015625" : ".001 0 0 .001"} 0 0]/CharProcs<<${all.map((_, i) => `/g${i + 1} ${60 + i} 0 R`).join("")}>>/Encoding<</Type/Encoding/Differences[1${all.map((_, i) => `/g${i + 1}`).join("")}]>>/FirstChar 1/LastChar ${all.length}/Widths[${all.map((c) => (wide(c, 1000) * k64).toFixed(2)).join(" ")}]/Resources<<>>${o.says?.P === null ? "" : "/ToUnicode 51 0 R"}>>`));
    objects.set(51, stream("", table(all.map((c) => [code("P", c).toString(16).padStart(2, "0"), as("P", c)]))));
  }
  const kids = o.pages.map((p, i) => {
    const n = 200 + i * 2, [, , , H] = (p.box ?? "0 0 595 842").split(" ").map(Number);
    const ops = p.say.map((x) => {
      if (typeof x === "string") return x;
      const f = x.f ?? "H", size = x.size ?? 10, left = x.right ? x.x - width(x.s, size) : x.x, text = f === "H" || f === "B" ? latin(x.s) : `<${[...x.s].map((c) => (f === "P" ? code("P", c).toString(16).padStart(2, "0") : hex4(code(f, c)))).join("")}>`;
      return `q ${x.ink ?? "0.1 0.1 0.12"} rg ${x.set ?? ""} BT /${f} ${x.m ? 1 : size} Tf ${x.m ?? `1 0 0 1 ${left.toFixed(2)} ${(H! - x.y - size * .76).toFixed(2)}`} Tm ${text} Tj ET ${x.end ?? ""} Q`;
    }).join("\n");
    objects.set(n, bin(`<</Type/Page/Parent 2 0 R/MediaBox[${p.box ?? "0 0 595 842"}]${p.crop ? `/CropBox[${p.crop}]` : ""}${p.turn ? `/Rotate ${p.turn}` : ""}${p.keys ?? ""}/Resources<</Font<<${fonts.join("")}>>${p.res ?? ""}>>/Contents ${n + 1} 0 R${p.annots ? `/Annots[${p.annots.join(" ")}]` : ""}>>`));
    objects.set(n + 1, stream("", ops)); return `${n} 0 R`;
  });
  objects.set(1, bin(`<</Type/Catalog/Pages 2 0 R${o.catalog ?? ""}>>`)); objects.set(2, bin(`<</Type/Pages/Kids[${kids.join(" ")}]/Count ${kids.length}>>`));
  if (o.info) objects.set(3, bin(`<<${o.info}>>`));
  for (const [n, x] of Object.entries(o.more ?? {})) objects.set(Number(n), bin(x));
  const parts = [bin("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")], at = new Map<number, number>(); let size = parts[0]!.length;
  for (const [n, b] of [...objects].sort((a, b) => a[0] - b[0])) { at.set(n, size); const x = Buffer.concat([bin(`${n} 0 obj\n`), b, bin("\nendobj\n")]); parts.push(x); size += x.length; }
  const last = Math.max(...objects.keys());
  parts.push(bin(`xref\n0 ${last + 1}\n${Array.from({ length: last + 1 }, (_, n) => (at.has(n) ? `${String(at.get(n)).padStart(10, "0")} 00000 n \n` : `0000000000 ${n ? "00000" : "65535"} f \n`)).join("")}trailer\n<</Size ${last + 1}/Root 1 0 R${o.info ? "/Info 3 0 R" : ""}>>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(parts);
}

/** A PDF whose packed parts say something else: each is opened, handed over as text, and packed again. The reader finds the parts by looking for them. */
export function repacked(pdf: Buffer, change: (text: string) => string): Buffer {
  const s = pdf.toString("latin1");
  return Buffer.from(s.replace(/<<([^<>]*?(?:<<[^<>]*>>[^<>]*)*)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g, (all, dict: string, data: string) => {
    if (!/FlateDecode/.test(dict)) return all;
    let text: string; try { text = inflateSync(Buffer.from(data, "latin1")).toString("latin1"); } catch { return all; }
    const to = change(text); if (to === text) return all;
    const d = deflateSync(Buffer.from(to, "latin1")).toString("latin1"); return `<<${dict.replace(/\/Length \d+/, `/Length ${d.length}`)}>>stream\n${d}\nendstream`;
  }), "latin1");
}
