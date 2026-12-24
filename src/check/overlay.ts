// The free invoice check: what lies on top of a PDF's page. A person sees a picture, a coloured shape, a note or a
// filled field; the text underneath is what a program reads. This file finds the letters that something drawn later
// covers, the notes and field values that are no part of the page's own text, and the pages that hold a drawing and
// hardly a word. It draws nothing and runs nothing. What it can not see is text inside a picture, and not every way to
// cover something: the page says so.

type M = [number, number, number, number, number, number];
interface Glyph { unicode?: string; width?: number }
interface Image { width?: number; height?: number; data?: ArrayLike<number> | null; kind?: number }
interface Note { id?: string; subtype?: string; contentsObj?: { str?: string }; textContent?: string[]; fieldValue?: unknown; fieldType?: string; annotationFlags?: number }
interface Store { has(id: string): boolean; get(id: string): unknown }
export interface OverlayPage { getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getAnnotations?(): Promise<Note[]>; objs?: Store; commonObjs?: Store; /** The page's edges. */ view?: number[] }

const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const MAX_COMPARE = 20_000_000;

/** Whether a picture is opaque at a point of its own square (0 to 1, from the lower left). A picture without its own see-through layer is, everywhere. `dark`: drawn so that only its dark parts hide anything. */
function solid(im: Image | null, u: number, v: number, dark = false): boolean {
  if (!im?.data || !im.width || !im.height || (im.kind !== 3 && !(dark && im.kind === 2))) return true;
  const x = Math.min(im.width - 1, Math.floor(u * im.width)), y = Math.min(im.height - 1, Math.floor((1 - v) * im.height));
  const at = (y * im.width + x) * (im.kind === 3 ? 4 : 3), d = im.data;
  if (dark && (d[at] ?? 0) * 0.3 + (d[at + 1] ?? 0) * 0.59 + (d[at + 2] ?? 0) * 0.11 >= 110) return false;
  return im.kind !== 3 || (d[at + 3] ?? 255) > 200;
}

/** A path as closed rings of points on the page, and how it is filled. */
interface Shape { rings: number[][]; evenOdd: boolean; box: [number, number, number, number]; size: number }
/** The edges a drawing is cut to: the innermost, and the one around it. Shared, so ten thousand of them stay ten thousand. */
interface Clip { shape: Shape; up: Clip | null; size: number }
const cutTo = (up: Clip | null, shape: Shape): Clip => ({ shape, up, size: (up?.size ?? 0) + shape.size + 1 });
const inClip = (c: Clip | null, p: Point): boolean => { for (let k = c; k; k = k.up) if (!insideOf(k.shape, p)) return false; return true; };
interface Point { x: number; y: number; h: number; s: string; w: number; turn: number }
/** Something opaque drawn at `at`: whether it is there at a point, and how much work asking is. */
interface Cover { at: number; box: [number, number, number, number]; cost: number; clip: Clip | null; on(p: Point): boolean; /** Null: a picture, or not known. */ colour: string | null; alpha: number }
const EVERYWHERE: [number, number, number, number] = [-Infinity, -Infinity, Infinity, Infinity];

/** pdf.js writes a path as one row of numbers: 0 move, 1 line, 2 curve, 3 short curve, 4 close. */
function shapeOf(path: ArrayLike<number> | null | undefined, m: M, evenOdd: boolean): Shape {
  const rings: number[][] = [], box: Shape["box"] = [Infinity, Infinity, -Infinity, -Infinity];
  let ring: number[] = [], x = 0, y = 0, size = 0;
  const put = (px: number, py: number) => { const u = px * m[0] + py * m[2] + m[4], v = px * m[1] + py * m[3] + m[5]; ring.push(u, v); size++; x = px; y = py; box[0] = Math.min(box[0], u); box[1] = Math.min(box[1], v); box[2] = Math.max(box[2], u); box[3] = Math.max(box[3], v); };
  const p = path ?? [];
  for (let i = 0; i < p.length;) {
    const op = p[i++]!;
    if (op === 0) { if (ring.length) rings.push(ring); ring = []; put(p[i]!, p[i + 1]!); i += 2; }
    else if (op === 1) { put(p[i]!, p[i + 1]!); i += 2; }
    else if (op === 2 || op === 3) {
      const [ax, ay, bx, by, cx, cy] = op === 2 ? [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!, p[i + 4]!, p[i + 5]!] : [x, y, p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!], x0 = x, y0 = y;
      for (let k = 1; k <= 6; k++) { const t = k / 6, r = 1 - t; put(r * r * r * x0 + 3 * r * r * t * ax + 3 * r * t * t * bx + t * t * t * cx, r * r * r * y0 + 3 * r * r * t * ay + 3 * r * t * t * by + t * t * t * cy); }
      i += op === 2 ? 6 : 4;
    } else if (op === 4) { if (ring.length > 1) ring.push(ring[0]!, ring[1]!); } else break;
  }
  if (ring.length) rings.push(ring);
  return { rings, evenOdd, box, size };
}
const within = (b: readonly number[], p: Point, by = 0) => p.x >= b[0]! - by && p.x <= b[2]! + by && p.y >= b[1]! - by && p.y <= b[3]! + by;
function insideOf(s: Shape, p: Point): boolean {
  if (!within(s.box, p)) return false;
  let wind = 0, cross = 0;
  for (const r of s.rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j]!, ay = r[j + 1]!, bx = r[i]!, by = r[i + 1]!;
    if ((ay > p.y) !== (by > p.y) && p.x < ((bx - ax) * (p.y - ay)) / (by - ay) + ax) { cross++; wind += by > ay ? 1 : -1; }
  }
  return s.evenOdd ? cross % 2 === 1 : wind !== 0;
}
/** On a drawn line that is thick beside the letter: a line under or through a word is none. */
function strokedOver(s: Shape, width: number, p: Point): boolean {
  if (width < p.h * 0.45 || !within(s.box, p, width / 2)) return false;
  return s.rings.some((r) => { for (let i = 2; i < r.length; i += 2) { const ax = r[i - 2]!, ay = r[i - 1]!, dx = r[i]! - ax, dy = r[i + 1]! - ay, n = dx * dx + dy * dy, t = n ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / n)) : 0; if (Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy) <= width / 2) return true; } return false; });
}

export interface Over { /** The runs of text of which something drawn later covers a figure, or three letters or more, as they are written. */ covered: string[]; /** The page holds a picture or a drawing, and hardly a word. */ wordless: boolean; /** Too much is drawn on it to follow. */ lost: boolean; /** Every letter drawn, and whether a person can see it. */ letters: Letter[]; /** What each note, link or field draws itself. */ drawn: Drawn[] }
export interface Drawn { id: string; text: string; /** It paints something nothing shows through. */ fills: boolean }
/** Why a letter is not seen: beside the page or cut away, drawn without ink, on a layer that is off, under something, or as good as its background. */
export type Gone = "beside" | "cut" | "no_ink" | "off" | "under" | "faint";
export interface Letter { s: string; /** Along its line and across it, turned upright. */ u: number; v: number; w: number; h: number; turn: number; gone?: Gone | undefined }
/** Less than this between a letter and what is behind it is no difference a person sees. */
const CONTRAST = 1.12, TINY = 2;
const lum = (hex: string): number => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
const colourOf = (c: unknown): string | null => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c : null);
/** What is seen where something see-through lies on a colour. */
const mixed = (under: string | null, c: { colour: string | null; alpha: number }): string | null => (c.alpha < 0.02 ? under : !under || !c.colour ? null : `#${[1, 3, 5].map((i) => Math.round(parseInt(under.slice(i, i + 2), 16) * (1 - c.alpha) + parseInt(c.colour!.slice(i, i + 2), 16) * c.alpha).toString(16).padStart(2, "0")).join("")}`);
const alike = (a: string | null, b: string | null): boolean => { if (!a || !b) return false; const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) < CONTRAST; };
/** Ways of drawing that let dark text show through whatever is drawn (1: unless it is dark itself; 2: always). Any other way covers: when in doubt the visitor is shown the line. */
const THROUGH: Record<string, 0 | 1 | 2> = { multiply: 1, darken: 1, "color-burn": 1, overlay: 2, "soft-light": 2, hue: 2, saturation: 2, color: 2 };
/** Whether a fill colour is dark. A pattern, or one not known, counts as dark. */
const isDark = (hex: unknown): boolean => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(typeof hex === "string" ? hex : ""); return !m || parseInt(m[1]!, 16) * 0.3 + parseInt(m[2]!, 16) * 0.59 + parseInt(m[3]!, 16) * 0.11 < 110; };
/** `isOn`: whether a layer of the document is shown. */
export async function whatLiesOver(page: OverlayPage, OPS: Record<string, number>, isOn: (layer: unknown) => boolean = () => true): Promise<Over> {
  const ops = await page.getOperatorList();
  const id: M = [1, 0, 0, 1, 0, 0];
  let s = { ctm: id, alpha: 1, lines: 1, group: 1, blend: 0, under: 0, fill: "#000000" as unknown, pen: "#000000" as unknown, thick: 1, clip: null as Clip | null, mode: 0, size: 0, unit: 0.001, leading: 0, chars: 0, words: 0, wide: 1 }, tm: M = id, line: M = id, cut: "" | "clip" | "eoClip" = "", note = 0, pictures = 0, paths = 0, off = 0;
  const marked: boolean[] = [], tints: Cover[] = [];
  const stack: (typeof s)[] = [], covers: Cover[] = [], runs: { text: string; at: number; points: Point[]; box: [number, number, number, number]; clip: Clip | null; ink: boolean; clear: boolean; off: boolean; colour: string | null }[] = [];
  const cover = (c: Cover, solid: boolean) => { if (!off) (solid ? covers : tints).push(c); };
  const found = (name: unknown): Image | null => { try { const n = String(name), store = n.startsWith("g_") ? page.commonObjs : page.objs; return store?.has(n) ? (store.get(n) as Image) : null; } catch { return null; } };
  const opaque = (a: number, colour: unknown) => a * s.group >= 0.95 && (s.blend === 0 || (s.blend === 1 && isDark(colour)));
  const picture = (im: Image | null, at: number) => {
    const m = s.ctm, d = m[0] * m[3] - m[1] * m[2];
    pictures++;
    if (Math.abs(d) < 1e-6) return;
    const dark = s.blend === 1;
    const inv: M = [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d], xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]];
    cover({ at, cost: 1, colour: null, alpha: s.alpha * s.group, clip: s.clip, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], on: (p) => { const u = p.x * inv[0] + p.y * inv[2] + inv[4], v = p.x * inv[1] + p.y * inv[3] + inv[5]; return u >= 0 && u <= 1 && v >= 0 && v <= 1 && solid(im, u, v, dark); } }, opaque(s.alpha, null));
  };
  const set = (...names: string[]) => new Set(names.map((n) => OPS[n]));
  const FILLS = set("fill", "eoFill", "fillStroke", "eoFillStroke", "closeFillStroke", "closeEOFillStroke"), EVEN = set("eoFill", "eoFillStroke", "closeEOFillStroke"), STROKES = set("stroke", "closeStroke", "fillStroke", "eoFillStroke", "closeFillStroke", "closeEOFillStroke");
  const PICTURES = set("paintImageXObject", "paintInlineImageXObject", "paintSolidColorImageMask", "paintImageMaskXObject"), byNumber = new Map(Object.entries(OPS).map(([k, v]) => [v, k])), drawn: Drawn[] = [];
  let through = false, thin = false;
  const next = (x: number, y: number) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i] ?? [];
    // What a note draws is the note's (notesOn), not the page's.
    if (fn === OPS.beginAnnotation) { note++; drawn.push({ id: String(a[0] ?? ""), text: "", fills: false }); return; }
    if (fn === OPS.endAnnotation) { note--; return; }
    if (note > 0) {
      const d = drawn.at(-1)!;
      if (fn === OPS.showText) d.text = `${d.text}${((a[0] as (Glyph | number | null)[]) ?? []).map((g) => (g && typeof g === "object" ? g.unicode ?? "" : typeof g === "number" && g < -200 ? " " : "")).join("")}`.slice(0, 2000);
      else if (/^(?:nextLine|moveText|setTextMatrix|beginText)$/.test(byNumber.get(fn) ?? "") && d.text && !d.text.endsWith(" ")) d.text += " ";
      else if (fn === OPS.setGState) { for (const [k, v] of (a[0] as [string, unknown][] | undefined) ?? []) if (k === "BM") through = !!THROUGH[String(v)]; else if (k === "ca" && typeof v === "number") thin = v < 0.95; }
      else if (PICTURES.has(fn) || (fn === OPS.constructPath && FILLS.has(a[0] as number))) d.fills ||= !through && !thin;
      return;
    }
    through = thin = false;
    if (fn === OPS.beginMarkedContent) marked.push(false);
    else if (fn === OPS.beginMarkedContentProps) { const hides = a[0] === "OC" && !isOn(a[1]); marked.push(hides); if (hides) off++; }
    else if (fn === OPS.endMarkedContent) { if (marked.pop()) off--; }
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin || fn === OPS.beginGroup) {
      stack.push({ ...s });
      if (fn === OPS.beginGroup) { const g = a[0] as { smask?: unknown } | undefined; s.group = g?.smask ? 0 : s.group * s.alpha; s.alpha = s.lines = 1; s.under = s.blend; }
      const m = fn === OPS.paintFormXObjectBegin ? (a[0] as ArrayLike<number> | null) : null, b = fn === OPS.paintFormXObjectBegin ? (a[1] as ArrayLike<number> | null) : null;
      if (m?.length === 6) s.ctm = mul(Array.from(m) as M, s.ctm);
      if (b?.length === 4) s.clip = cutTo(s.clip, shapeOf([0, b[0]!, b[1]!, 1, b[2]!, b[1]!, 1, b[2]!, b[3]!, 1, b[0]!, b[3]!, 4], s.ctm, false));
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd || fn === OPS.endGroup) s = stack.pop() ?? s;
    else if (fn === OPS.transform) s.ctm = mul(a as unknown as M, s.ctm);
    else if (fn === OPS.setGState) for (const [k, v] of (a[0] as [string, unknown][] | undefined) ?? []) {
      if (k === "ca" && typeof v === "number") s.alpha = v; else if (k === "CA" && typeof v === "number") s.lines = v; else if (k === "LW" && typeof v === "number") s.thick = v;
      else if (k === "BM") s.blend = Math.max(s.under, THROUGH[String(v)] ?? 0);
    }
    else if (fn === OPS.setFillRGBColor) s.fill = a[0]; else if (fn === OPS.setStrokeRGBColor) s.pen = a[0];
    else if (fn === OPS.setFillColorN) s.fill = null; else if (fn === OPS.setStrokeColorN) s.pen = null;
    else if (fn === OPS.setLineWidth) s.thick = a[0] as number;
    else if (fn === OPS.clip) cut = "clip"; else if (fn === OPS.eoClip) cut = "eoClip";
    else if (fn === OPS.constructPath) {
      const op = a[0] as number, fills = FILLS.has(op), draws = STROKES.has(op) && opaque(s.lines, s.pen);
      if (FILLS.has(op) || STROKES.has(op)) paths++;
      if (fills || draws || cut) {
        const shape = shapeOf((a[1] as ArrayLike<number>[] | null)?.[0], s.ctm, EVEN.has(op)), width = s.thick * Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2]));
        if (fills) cover({ at: i, box: shape.box, cost: shape.size, colour: colourOf(s.fill), alpha: s.alpha * s.group, clip: s.clip, on: (p) => insideOf(shape, p) }, opaque(s.alpha, s.fill));
        if (draws && width >= 2) cover({ at: i, colour: colourOf(s.pen), alpha: s.lines * s.group, box: [shape.box[0] - width, shape.box[1] - width, shape.box[2] + width, shape.box[3] + width], cost: shape.size, clip: s.clip, on: (p) => strokedOver(shape, width, p) }, true);
        if (cut) s.clip = cutTo(s.clip, { ...shape, evenOdd: cut === "eoClip" });
      }
      cut = "";
    }
    else if (fn === OPS.shadingFill) cover({ at: i, box: EVERYWHERE, cost: 1, colour: null, alpha: s.alpha * s.group, clip: s.clip, on: () => true }, opaque(s.alpha, null));
    else if (fn === OPS.paintImageXObject) picture(found(a[0]), i);
    else if (fn === OPS.paintInlineImageXObject) picture(a[0] as Image, i);
    else if (fn === OPS.paintSolidColorImageMask) picture(null, i);
    // A stencil or a repeated picture: there, but not known where it is see-through.
    else if (fn === OPS.paintImageMaskXObject || fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat || fn === OPS.paintImageMaskXObjectGroup || fn === OPS.paintInlineImageXObjectGroup) pictures++;
    else if (fn === OPS.beginText) tm = line = id;
    else if (fn === OPS.setTextMatrix) { const m = (Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as ArrayLike<number>; tm = line = Array.from(m).slice(0, 6) as M; }
    else if (fn === OPS.moveText) next(a[0] as number, a[1] as number);
    else if (fn === OPS.setLeadingMoveText) { s.leading = -(a[1] as number); next(a[0] as number, a[1] as number); }
    else if (fn === OPS.setLeading) s.leading = a[0] as number;
    else if (fn === OPS.nextLine) next(0, -s.leading);
    // Most fonts count a thousand to the letter's height; one that counts otherwise says so.
    else if (fn === OPS.setFont) { s.size = a[1] as number; const u = (found(a[0]) as { fontMatrix?: ArrayLike<number> } | null)?.fontMatrix?.[0]; s.unit = typeof u === "number" && u > 0 && u < 1 ? u : 0.001; }
    else if (fn === OPS.setCharSpacing) s.chars = a[0] as number;
    else if (fn === OPS.setWordSpacing) s.words = a[0] as number;
    else if (fn === OPS.setHScale) s.wide = (a[0] as number) / 100;
    else if (fn === OPS.setTextRenderingMode) s.mode = a[0] as number;
    else if (fn === OPS.showText) {
      const points: Point[] = [];
      let text = "";
      for (const g of (a[0] as (Glyph | number | null)[]) ?? []) {
        let step = 0;
        if (typeof g === "number") step = (-g / 1000) * s.size * s.wide;
        else if (g) {
          const w = (g.width ?? 0.5 / s.unit) * s.unit * s.size * s.wide, m = mul([1, 0, 0, 1, w / 2, s.size * 0.3], mul(tm, s.ctm));
          text += g.unicode ?? "";
          if (g.unicode?.trim()) points.push({ x: m[4], y: m[5], h: Math.abs(s.size) * Math.hypot(m[2], m[3]), s: g.unicode, w: w * Math.hypot(m[0], m[1]), turn: Math.round(Math.atan2(m[1], m[0]) * 100) / 100 });
          step = w + (s.chars + (g.unicode === " " ? s.words : 0)) * s.wide;
        }
        tm = mul([1, 0, 0, 1, step, 0], tm);
      }
      if (points.length) { const xs = points.map((p) => p.x), ys = points.map((p) => p.y); runs.push({ text, at: i, points, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], clip: s.clip, ink: s.mode !== 3 && s.mode !== 7, clear: s.alpha * s.group < 0.05, off: off > 0, colour: colourOf(s.mode === 1 || s.mode === 5 ? s.pen : s.fill) }); }
    }
  });
  let left = MAX_COMPARE, lost = false;
  const covered: string[] = [], letters: Letter[] = [], view = page.view?.length === 4 ? page.view : null, size = (inked: boolean) => runs.reduce((n, r) => n + (r.ink === inked ? r.points.length : 0), 0);
  // Text without ink on a page that is a picture is a scan's own text layer: another question (Paper.layered). Beside ordinary text it is text nobody sees.
  const layer = pictures > 0 && size(false) > size(true);
  const near = (list: readonly Cover[], r: (typeof runs)[number], from: number, until: (c: Cover) => boolean): Cover[] => {
    const out: Cover[] = [];
    for (let k = from; k >= 0 && left >= 0 && !until(list[k]!); k--) { left--; const b = list[k]!.box; if (b[0] <= r.box[2] && b[2] >= r.box[0] && b[1] <= r.box[3] && b[3] >= r.box[1]) { out.push(list[k]!); left -= (list[k]!.cost + (list[k]!.clip?.size ?? 0)) * r.points.length; } }
    return out;
  };
  const lastBefore = (at: number) => { let a = 0, b = covers.length; while (a < b) { const m = (a + b) >> 1; if (covers[m]!.at < at) a = m + 1; else b = m; } return a - 1; };
  let spare = MAX_COMPARE;
  const faints = new Map<string, boolean>(), mayBeFaint = (c: string | null): boolean => { if (!c) return false; if (!faints.has(c)) faints.set(c, alike(c, "#ffffff") || covers.some((k) => alike(c, k.colour))); return faints.get(c)!; };
  const on = (c: Cover, p: Point) => c.on(p) && inClip(c.clip, p);
  for (const r of runs) {
    const all: Gone | undefined = r.off ? "off" : !r.ink && !layer ? "no_ink" : r.clear ? "faint" : undefined;
    // Latest first, so one look at the last things drawn is enough for most.
    const over = r.ink && !r.off ? near(covers, r, covers.length - 1, (c) => c.at < r.at) : [];
    const faint = r.ink && !all && mayBeFaint(r.colour) && spare > 0, before = left;
    const under = faint ? near(covers, r, lastBefore(r.at), () => false) : [], tint = faint ? near(tints, r, tints.length - 1, () => false) : [];
    // What comparing colours costs is counted apart: a page too full for it is still read.
    spare -= before - left; left = before;
    left -= (r.clip?.size ?? 0) * r.points.length;
    if (left < 0) { lost = true; break; }
    const lies = (p: Point, up = 0) => { const q = up ? { ...p, x: p.x - Math.sin(p.turn) * up * p.h, y: p.y + Math.cos(p.turn) * up * p.h } : p; return over.some((c) => on(c, q)); };
    // A hairline through a letter hides nothing: what covers it lies above or below its middle too.
    const hit = r.points.filter((p) => lies(p) && (lies(p, 0.2) || lies(p, -0.2))), hits = new Set(hit);
    if (hit.length >= Math.min(3, r.points.length) || hit.some((p) => /\d/.test(p.s))) covered.push(r.text.replace(/\s+/g, " ").trim());
    for (const p of r.points) {
      const back = under.find((c) => on(c, p)), cos = Math.cos(p.turn), sin = Math.sin(p.turn);
      const gone = all ?? (view && (p.x < view[0]! || p.x > view[2]! || p.y < view[1]! || p.y > view[3]!) ? "beside" : !inClip(r.clip, p) ? "cut" : hits.has(p) ? "under"
        : r.ink && (p.h < TINY || (faint && alike(r.colour, tint.filter((c) => c.at < r.at && (!back || c.at > back.at) && on(c, p)).reduceRight<string | null>(mixed, back ? back.colour : "#ffffff")))) ? "faint" : undefined);
      letters.push({ s: p.s, u: p.x * cos + p.y * sin - p.w / 2, v: p.y * cos - p.x * sin, w: p.w, h: p.h, turn: p.turn, gone });
    }
  }
  return { covered, lost, letters, drawn, wordless: size(true) < 20 && (pictures > 0 || paths > 40) };
}

/** Marks that lie on the page as a drawing, whatever they say. */
const DRAWN = /^(?:Stamp|Square|Circle|Polygon|PolyLine|Line|Ink|Redact|StrikeOut)$/;
/** What a note, a stamp or a filled field says on the page. One without words of its own gives "". Hidden ones are left out, and a link or a button that draws nothing. */
export async function notesOn(page: OverlayPage, /** Gets the words of the hidden ones. */ quiet: string[] = [], drawn: readonly Drawn[] = []): Promise<string[]> {
  const out: string[] = [];
  for (const n of (await page.getAnnotations?.()) ?? []) {
    if ((n.annotationFlags ?? 0) & 0b100010) { quiet.push(...[n.contentsObj?.str, ...[n.fieldValue].flat()].filter((x): x is string => typeof x === "string" && x.length < 2000)); continue; }
    const said = (n.contentsObj?.str || n.textContent?.join(" ") || "").trim();
    const own = drawn.find((d) => d.id === n.id), shows = own?.text.replace(/\s+/g, " ").trim() ?? "", has = out.length;
    if (n.subtype === "Widget") { if (n.fieldType === "Tx" || n.fieldType === "Ch") { const v = [n.fieldValue].flat().filter((x): x is string => typeof x === "string").join(" ").trim(); if (v) out.push(v); } }
    else if (n.subtype !== "Link" && n.subtype !== "Popup" && (said || DRAWN.test(n.subtype ?? ""))) out.push(said);
    // What it draws, when that is not what it says: a person sees the drawing. A signature's date and name are no payment.
    const bare = (t: string) => t.replace(/\s+/g, "");
    if (shows && !out.slice(has).some((t) => bare(t).includes(bare(shows)))) { if (n.fieldType !== "Sig" || /[A-Z]{2}\d{2} ?[A-Z0-9]{4}|[€$£]\s?\d/.test(shows)) out.push(shows); }
    else if (!shows && own?.fills && out.length === has && n.subtype !== "Popup" && n.subtype !== "Widget") out.push("");
  }
  return out.map((t) => t.slice(0, 2000));
}
