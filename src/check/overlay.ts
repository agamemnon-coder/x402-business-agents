// The free invoice check: what lies on top of a PDF's page. A person sees a picture, a note or a filled field; the text
// underneath is what a program reads. This file finds the letters a later picture covers, and the notes and field values
// that are no part of the page's own text. It draws nothing and runs nothing. What it can not see is text inside a
// picture: the page says so.

type M = [number, number, number, number, number, number];
interface Glyph { unicode?: string; width?: number }
interface Image { width?: number; height?: number; data?: ArrayLike<number> | null; kind?: number }
interface Note { subtype?: string; contentsObj?: { str?: string }; textContent?: string[]; fieldValue?: unknown; fieldType?: string; annotationFlags?: number }
interface Store { has(id: string): boolean; get(id: string): unknown }
export interface OverlayPage { getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getAnnotations?(): Promise<Note[]>; objs?: Store; commonObjs?: Store }

const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const MAX_COMPARE = 4_000_000;

/** Whether a picture is opaque at a point of its own square (0 to 1, from the lower left). A picture without its own see-through layer is, everywhere. */
function solid(im: Image | null, u: number, v: number): boolean {
  if (!im?.data || !im.width || !im.height || im.kind !== 3) return true;
  const x = Math.min(im.width - 1, Math.floor(u * im.width)), y = Math.min(im.height - 1, Math.floor((1 - v) * im.height));
  return (im.data[(y * im.width + x) * 4 + 3] ?? 255) > 200;
}

/** The runs of text of which a later picture covers three letters or more, as they are written. */
export async function coveredText(page: OverlayPage, OPS: Record<string, number>): Promise<string[]> {
  const ops = await page.getOperatorList();
  const id: M = [1, 0, 0, 1, 0, 0];
  let s = { ctm: id, alpha: 1, mode: 0, size: 0, leading: 0, chars: 0, words: 0, wide: 1 }, tm: M = id, line: M = id;
  const stack: (typeof s)[] = [], images: { inv: M; im: Image | null; at: number }[] = [], runs: { text: string; at: number; points: { x: number; y: number; s: string }[] }[] = [];
  const found = (name: unknown): Image | null => { try { const n = String(name), store = n.startsWith("g_") ? page.commonObjs : page.objs; return store?.has(n) ? (store.get(n) as Image) : null; } catch { return null; } };
  const picture = (im: Image | null, at: number) => {
    const m = s.ctm, d = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(d) < 1e-6 || s.alpha < 0.95) return;
    images.push({ inv: [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d], im, at });
  };
  const next = (x: number, y: number) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i] ?? [];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) {
      stack.push({ ...s });
      const m = fn === OPS.paintFormXObjectBegin ? (a[0] as ArrayLike<number> | null) : null;
      if (m?.length === 6) s.ctm = mul(Array.from(m) as M, s.ctm);
    } else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) s = stack.pop() ?? s;
    else if (fn === OPS.transform) s.ctm = mul(a as unknown as M, s.ctm);
    else if (fn === OPS.setGState) { for (const [k, v] of (a[0] as [string, unknown][] | undefined) ?? []) if (k === "ca" && typeof v === "number") s.alpha = v; }
    else if (fn === OPS.paintImageXObject) picture(found(a[0]), i);
    else if (fn === OPS.paintInlineImageXObject) picture(a[0] as Image, i);
    else if (fn === OPS.paintSolidColorImageMask) picture(null, i);
    else if (fn === OPS.beginText) tm = line = id;
    else if (fn === OPS.setTextMatrix) { const m = (Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as ArrayLike<number>; tm = line = Array.from(m).slice(0, 6) as M; }
    else if (fn === OPS.moveText) next(a[0] as number, a[1] as number);
    else if (fn === OPS.setLeadingMoveText) { s.leading = -(a[1] as number); next(a[0] as number, a[1] as number); }
    else if (fn === OPS.setLeading) s.leading = a[0] as number;
    else if (fn === OPS.nextLine) next(0, -s.leading);
    else if (fn === OPS.setFont) s.size = a[1] as number;
    else if (fn === OPS.setCharSpacing) s.chars = a[0] as number;
    else if (fn === OPS.setWordSpacing) s.words = a[0] as number;
    else if (fn === OPS.setHScale) s.wide = (a[0] as number) / 100;
    else if (fn === OPS.setTextRenderingMode) s.mode = a[0] as number;
    else if (fn === OPS.showText) {
      const points: { x: number; y: number; s: string }[] = [];
      let text = "";
      for (const g of (a[0] as (Glyph | number | null)[]) ?? []) {
        let step = 0;
        if (typeof g === "number") step = (-g / 1000) * s.size * s.wide;
        else if (g) {
          const w = ((g.width ?? 500) / 1000) * s.size * s.wide, m = mul([1, 0, 0, 1, w / 2, s.size * 0.3], mul(tm, s.ctm));
          text += g.unicode ?? "";
          if (g.unicode?.trim()) points.push({ x: m[4], y: m[5], s: g.unicode });
          step = w + (s.chars + (g.unicode === " " ? s.words : 0)) * s.wide;
        }
        tm = mul([1, 0, 0, 1, step, 0], tm);
      }
      // The invisible mode is a scan's own text layer: another question (Paper.layered).
      if (points.length && s.mode !== 3 && s.mode !== 7) runs.push({ text, at: i, points });
    }
  });
  let left = MAX_COMPARE;
  const out: string[] = [];
  for (const r of runs) {
    const over = images.filter((im) => im.at > r.at);
    if ((left -= over.length * r.points.length) < 0) break;
    const hit = r.points.filter((p) => over.some(({ inv, im }) => {
      const u = p.x * inv[0] + p.y * inv[2] + inv[4], v = p.x * inv[1] + p.y * inv[3] + inv[5];
      return u >= 0 && u <= 1 && v >= 0 && v <= 1 && solid(im, u, v);
    }));
    if (hit.length >= Math.min(3, r.points.length)) out.push(r.text.replace(/\s+/g, " ").trim());
  }
  return out;
}

/** What a note, a stamp or a filled field says on the page. A stamp without words of its own gives "". Hidden ones, links and signatures are left out. */
export async function notesOn(page: OverlayPage): Promise<string[]> {
  const out: string[] = [];
  for (const n of (await page.getAnnotations?.()) ?? []) {
    if ((n.annotationFlags ?? 0) & 0b100010) continue;
    const said = (n.contentsObj?.str || n.textContent?.join(" ") || "").trim();
    if (n.subtype === "FreeText" ? said : n.subtype === "Stamp") out.push(said);
    else if (n.subtype === "Widget" && (n.fieldType === "Tx" || n.fieldType === "Ch")) { const v = [n.fieldValue].flat().filter((x): x is string => typeof x === "string").join(" ").trim(); if (v) out.push(v); }
  }
  return out.map((t) => t.slice(0, 2000));
}
