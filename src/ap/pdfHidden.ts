// Text a person does not see on the page (16 Dec 2026). A PDF's text layer holds every text the file draws, also text
// drawn in the colour of what is behind it (its fill or its outline), without opacity, in the invisible rendering mode,
// smaller than a person reads or pressed flat, its letters on one heap, under a shape drawn over it later, outside the
// clip path it is drawn in, or on a layer that is switched off. Read as it is, that text reaches the parser and a model
// as if the supplier had printed it: another account number, or a sentence that tries to steer its reader, which the
// approver looking at the page never saw. This file walks each page's drawing operations, names such text, and gives
// back the text without it. The checks hold an invoice with hidden text for a person (src/ap/inbox.ts, hidden_text).
//
// A line hides what it is drawn over as far as its width, its ends and its corners reach, whatever its shape (a curve, a
// rectangle's edge, a dot); thin lines side by side, a broken line and the broad outline of a letter are said not to be
// checked where they run over text.
//
// Whether a point of a letter is seen is worked out from the colours themselves (24 Dec 2026): what lies under the text, from
// the last opaque shape up, each see-through one laid over the one below; the text on that; and what is drawn over both, by
// opacity, Multiply or Darken. What counts is the contrast that is left. A gradient counts as the darkest and the lightest
// colour found along it (not known where it is so much longer than the page that a band may lie between two of those places), a picture under the text as its own dots around that point, and what may not be there both ways. Any other colour
// the walk does not know (a pattern, a mesh, a picture that did not load) is taken at both its ends, black and white: text
// counts as seen only where it stands out against all of it.
//
// An outline counts as what a person reads only where its colour is known, it stands out plainly, and it is neither a broken
// line nor thinner than a hair: those may paint nothing. A run is also asked about letter by letter: a dark dot under the
// first says nothing of the rest, and one covered digit makes another amount.
//
// What it is not: a renderer. It follows fills, strokes, clip paths, transforms, the text state, opacity, form boxes and
// layers that are switched off, and asks at points along each run of text whether its letters can be seen there. Where the
// drawing does not say (another blend mode, shapes that lie over each other in one see-through group, a soft mask, a pattern as the text's colour or behind it, text on a gradient or a
// picture that is as light as the text in one place and as dark in another, text that is partly cut off), it says so: `scanned` is false, the text is read as before, and no agent pays the invoice
// alone (finding text_not_checked).
//
// 29 Dec 2026, the owner: "we may not be fooled". Also asked now: whether it stands on the part of the page that is shown at all;
// whether its font draws the letter (one that draws nothing hides it), and whether a digit is drawn as the digit the file says it is
// (why "drawn"): its outline is held against how nine typefaces draw the ten digits, so an amount or an account that reads one way
// and says another is named, and one that cannot be told is said not to be checked. A picture of a part of the page, laid over
// words, covers them as a shape does; one over most of the page is a scan. Signs no reader draws that spell words are named too.
//
// Three things it cannot see at all and does not claim to:
//   - what a picture says: whether the layer under a scan says the same as the scan is the second reader's question
//     (src/ap/secondReader.ts);
//   - the colours of a gradient between the 840 places at which pdf.js reads them, less than a letter's height apart on the
//     page: a band as thin as a hair there is not seen, nor a drawing of very many such bands;
//   - a letter drawn over another one is not taken as covering it (its broad outline is).
// Notes on a page that are not page content (annotations, form fields, attachments, scripts) are not in the text layer
// and are not read at all, except by besidePdfText below, for two questions: who is named in a file (src/ap/personSearch.ts),
// and whether something in it speaks to a machine (besideOrders in src/ap/paperWords.ts). What it finds never reaches a parser or a model.
//
// scanPdfText is ONE self-contained function on purpose: the worker thread and the reading process of
// src/ap/pdfText.ts and src/ap/pdfTextProcess.ts run plain JavaScript text and get this function's own source
// (HIDDEN_SCAN_SOURCE), and the Cloud's engine calls it directly (src/ap/pdfTextInline.ts). It names nothing outside
// itself.

/** Why a run of text is taken for hidden. */
export const HIDDEN_WHYS = ["no_contrast", "transparent", "invisible", "tiny", "covered", "clipped", "switched_off", "piled", "drawn", "note"] as const;
export type HiddenWhy = (typeof HIDDEN_WHYS)[number];
/**
 * What a person's own device may say it saw (cloud/src/ownRead.ts): the ways above, and two things in plain sight (29 Dec 2026):
 * words that speak to the AI, and a name or an account with letters of another alphabet that look like its own. Here, not in the
 * inbox: the Cloud's routes read the list without loading the engine.
 */
export const SEEN_WHYS = ["to_ai", "letters"] as const;
export const DEVICE_WHYS = [...HIDDEN_WHYS, ...SEEN_WHYS] as const;
/**
 * One run of hidden text: its page (from 1), why, and its own words, capped. Data from the document, never an instruction.
 * `part` (clipped only): the words cut off at the end of a line most of which a person does see (what that says: ./cutOff.ts).
 */
export interface HiddenText { page: number; why: HiddenWhy; text: string; part?: true; /** Only when asked for (`places`): the box of it in the page's own coordinates, to show it to a person. */ at?: [number, number, number, number] }
/** The most hidden runs reported for one document, and the most characters kept of each. */
export const HIDDEN_MAX_RUNS = 40;
export const HIDDEN_MAX_CHARS = 200;

/** The parts of unpdf (pdf.js) the scan uses. */
export interface PdfLib { getResolvedPDFJS(): Promise<{ OPS: Record<string, number> }>; extractText(pdf: unknown, o: { mergePages: true }): Promise<{ text: string; totalPages: number }> }

/**
 * The document's text without the text a person does not see, and that text named. A document with no hidden text
 * reads exactly as lib.extractText reads it. `scanned`: the walk finished and could tell for every run of text whether a
 * person sees it. A walk that fails reports nothing and reads the text as before. `whole`: where words were cut off by a clip
 * path, the text with them in it: never read as the invoice, only asked what those words say (./cutOff.ts).
 * `where`: each hidden run also says where it stands, and more of them are listed, for the page that shows it to a person (cloud/src/ownRead.ts); nothing else changes.
 */
export async function scanPdfText(lib: PdfLib, pdf: { numPages: number; getPage(n: number): Promise<unknown> }, where = false): Promise<{ text: string; totalPages: number; hidden: HiddenText[]; scanned: boolean; layered: boolean; whole?: string }> {
  type M = [number, number, number, number, number, number];
  /** A closed shape on the page: its box, and its outline as polygons where it is no upright rectangle ("odd": how those are counted). */
  interface Shape { box: Box; poly: number[][] | null; odd: boolean; line?: Line }
  /** One subpath in its own coordinates, its curves in short straight pieces: `soft`, a point inside a curve; `closed`, its end joined to its start. */
  interface Trace { pts: number[]; soft: boolean[]; closed: boolean }
  /** What a stroke paints: its subpaths, half its width, and its ends and corners as the drawing sets them, all in the path's own coordinates (`inv` leads there from the page). */
  interface Line { inv: M; half: number; cap: number; join: number; limit: number; paths: Trace[] }
  /** The clip paths in force, innermost first. `sure` false: one this walk cannot follow is among them. */
  interface Clips { shape: Shape; up: Clips | null; n: number }
  /** A colour, each part from 0 to 1; null: not known. */
  type RGB = [number, number, number];
  /** How ink is laid over what is there: over it, darkening it in one of two ways, or in a way this walk does not follow. */
  type Laid = "over" | "multiply" | "darken" | "other";
  /** What something is painted with: a colour as the drawing gives it, a gradient between two (`gaps`: it need not fill its area), or null: not known. */
  type Ink = string | { ends: [RGB, RGB]; gaps: boolean } | null;
  /** A picture: its dots once they are known (`px`), and where they lie (`inv` leads there from the page). */
  interface Dots { id: unknown; inv: M; px: { width: number; height: number; kind: number; data: ArrayLike<number> } | null; last?: { x: number; y: number; far: number; dots: { c: RGB; alpha: number }[] } }
  /**
   * `group`: the group it is drawn in, where that one is laid on the page as one thing (./State). `color`: the darkest and the
   * lightest it can be. `gaps`: there may be nothing of it at a point of its shape.
   */
  interface Painted { shape: Shape; clips: Clips | null; sure: boolean; color: [RGB, RGB] | null; gaps: boolean; dots: Dots | null; alpha: number; at: number; picture: boolean; laid: Laid; group: number; thin: boolean }
  /** One letter under a clip path: two points on it, at its foot and its middle. */
  interface Letter { s: string; x: number; y: number; x2: number; y2: number }
  /** What a clip path leaves of a run: the words cut off or cut through, the words a person sees whole, and the points on those. */
  interface Cut { cut: string; rest: string; most: boolean; points: [number, number][] }
  /** One run of text: its font, and whether that draws its letters; the points on its letters that are asked about (`letters`: all of them, under a clip path; `grid`: where each one lies, on its line), its em's height and width on the page, and how it is painted. */
  interface Run { /** Its digits stand elsewhere than they are read. */ astray: boolean; font: string; ink: "yes" | "blank" | "unsure"; text: string; y: number; size: number; high: number; wide: number; points: [number, number][]; letters: Letter[] | null; grid: { m: M; em: number; rise: number; mid: number[]; half: number[] }; paints: { color: RGB | null; alpha: number; least: number }[]; laid: Laid; group: number; none: boolean; heap: boolean; off: boolean; sized: boolean; sure: boolean; clips: Clips | null; at: number }
  /** What pdf.js keeps of a page beside its operations: fonts, pictures, gradients. */
  interface Kept { get(id: unknown, then?: (o: unknown) => void): unknown; has?(id: unknown): boolean }
  interface Item { str: string; hasEOL: boolean; transform: number[] }
  type Box = [number, number, number, number];
  // Shown to a person, a program that draws letter by letter makes a run of each: enough of them for a whole sentence.
  const MAX_RUNS = where ? 4_000 : 40, MAX_CHARS = 200, TINY = 2, CONTRAST = 1.12, CLEAR = 0.05, OPAQUE = 0.95;
  // Small letters have to stand out more than that to be read, and large ones less (a pale word across the page is a watermark).
  const SMALL = 14, SMALL_LEAST = 1.2, LARGE = 36, LARGE_LEAST = 1.06;
  // An outline is a line, not a letter: it has to stand out more, and be at least this wide on the page (in points).
  const OUTLINE = 1.5, HAIR = 0.2;
  // How far up a letter it is looked at, in parts of the em: from just above its foot to where a small letter ends.
  const HEIGHTS = [0.04, 0.13, 0.22, 0.31, 0.4];
  // A picture over less of the page than this is one laid on it; over more, the page is a scan.
  const MOST_OF_IT = 0.5;
  // How nine typefaces draw the digits 0 to 9 (Liberation Sans and Serif, JetBrains Mono, Inter, FreeSans, FreeSerif, Unifont, Loma):
  // ten by fourteen dots each, four to a sign. And how near a drawing is to another digit, and how far from its own, to be that other one.
  const SHAPES = "1e0fc61b86c0f03c0f03c0f03619863f0781c0f06c1300c0300c0300c0300c0307fbff3f1fe6198701806030180c06030180ffbff3f1fe61907018061f03c0180340f877f8fc0301c0703c1b0cc3318cc33ffffc0c0300c7f9fe60180601fcff90700c0340f867f8fc1f0fe61980e037cffb86e1f8361d863f87cffdff0180403018060300c03018060180603f1fe61b87619863f1fe61b03c0f877f8fc3e1fc61b86c1f0761dcf3ec07019867f0f81f0fe31dc761d876dfb6e1b86e3b8c7f0f80787e3f0dc2701c0701c060380e038fffff0f87f39dc761c070381c0e070381c0ffbfe3fcff0181c0e07c1f80e0380ee3b9eff1f80180e070381c06039dc7e1bfeff80e0380e3fcff301c0701fc7f80e0380ee3b9eff1f80381c0e0301c0fc7f9c7e1f87e1f8e7f0f8fffffe1f8ec301c0e0381c070381c0703800f8ff39dc771cee3f1fe61b87e1b8e7f0f81f0fe71f87e1f87e39fe3f0380c070381c00f07e30d8360f03c0f03c0f06c1b0c7e0f00707c3b09c0601806018060380c0300c0300f87f30cc300c030180c06030381c0ffbfe0f87f30c8300c060f03e01807c1b067f0f801c0f03c1f0d866118c661bffffc0c0300c3fcff300c0601fc7f8060180681b0cfe0f00f07e30d816037cffb86c1b06c1b0e7f0f07fdff0180603018060301806030180603000f87f30dc370cc61f0fe61b07c1b067f0f80f0fe70d8360d8361dff3ec0681b0c7e0f01e0fc739cee1f87e1f87e1f87739fe3f0780301c3f0fc3f01c0701c0701c0701c0701c3f1fe73b87e1c070381c0e0f0781fefffff3e1fe73b8e6381e0f03e03d87e1dfe7f8fc0783e0f87e3f8de6799efffffffc1e0781e3f9fe7f9c06e1fc7f98701c07e1ffe7f0f81f0fe739c6603bcffbcee1f8761dfe3f078fffffffc0e0701c0e0381c0701c0e0380e01e1fe73986619fe3f1fee1f87e1dfe7f8fc1e1fc73b86e1f8773dff3dc27639de7f0f81e0fc331024391e46962789c2408cc3f0780c0701c1b00c0300c0300c0300c0303f1fe3f1fe409020081e07060380c0401007f9fe3f1fe409020083e1f00200802409027f8fc0301c0706c3318c4310c7f9fe0300c0300c7f9fe40100401fc7f00200802009027f8fc1f0fc30100401fc7f10240902409027f8fc7f9fe008020300c0300c0701806018060183f1fe40902409fe3f10240902409027f8fc3f1fe40902409fe3f802008020080c3f0f80f07e39cc771d87e1f87e1b8ee339c7e0f00301c0f07c3e0980e0380e0301c0701c0700f87f38cc300c070381c0e0f030180ffbfe0f87f39cc701c1e0f03e01c06e1b9c7f0f001c0703c1f0d87e3b9ce63bffffc1c070181fc7f380c07e1fc7f88601806c3b9cfe1f00f87f39cc3641fcffb8ee1b8ee3b9cfe1f07fdff0180c060301c0e0301c060380e03000f87f39cc731cfe1f1fee1f86e1b9eff1f00f87f39dc771dc771dff3f806c3b9cfe1f01e0cc739ce73bcff3fcff3dce739ce330780e0f87e0781e0781e0781e0781e0781e1fe7e19c4390e0380e070180c060301fefffff7e19c4390e0381c1e07c0380f03f0ec79f80381e0783e1b84e3398e43bffffc0e0380e7f9fe7f180601b07f00e03c0fc3f0ec79f81f0e6719c0703f8ff3cef3fcf73dce3387cffffeffb060300c060180c0301c060380c03f1ce739ce739ce3f1cc73bcff3dce738fc3e1cc73bcef3fcf73cff1fc0e4390e671f81e0fc61986619866d9b661986619863f0781c0f06c3300c0300c0300c0300c0307fbff1e0fc61986018060300c06030180c07f9ff7f9fe030180c0780f00601806619863f078030180e0301806031986619fe7f806018067f9fc60180601f83f00601806619863f078060301c060300f87f186e1f03e1d863f078fffffe1b860300c07018060300c070180601e0fc61986618cc1e0fc61b87e1d867f8781e0fc61b87c0f87618fe1f01c060380c060";
  const COLS = 10, ROWS = 14, NEAR = 0.3, FAR = 0.12, TIMES = 1.3, APART_BY = 0.05, ALIKE = 0.12;
  // The most text-against-shape comparisons made for one page, and the most steps of any other kind for one document: a
  // drawing made to stall the walk (very many shapes times very many runs of text) is not judged by what is under or over
  // its text, and is said not to be checked; the checks that need no shape still run.
  const MAX_COMPARE = 4_000_000, MAX_STEPS = 20_000_000, MAX_CLIPS = 60, MAX_POINTS = 48;
  // How many places along a gradient pdf.js takes its colours at, and how far apart those may lie on the page (in points)
  // for a band between two of them to be thinner than any letter. What one dot of a picture costs, in steps: two colours mixed.
  const PLACES = 840, APART = 2.5, DOT = 10;
  const mul = (m: M, n: M): M => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  const at = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const scale = (m: M): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  /** The most a transform makes a length longer. */
  const most = (m: M): number => { const s = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 + m[3] ** 2, d = m[0] * m[3] - m[1] * m[2]; return Math.sqrt((s + Math.sqrt(Math.max(0, s * s - 4 * d * d))) / 2); };
  const BLACK: RGB = [0, 0, 0], WHITE: RGB = [1, 1, 1];
  const lum = (c: RGB): number => { const [x, y, z] = c.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!; };
  const contrast = (a: RGB, b: RGB): number => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** What a colour leaves of what is there. */
  const lay = (there: RGB, c: RGB, alpha: number, laid: Laid): RGB => {
    const one = (t: number, v: number): number => t + ((laid === "multiply" ? t * v : laid === "darken" ? Math.min(t, v) : v) - t) * alpha;
    return [one(there[0], c[0]), one(there[1], c[1]), one(there[2], c[2])];
  };
  const darkest = (a: RGB, b: RGB): RGB => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
  const lightest = (a: RGB, b: RGB): RGB => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
  const same = (a: RGB, b: RGB): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const inside = (b: Box, x: number, y: number): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  let steps = 0;
  /** Whether a point lies in a shape: its box, then its outline by winding number (or even-odd). */
  const holds = (s: Shape, x: number, y: number): boolean => {
    steps++;
    if (!inside(s.box, x, y)) return false;
    if (s.line) return onLine(s.line, x, y);
    if (!s.poly) return true;
    let turns = 0, crossed = 0;
    for (const p of s.poly) {
      if (steps > MAX_STEPS) return false; // the run it was asked for is then said not to be checked
      steps += p.length / 2;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const x0 = p[j]!, y0 = p[j + 1]!, x1 = p[i]!, y1 = p[i + 1]!;
        if (y0 > y === y1 > y || x >= ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) continue;
        crossed++; turns += y1 > y0 ? 1 : -1;
      }
    }
    return s.odd ? crossed % 2 === 1 : turns !== 0;
  };
  /** Whether a stroke paints a point: along one of its pieces, at an end, or in a corner. */
  const onLine = (l: Line, px: number, py: number): boolean => {
    const [x, y] = at(l.inv, px, py), h = l.half;
    const near = (qx: number, qy: number): boolean => (x - qx) ** 2 + (y - qy) ** 2 <= h * h;
    for (const { pts, soft, closed } of l.paths) {
      const n = pts.length / 2;
      if (steps > MAX_STEPS) return false; // the run it was asked for is then said not to be checked
      steps += n / 2;
      // A line of no length: a dot, round or square, or nothing.
      if (n === 1) { if (l.cap === 1 ? near(pts[0]!, pts[1]!) : l.cap === 2 && Math.abs(x - pts[0]!) <= h && Math.abs(y - pts[1]!) <= h) return true; continue; }
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n, x0 = pts[i * 2]!, y0 = pts[i * 2 + 1]!, dx = pts[j * 2]! - x0, dy = pts[j * 2 + 1]! - y0, d = Math.hypot(dx, dy);
        const ux = dx / d, uy = dy / d, qx = x - x0, qy = y - y0, along = qx * ux + qy * uy, first = !closed && i === 0, last = !closed && i === n - 2;
        if (Math.abs(qx * uy - qy * ux) <= h && along >= (first && l.cap === 2 ? -h : 0) && along <= d + (last && l.cap === 2 ? h : 0)) return true;
        if (first) { if (l.cap === 1 && near(x0, y0)) return true; }
        else {
          // The corner where this piece begins: round, or the wedge between the outer edges, cut off (bevel) or to its point (miter).
          if (soft[i] || l.join === 1) { if (near(x0, y0)) return true; }
          else {
            const k = (i + n - 1) % n, ex = x0 - pts[k * 2]!, ey = y0 - pts[k * 2 + 1]!, e = Math.hypot(ex, ey), vx = ex / e, vy = ey / e;
            const turn = vx * uy - vy * ux, side = turn > 0 ? -1 : 1, c = vx * ux + vy * uy;
            const ax = -vy * side, ay = vx * side, bx = -uy * side, by = ux * side;
            if (turn && (ax * qy - ay * qx) * turn >= 0 && (qx * by - qy * bx) * turn >= 0 && 1 + c > 1e-9) {
              const a = qx * ax + qy * ay, b = qx * bx + qy * by;
              if (l.join === 0 && Math.sqrt(2 / (1 + c)) <= l.limit ? a <= h && b <= h : a + b <= h * (1 + c)) return true;
            }
          }
        }
        if (last && l.cap === 1 && near(x0 + dx, y0 + dy)) return true;
      }
    }
    return false;
  };
  const clipped = (c: Clips | null, x: number, y: number): boolean => { for (let k = c; k; k = k.up) if (!holds(k.shape, x, y)) return true; return false; };
  /** The upright box of a rectangle under a transform; null where it does not stay upright. */
  const shapeOf = (corners: [number, number][], poly: number[][] | null, odd: boolean): Shape => {
    const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of corners) { if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y; if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y; }
    return { box, poly, odd };
  };
  const rect = (m: M, x0: number, y0: number, x1: number, y1: number): Shape => {
    const c = [at(m, x0, y0), at(m, x1, y0), at(m, x1, y1), at(m, x0, y1)];
    return shapeOf(c, Math.abs(m[1]) + Math.abs(m[2]) < 1e-9 || Math.abs(m[0]) + Math.abs(m[3]) < 1e-9 ? null : [c.flat()], false);
  };
  /** A path as pdf.js gives it ([op, x, y, ...]) as its subpaths; null: not in that form, or a curve too wide to follow. */
  const traced = (m: M, data: ArrayLike<number> | null | undefined): Trace[] | null => {
    if (!data || typeof data.length !== "number") return null;
    const all: Trace[] = [], long = most(m);
    let cur: Trace | null = null, drawn = false, x = 0, y = 0, sx = 0, sy = 0;
    const end = (closed: boolean): void => {
      if (cur && (drawn || closed)) {
        const p = cur.pts;
        if (closed && p.length > 2 && p[0] === p[p.length - 2] && p[1] === p[p.length - 1]) { p.length -= 2; cur.soft.length--; }
        cur.closed = closed && p.length > 2;
        all.push(cur);
      }
      cur = null; drawn = false;
    };
    const put = (px: number, py: number, soft: boolean): void => {
      if (!cur) cur = { pts: [x, y], soft: [false], closed: false };
      drawn = true;
      if (px !== x || py !== y) { cur.pts.push(px, py); cur.soft.push(soft); }
      x = px; y = py;
    };
    for (let i = 0; i < data.length;) {
      steps++;
      const op = data[i++]!;
      if (op === 0) { end(false); x = sx = data[i]!; y = sy = data[i + 1]!; i += 2; cur = { pts: [x, y], soft: [false], closed: false }; }
      else if (op === 1) { put(data[i]!, data[i + 1]!, false); i += 2; }
      else if (op === 2 || op === 3) {
        const c = [x, y, ...Array.from({ length: op === 2 ? 6 : 4 }, (_v, k) => data[i + k]!)];
        let bend = 0;
        for (let k = 0; k + 5 < c.length; k += 2) bend = Math.max(bend, Math.hypot(c[k]! - 2 * c[k + 2]! + c[k + 4]!, c[k + 1]! - 2 * c[k + 3]! + c[k + 5]!) * long);
        // As many pieces as keep them within half a point of the curve, wherever it goes.
        const n = Math.max(8, Math.ceil(Math.sqrt((op === 2 ? 1.5 : 0.5) * bend)));
        if (!(n <= 400)) return null;
        steps += n;
        // Its first and last piece begin and end in a very short one, so a corner there turns as the curve itself does.
        for (let k = 0; k <= n + 1; k++) {
          const t = k === 0 ? 0.01 / n : k === n ? 1 - 0.01 / n : k > n ? 1 : k / n, u = 1 - t;
          const on = (o: number): number => (k > n ? c[c.length - 2 + o]! : op === 2 ? u * u * u * c[o]! + 3 * u * u * t * c[2 + o]! + 3 * u * t * t * c[4 + o]! + t * t * t * c[6 + o]! : u * u * c[o]! + 2 * u * t * c[2 + o]! + t * t * c[4 + o]!);
          put(on(0), on(1), k <= n);
        }
        i += op === 2 ? 6 : 4;
      } else if (op === 4) { end(true); x = sx; y = sy; }
      else return null;
    }
    end(false);
    return all.every((t) => t.pts.every((v) => Number.isFinite(v))) ? all : null;
  };
  /** What a fill or a clip path of these subpaths covers: polygons on the page. */
  const outline = (m: M, path: Trace[] | null, odd: boolean): Shape | null => {
    if (!path) return null;
    const all: [number, number][] = [], polys: number[][] = [];
    for (const { pts } of path) { const p: number[] = []; for (let i = 0; i < pts.length; i += 2) { const q = at(m, pts[i]!, pts[i + 1]!); p.push(q[0], q[1]); all.push(q); } polys.push(p); }
    // One upright rectangle is its box: four corners (or five, the first again), each side along an axis.
    const one = polys.length === 1 ? polys[0]! : null, n = one ? one.length / 2 : 0;
    const upright = !!one && (n === 4 || (n === 5 && Math.abs(one[0]! - one[8]!) + Math.abs(one[1]! - one[9]!) < 1e-6))
      && [0, 1, 2, 3].every((k) => { const e = ((k + 1) % 4) * 2, dx = Math.abs(one[k * 2]! - one[e]!), dy = Math.abs(one[k * 2 + 1]! - one[e + 1]!); return Math.min(dx, dy) < 1e-6; });
    return shapeOf(all, upright ? null : polys, odd);
  };
  /** What a stroke of these subpaths covers, exactly; null: nothing, its page is pressed flat. */
  const stroked = (m: M, path: Trace[], o: { half: number; cap: number; join: number; limit: number }): Shape | null => {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!(Math.abs(det) > 1e-12)) return null;
    // How far beyond its points it reaches: half its width, a square end's corner, the point of a sharp corner.
    let far = o.cap === 2 ? 1.4143 : 1;
    if (o.join === 0) for (const { pts, soft, closed } of path) {
      const n = pts.length / 2;
      steps += n / 2;
      for (let i = closed ? 0 : 1; n > 2 && i < (closed ? n : n - 1); i++) {
        if (soft[i]) continue;
        const a = ((i + n - 1) % n) * 2, b = i * 2, c = ((i + 1) % n) * 2, vx = pts[b]! - pts[a]!, vy = pts[b + 1]! - pts[a + 1]!, ux = pts[c]! - pts[b]!, uy = pts[c + 1]! - pts[b + 1]!;
        const point = Math.sqrt(2 / Math.max(1e-9, 1 + (vx * ux + vy * uy) / (Math.hypot(vx, vy) * Math.hypot(ux, uy))));
        if (point <= o.limit && point > far) far = point;
      }
    }
    const all: [number, number][] = [];
    for (const { pts } of path) for (let i = 0; i < pts.length; i += 2) all.push(at(m, pts[i]!, pts[i + 1]!));
    const { box } = shapeOf(all, null, false), dx = o.half * far * Math.hypot(m[0], m[2]), dy = o.half * far * Math.hypot(m[1], m[3]);
    const inv: M = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
    return { box: [box[0] - dx, box[1] - dy, box[2] + dx, box[3] + dy], poly: null, odd: false, line: { inv, ...o, paths: path } };
  };
  /** The pieces of a thin stroke that come near a box on the page, for the many points asked about there; null: none. */
  const nearby = (s: Shape, b: Box): Shape | null => {
    const l = s.line!, c = [at(l.inv, b[0], b[1]), at(l.inv, b[2], b[1]), at(l.inv, b[2], b[3]), at(l.inv, b[0], b[3])], r = l.half * 1.5;
    const x0 = Math.min(...c.map((q) => q[0])) - r, x1 = Math.max(...c.map((q) => q[0])) + r, y0 = Math.min(...c.map((q) => q[1])) - r, y1 = Math.max(...c.map((q) => q[1])) + r, paths: Trace[] = [];
    for (const t of l.paths) {
      const p = t.pts, n = p.length / 2;
      steps += n / 4;
      for (let i = 0; i < (t.closed ? n : n - 1); i++) {
        const a = i * 2, e = ((i + 1) % n) * 2;
        if (Math.max(p[a]!, p[e]!) >= x0 && Math.min(p[a]!, p[e]!) <= x1 && Math.max(p[a + 1]!, p[e + 1]!) >= y0 && Math.min(p[a + 1]!, p[e + 1]!) <= y1) paths.push({ pts: [p[a]!, p[a + 1]!, p[e]!, p[e + 1]!], soft: [false, false], closed: false });
      }
    }
    return paths.length ? { ...s, line: { ...l, paths } } : null;
  };
  const squeeze = (s: string): string => s.replace(/\s+/g, "");
  /** Dots as they are held against each other: each with some of its neighbours, about their mean, all as strong. */
  const soft = (dots: number[]): number[] => {
    const out = dots.map((_v, k) => {
      const r = Math.floor(k / COLS), c = k % COLS;
      let v = 0;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (r + i >= 0 && r + i < ROWS && c + j >= 0 && c + j < COLS) v += dots[(r + i) * COLS + c + j]! * (i && j ? 1 : i || j ? 2 : 4);
      return v;
    });
    const mean = out.reduce((a, b) => a + b, 0) / out.length, all = Math.hypot(...out.map((v) => v - mean)) || 1;
    return out.map((v) => (v - mean) / all);
  };
  let shapes: number[][] | null = null;
  /** How far an outline is from each of the ten digits, as nine typefaces draw them; null: it cannot be held against them. */
  const digitsFar = (path: Trace[]): number[] | null => {
    const polys = path.map((t) => t.pts), all = polys.flat(), xs = all.filter((_v, i) => i % 2 === 0), ys = all.filter((_v, i) => i % 2 === 1);
    const x0 = xs.reduce((a, b) => Math.min(a, b), Infinity), x1 = xs.reduce((a, b) => Math.max(a, b), -Infinity), y0 = ys.reduce((a, b) => Math.min(a, b), Infinity), y1 = ys.reduce((a, b) => Math.max(a, b), -Infinity), high = y1 - y0;
    if (!(high > 0) || all.length > 20_000) return null;
    // Two rows of points to a dot and two in each: where the outline's edges cross that row, and which way.
    const left = (x0 + x1) / 2 - (high * COLS) / ROWS / 2, step = high / ROWS, dots = Array<number>(COLS * ROWS).fill(0);
    for (let r = 0; r < ROWS * 2; r++) {
      const y = y1 - ((r + 0.5) * step) / 2, edges: [number, number][] = [];
      for (const p of polys) for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[j + 1]! > y !== p[i + 1]! > y) edges.push([((p[i]! - p[j]!) * (y - p[j + 1]!)) / (p[i + 1]! - p[j + 1]!) + p[j]!, p[i + 1]! > p[j + 1]! ? 1 : -1]);
      steps += all.length / 2 + edges.length * COLS;
      for (let c = 0; c < COLS * 2; c++) { const x = left + ((c + 0.5) * step) / 2; if (edges.reduce((n, e) => n + (x < e[0] ? e[1] : 0), 0)) dots[(r >> 1) * COLS + (c >> 1)]! += 0.25; }
    }
    const mine = soft(dots);
    const one = (COLS * ROWS) / 4;
    shapes ??= Array.from({ length: SHAPES.length / one }, (_v, k) => soft([...SHAPES.slice(k * one, (k + 1) * one)].flatMap((h) => [8, 4, 2, 1].map((b) => (parseInt(h, 16) & b ? 1 : 0)))));
    const far = Array<number>(10).fill(2);
    shapes.forEach((s, k) => { let same = 0; for (let i = 0; i < s.length; i++) same += s[i]! * mine[i]!; far[k % 10] = Math.min(far[k % 10]!, 1 - same); });
    steps += (shapes.length * COLS * ROWS) / 10;
    return far;
  };
  /** Whether an outline is this digit's: "other" where it is plainly another one, "unsure" where it looks more like another. */
  const digitDrawn = (path: Trace[], digit: number): "yes" | "other" | "unsure" => {
    const far = digitsFar(path);
    if (!far) return "unsure";
    const own = far[digit]!, next = Math.min(...far.filter((_v, k) => k !== digit));
    return next < NEAR && own > FAR && own > TIMES * next && own - next > APART_BY ? "other" : next < own ? "unsure" : "yes";
  };
  const merged = (texts: string[]): string => texts.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");

  const plain = await lib.extractText(pdf, { mergePages: true });
  const hidden: HiddenText[] = [];
  // A page that is a picture with text in the invisible mode under it (a searchable scan): the layer is read, and the
  // caller is told, because what a person sees there is the picture.
  let layered = false, sure = true;
  let texts: string[], whole: string | undefined;
  try {
    const { OPS } = await lib.getResolvedPDFJS();
    const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const ODD = new Set([OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke]);
    /** What draws anything at all in a font's own small picture of a letter. */
    const DRAWN = new Set(Object.entries(OPS).filter(([k]) => /^paint|^constructPath$|^shadingFill$|^showText$|^rawFillPath$/.test(k)).map(([, v]) => v));
    const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const IMAGES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject].filter((v) => v !== undefined));
    const layers = await (pdf as { getOptionalContentConfig?: () => Promise<{ isVisible(g: unknown): boolean }> }).getOptionalContentConfig?.();
    const pages: string[] = [], full: (string | null)[] = [];
    /** The fonts that draw a digit as another one: no digit of theirs is read. */
    const bars = new Set<string>(), noBars = new Set<string>(), liars = new Set<string>(), known = new Map<string, string>();
    /** The fonts every reader has, whose letters the file says are other letters: no word of theirs is read. */
    const misnamed = new Set<string>();
    let cutAny = false;
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = (await pdf.getPage(p)) as { commonObjs?: Kept; objs?: Kept; view?: number[]; rotate?: number; userUnit?: number; cleanup?(): unknown; getAnnotations?(o: { intent: string }): Promise<Record<string, unknown>[]>; getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getTextContent(): Promise<{ items: Item[] }> };
      const ops = await page.getOperatorList();
      // Too small to read is measured on the page as it is shown: a page of two metres each way is shown as large as a sheet (by its shorter side: a long strip is scrolled).
      const view = page.view ?? [0, 0, 0, 0], per = Math.max(1, Number(page.userUnit) || 1), tiny = (TINY * Math.max(1, (Math.min(Math.abs(view[2]! - view[0]!), Math.abs(view[3]! - view[1]!)) * per) / 1800)) / per;
      /** The part of the page that is shown: what stands beside it is cut off, as by any other box. */
      const sheet: Shape = { box: [Math.min(view[0]!, view[2]!), Math.min(view[1]!, view[3]!), Math.max(view[0]!, view[2]!), Math.max(view[1]!, view[3]!)], poly: null, odd: false }, shows = page.view?.length === 4 && sheet.box[2] > sheet.box[0] && sheet.box[3] > sheet.box[1];
      const kept = (id: unknown): Kept | undefined => (typeof id === "string" && id.startsWith("g_") ? page.commonObjs : page.objs);
      /**
       * What q and Q keep. `group`: the opacity of the groups around; `laid`: how it is laid; `masked`: under a soft mask.
       * `one`: the outermost group around that is laid on the page as one thing (see-through, blended or knocked out; 0: none);
       * `as`: how that one is laid; `base`: the coordinates a pattern is drawn in; `apart`: in a group that does not see the page under it, where a blend blends with nothing.
       */
      interface State { ctm: M; fill: Ink; stroke: Ink; alpha: number; strokeAlpha: number; group: number; laid: Laid; one: number; as: Laid; apart: boolean; masked: boolean; base: M; clips: Clips | null; clipSure: boolean; line: number; cap: number; join: number; limit: number; broken: boolean; font: Font; mode: number; size: number | null; /** A size below nought draws the line turned half round. */ turned: boolean; across: number; rise: number; letter: number; word: number; leading: number }
      /** What a font says of its own measure: its glyphs' unit on the em, and whether it is written downwards. */
      interface Font { unit: number; /** How high its em is, in parts of the size. */ em: number; down: boolean; name?: string; kept?: FontKept }
      /** Of the library's own record of a font: whether it is in the file, and for one drawn as small pictures, what draws each letter. */
      interface FontKept { fontMatrix?: number[]; bbox?: number[]; missingFile?: boolean; isType3Font?: boolean; charProcOperatorList?: Map<string, Pen> | Record<string, Pen> }
      interface Pen { fnArray: number[]; argsArray: unknown[][] }
      /** How a letter is drawn: as the file says, not at all, as another digit, as another letter, or so that nobody can tell; "0" to "9": as that digit, where the file says it is no digit or more than one. */
      type Glyph = string;
      const FONT: Font = { unit: 0.001, em: 1, down: false }, fonts = new Map<unknown, Font>();
      /** What a font in the file draws for a letter, in thousandths of its size; `empty`: nothing. A null path: not known. */
      const outlineOf = (f: Font, c: { fontChar?: unknown; operatorListId?: unknown }): { path: Trace[] | null; empty: boolean } => {
        if (!f.kept || typeof c.fontChar !== "string") return { path: null, empty: false };
        const by = c.fontChar;
        let path: Trace[] | null = null, empty = false;
        const flat: M = [1000, 0, 0, 1000, 0, 0];
        if (f.kept.isType3Font) {
          const by = f.kept.charProcOperatorList, id = String(c.operatorListId), ops = by instanceof Map ? by.get(id) : by && Object.hasOwn(by, id) ? by[id] : undefined;
          if (ops) {
            const drawn = ops.fnArray.flatMap((fn, k) => (fn === OPS.constructPath ? [traced([1, 0, 0, 1, 0, 0], (ops.argsArray[k]?.[1] as ArrayLike<number>[] | null)?.[0])] : []));
            empty = !ops.fnArray.some((fn) => DRAWN.has(fn));
            if (drawn.length === 1 && !ops.fnArray.some((fn) => fn !== OPS.constructPath && DRAWN.has(fn))) {
              // A font of pictures has a measure of its own, and may be drawn upside down in it: as it comes on the page.
              const fm = f.kept.fontMatrix, on = (fm?.length === 6 ? fm.map((v) => v * 1000) : flat) as M;
              path = drawn[0]?.map((t) => ({ ...t, pts: Array.from({ length: t.pts.length / 2 }, (_v, k) => at(on, t.pts[k * 2]!, t.pts[k * 2 + 1]!)).flat() })) ?? null;
            }
          }
        } else {
          const id = `${f.name!}_path_${by}`, o = page.commonObjs?.has?.(id) ? (page.commonObjs.get(id) as { path?: ArrayLike<number> } | null) : null;
          if (o?.path) { empty = o.path.length === 0; path = empty ? null : traced(flat, o.path)?.map((t) => ({ ...t, pts: t.pts.map((v) => v * 1000) })) ?? null; }
        }
        // An outline without a width or a height paints nothing.
        if (path) { const p = path.flatMap((t) => t.pts), xs = p.filter((_v, i) => i % 2 === 0), ys = p.filter((_v, i) => i % 2 === 1); empty = !xs.some((v) => Math.abs(v - xs[0]!) > 1e-6) || !ys.some((v) => Math.abs(v - ys[0]!) > 1e-6); }
        return { path, empty };
      };
      /**
       * A sign of a font's own that is a flat bar at the height of a hyphen: programs write the hyphen of an invoice number so, where
       * the font has another one for between figures, and the file then has no letter for it (29 Dec 2026). It is read as the hyphen it is.
       */
      const isBar = (f: Font, c: { fontChar?: unknown; operatorListId?: unknown }): boolean => {
        try {
          const { path } = outlineOf(f, c), pts = path?.length === 1 ? path[0]!.pts : [], xs = pts.filter((_v, i) => i % 2 === 0), ys = pts.filter((_v, i) => i % 2 === 1);
          if (xs.length < 4 || xs.length > 60) return false;
          const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), mid = (Math.max(...ys) + Math.min(...ys)) / 2;
          return h > 20 && h < 200 && w > 150 && w < 700 && w > 1.5 * h && mid > 180 && mid < 480;
        } catch { return false; }
      };
      /** A digit or a letter of a run, by what its font draws for it. */
      const glyphOf = (f: Font, c: { unicode?: unknown; fontChar?: unknown; operatorListId?: unknown; isInFont?: unknown }): Glyph => {
        const u = c.unicode, by = c.fontChar;
        if (!f.kept || typeof u !== "string" || typeof by !== "string") return "yes";
        // A space, a point, nothing at all, two digits for one, or a letter that no typeface draws as a digit: asked only whether a digit is drawn there (29 Dec 2026: "3907,50" whose 3 the file calls a space was read as 907,50).
        const odd = !/^[\p{L}\p{N}]+$/u.test(u) || /^\p{Nd}{2,}$/u.test(u) || /^[abdehknpqsuvwxyAEFHKMNPRUVWXY]$/.test(u), none = !squeeze(u);
        const key = `${f.name!}\0${by}\0${u}\0${typeof c.operatorListId === "string" ? c.operatorListId : ""}`, had = known.get(key);
        if (had) return had;
        const digit = /^[0-9]$/.test(u);
        let got: Glyph = "yes";
        try {
          // A font every reader has of itself: it draws the sign its own code page names, whatever the file says that is.
          if (f.kept.missingFile && !f.kept.isType3Font) got = by === u ? "yes" : /^[0-9]$/.test(by) && !/^\p{N}$/u.test(u) ? by : digit && /^[!-~]$/.test(by) ? "other" : /^[A-Za-z]$/.test(by) && /^[A-Za-z]$/.test(u) && by.toLowerCase() !== u.toLowerCase() ? "letter" : "yes";
          else {
            const { path, empty } = outlineOf(f, c);
            if (odd) {
              // Standing on the line and as tall as a digit is; "!" and "\\" are near enough to a 1, and a lozenge to a 0. A space that is not in the font at all is given a box by the library.
              const ys = path && !empty && c.isInFont !== false ? path.flatMap((t) => t.pts.filter((_v, i) => i % 2 === 1)) : [], foot = ys.reduce((a, b) => Math.min(a, b), Infinity), top = ys.reduce((a, b) => Math.max(a, b), -Infinity);
              const far = Math.abs(foot) < 60 && top > 500 && top < 850 ? digitsFar(path!) : null, best = far ? Math.min(...far) : 2, as = far ? String(far.indexOf(best)) : "";
              got = best < ALIKE && !(as === "1" && /[!|/\\\u00a1]/.test(u)) && !(as === "0" && /\p{S}/u.test(u)) ? as : none && ys.length ? "unsure" : empty && /^[\p{L}\p{N}]+$/u.test(u) ? "blank" : "yes";
            } else got = empty ? "blank" : !digit ? "yes" : path ? digitDrawn(path, Number(u)) : "unsure";
          }
        } catch { /* not kept: nothing is said of it */ }
        known.set(key, got);
        return got;
      };
      /**
       * A font counts its widths by its own matrix, which need not be thousandths. How high a letter of small pictures is, only its own
       * box says where the matrix is coarse (a font of dots: sixty-four to the em); never higher than by the matrix alone.
       */
      const measure = (o: FontKept): { unit: number; em: number } => {
        const unit = Math.abs(o.fontMatrix?.[0] || 0.001), high = Math.abs(Number(o.bbox?.[3] ?? 0) - Number(o.bbox?.[1] ?? 0)) * unit;
        return { unit, em: !o.isType3Font ? 1 : unit > 0.001 && high > 0 ? Math.min(unit * 1000, high) : unit * 1000 };
      };
      const fontOf = (id: unknown): Font => {
        let f = fonts.get(id);
        if (!f) {
          f = FONT;
          try { const o = page.commonObjs?.get(id) as (FontKept & { vertical?: boolean }) | undefined; if (o) f = { ...measure(o), down: o.vertical === true, name: String(id), kept: o }; } catch { /* a font that did not load: the usual measure */ }
          fonts.set(id, f);
        }
        return f;
      };
      let g: State = { ctm: [1, 0, 0, 1, 0, 0], fill: "#000000", stroke: "#000000", alpha: 1, strokeAlpha: 1, group: 1, laid: "over", one: 0, as: "over", apart: false, masked: false, base: [1, 0, 0, 1, 0, 0], clips: null, clipSure: true, line: 1, cap: 0, join: 0, limit: 10, broken: false, font: FONT, mode: 0, size: null, turned: false, across: 1, rise: 0, letter: 0, word: 0, leading: 0 };
      const stack: State[] = [];
      const push = (): void => { stack.push(g); g = { ...g }; };
      const pop = (): void => { const s = stack.pop(); if (s) g = s; };
      // The text line's matrix, and how far along it the next run starts.
      let tm: M = [1, 0, 0, 1, 0, 0], along = 0, letters = false, notes = 0;
      const shown: boolean[] = [];
      /** What is drawn, in order; `lines`: the thin ones among it, none of which hides text by itself. */
      const painted: Painted[] = [], lines: Painted[] = [];
      const runs: Run[] = [], spelled: string[] = [];
      /** Digits the page shows that the file says are none, each with its place; those a note draws on the page, or a sign of the font's own; and the figures drawn last. */
      const figures: { text: string; box: Box }[] = [], noted: Box[] = [];
      let before: [number, number] | null = null;
      let signs = 0, noLetters = 0;
      let waiting: "clip" | "eoClip" | null = null;
      const clip = (s: Shape | null): void => {
        if (!s || (g.clips?.n ?? 0) >= MAX_CLIPS) g.clipSure = false;
        else g.clips = { shape: s, up: g.clips, n: (g.clips?.n ?? 0) + 1 };
      };
      /** How what is drawn now is laid on the page. */
      const laying = (): Laid => (g.laid === "over" ? g.as : g.one || g.apart ? "other" : g.laid);
      const rgb = (hex: Ink): RGB | null => { const h = typeof hex === "string" && /^#([0-9a-f]{6})$/i.exec(hex); return h ? ([0, 2, 4].map((i) => parseInt(h[1]!.slice(i, i + 2), 16) / 255) as RGB) : null; };
      const ends = (ink: Ink): [RGB, RGB] | null => { if (ink && typeof ink === "object") return ink.ends; const c = rgb(ink); return c && [c, c]; };
      const gradients = new Map<unknown, { ink: Ink; long: number }>();
      /**
       * A gradient by its name (axial or radial), drawn under this transform: the darkest and the lightest its colours make.
       * Null: any other shading or pattern, and one so long on the page that a letter fits between two places its colours are known at.
       */
      const gradient = (id: unknown, m: M): Ink => {
        const had = gradients.get(id);
        if (had) return had.long * most(m) <= PLACES * APART ? had.ink : null;
        let ink: Ink = null, long = Infinity;
        try {
          const o = kept(id)?.has?.(id) ? (kept(id)!.get(id) as unknown[]) : null, stops = Array.isArray(o) && o[0] === "RadialAxial" && Array.isArray(o[3]) ? (o[3] as [number, string][]).map((x) => x[1]) : [];
          steps += stops.length;
          if (Array.isArray(o)) { const [p0, p1] = [o[4], o[5]] as number[][]; long = Math.hypot(p1![0]! - p0![0]!, p1![1]! - p0![1]!) + Math.abs(Number(o[7] ?? 0) - Number(o[6] ?? 0)); }
          const all = stops.map(rgb), known = all.filter((c): c is RGB => c !== null);
          // Beyond its ends it may stop, a round one always may, and a box of its own cuts it off.
          if (known.length && all.every((c, k) => c || stops[k] === "transparent")) ink = { ends: [known.reduce(darkest), known.reduce(lightest)], gaps: known.length < all.length || (o as unknown[])[1] !== "axial" || !!(o as unknown[])[2] };
        } catch { /* not kept: its colour is not known */ }
        gradients.set(id, { ink, long });
        return long * most(m) <= PLACES * APART ? ink : null;
      };
      /** Where a gradient that is a colour lies: by its own matrix, in the coordinates of what is drawn around it. */
      const patternAt = (m: unknown): M => ((Array.isArray(m) || ArrayBuffer.isView(m)) && (m as ArrayLike<number>).length === 6 ? mul(Array.from(m as ArrayLike<number>) as unknown as M, g.base) : g.base);
      /** Where a picture's dots lie, drawn in the unit square of the transform in force. One picture in one place is one of these. */
      const placed = new Map<unknown, Map<string, Dots | null>>();
      const dotsOf = (id: unknown): Dots | null => {
        const m = g.ctm, det = m[0] * m[3] - m[1] * m[2], key = m.join();
        let all = placed.get(id);
        if (!all) placed.set(id, (all = new Map()));
        if (!all.has(key)) all.set(key, Math.abs(det) > 1e-12 ? { id, px: null, inv: [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det] } : null);
        return all.get(key)!;
      };
      const paint = (shape: Shape, color: Ink, alpha: number, i: number, o: { picture?: true; thin?: boolean; sure?: boolean; gaps?: true; dots?: Dots | null } = {}): void => {
        // However little it is: many of them make a panel, or a cover.
        if (!shown.includes(false) && alpha * g.group > 0) (o.thin ? lines : painted).push({ shape, clips: g.clips, sure: g.clipSure && !g.masked && o.sure !== false, color: ends(color), gaps: !!o.gaps || (typeof color === "object" && !!color?.gaps), dots: o.dots ?? null, alpha: Math.min(1, alpha * g.group), at: i, picture: !!o.picture, laid: laying(), group: g.one, thin: !!o.thin });
      };
      /** Half a line's width on the page, where it is widest: no line is drawn thinner than a hair. */
      const halfLine = (): number => Math.max(0.25, (g.line * most(g.ctm)) / 2);
      /** Whether a line is broken by more than a hair: what stands in its gaps may be seen. */
      const dashed = (v: unknown): boolean => {
        const all = Array.isArray(v) ? v.map(Number) : [], on = all.length % 2 ? [...all, ...all] : all;
        return on.reduce((n, x, k) => n + (k % 2 ? x : 0), 0) > 0.1 * on.reduce((n, x) => n + x, 0);
      };
      const color = (v: unknown): string | null => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
      const move = (x: number, y: number): void => { tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + x * tm[0] + y * tm[2], tm[5] + x * tm[1] + y * tm[3]]; along = 0; };
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i], a = ops.argsArray[i] ?? [];
        if (fn === OPS.save) push();
        else if (fn === OPS.restore) pop();
        else if (fn === OPS.paintFormXObjectBegin) {
          push();
          const m = a[0] as number[] | null, b = a[1] as number[] | null;
          if (m && m.length === 6) g.ctm = mul(m as unknown as M, g.ctm);
          g.base = g.ctm;
          if (b && b.length === 4) clip(rect(g.ctm, b[0]!, b[1]!, b[2]!, b[3]!));
        } else if (fn === OPS.paintFormXObjectEnd) pop();
        else if (fn === OPS.beginGroup) {
          // A group is drawn apart and laid on the page with the opacity it was called with: inside, opacity starts at 1.
          push();
          const o = a[0] as { smask?: unknown; isolated?: boolean; knockout?: boolean } | undefined, as = laying();
          if (g.alpha < 1 || as !== g.as || o?.knockout) { g.one ||= i + 1; g.as = as; }
          if (o?.isolated) g.apart = true;
          g.group *= g.alpha; g.alpha = 1; g.strokeAlpha = 1; g.laid = "over";
          if (o?.smask) g.masked = true;
        } else if (fn === OPS.endGroup) pop();
        // A note on the page (a stamp, a form field) is drawn over it, and its own words are not in the text layer.
        else if (fn === OPS.beginAnnotation) {
          push(); notes++;
          const t = a[2] as number[] | undefined, m = a[3] as number[] | undefined;
          Object.assign(g, { ctm: [1, 0, 0, 1, 0, 0], clips: null, clipSure: true, alpha: 1, strokeAlpha: 1, group: 1, laid: "over", one: 0, as: "over", apart: false, masked: false, line: 1, cap: 0, join: 0, limit: 10, broken: false } satisfies Partial<State>);
          if (t?.length === 6) g.ctm = mul(t as unknown as M, g.ctm);
          if (m?.length === 6) g.ctm = mul(m as unknown as M, g.ctm);
          g.base = g.ctm;
        } else if (fn === OPS.endAnnotation) { pop(); notes = Math.max(0, notes - 1); }
        else if (fn === OPS.beginMarkedContent) shown.push(true);
        else if (fn === OPS.beginMarkedContentProps) {
          let on = true;
          if (a[0] === "OC") { if (layers) on = layers.isVisible(a[1]); else sure = false; }
          shown.push(on);
        } else if (fn === OPS.endMarkedContent) shown.pop();
        else if (fn === OPS.transform) g.ctm = mul(a as unknown as M, g.ctm);
        else if (fn === OPS.setFillRGBColor) g.fill = color(a[0]);
        else if (fn === OPS.setStrokeRGBColor) g.stroke = color(a[0]);
        else if (fn === OPS.setFillColorN && a[0] === "Shading") g.fill = gradient(a[1], patternAt(a[2]));
        else if (fn === OPS.setStrokeColorN && a[0] === "Shading") g.stroke = gradient(a[1], patternAt(a[2]));
        // A pattern, or a colour space this walk does not follow: the colour is not known.
        else if (fn === OPS.setFillColorN || fn === OPS.setFillColor || fn === OPS.setFillGray || fn === OPS.setFillCMYKColor || fn === OPS.setFillColorSpace) g.fill = null;
        else if (fn === OPS.setStrokeColorN || fn === OPS.setStrokeColor || fn === OPS.setStrokeGray || fn === OPS.setStrokeCMYKColor || fn === OPS.setStrokeColorSpace) g.stroke = null;
        else if (fn === OPS.setFillTransparent) g.fill = "none";
        else if (fn === OPS.setStrokeTransparent) g.stroke = "none";
        else if (fn === OPS.setLineWidth) g.line = Math.abs(Number(a[0]));
        else if (fn === OPS.setLineCap) g.cap = Number(a[0]);
        else if (fn === OPS.setLineJoin) g.join = Number(a[0]);
        else if (fn === OPS.setMiterLimit) g.limit = Number(a[0]);
        else if (fn === OPS.setDash) g.broken = dashed(a[0]);
        else if (fn === OPS.setGState) {
          for (const [k, v] of (a[0] as [string, unknown][] | undefined) ?? []) {
            if (k === "ca" && typeof v === "number") g.alpha = v;
            else if (k === "CA" && typeof v === "number") g.strokeAlpha = v;
            else if (k === "LW") g.line = Math.abs(Number(v));
            else if (k === "LC") g.cap = Number(v);
            else if (k === "LJ") g.join = Number(v);
            else if (k === "ML") g.limit = Number(v);
            else if (k === "D") g.broken = dashed((v as unknown[] | null)?.[0]);
            else if (k === "SMask") g.masked = !!v;
            else if (k === "BM") g.laid = v === "source-over" ? "over" : v === "multiply" || v === "darken" ? v : "other";
            else if (k === "Font" && Array.isArray(v)) { g.font = fontOf(v[0]); g.size = Math.abs(Number(v[1])); g.turned = Number(v[1]) < 0; }
          }
        } else if (fn === OPS.clip) waiting = "clip";
        else if (fn === OPS.eoClip) waiting = "eoClip";
        else if (fn === OPS.constructPath) {
          const how = a[0] as number, data = (a[1] as ArrayLike<number>[] | null)?.[0], b = a[2] as ArrayLike<number> | null;
          const boxed = b && b.length === 4 && [0, 1, 2, 3].every((k) => Number.isFinite(b[k]!)) ? rect(g.ctm, b[0]!, b[1]!, b[2]!, b[3]!) : null;
          const path = traced(g.ctm, data);
          if (FILLS.has(how) && g.fill !== "none") {
            const s = outline(g.ctm, path, ODD.has(how));
            if (s ?? boxed) paint((s ?? boxed)!, g.fill, g.alpha, i, { sure: !!s });
          }
          // A line of any shape, as wide as it is drawn. A broken one, or one this walk cannot follow, may hide what it runs over.
          if (STROKES.has(how) && g.stroke !== "none") {
            const h = halfLine(), wide = Math.max(g.line / 2, 0.25 / Math.max(scale(g.ctm), 1e-9)), thin = h <= 0.5;
            const s = path ? stroked(g.ctm, path, { half: wide, cap: g.cap, join: g.join, limit: g.limit }) : boxed && { ...boxed, poly: null, box: [boxed.box[0] - h * g.limit, boxed.box[1] - h * g.limit, boxed.box[2] + h * g.limit, boxed.box[3] + h * g.limit] as Box };
            if (s) paint(s, g.stroke, g.strokeAlpha, i, { thin: thin && !!s.line, sure: !!s.line && !g.broken });
          }
          if (waiting) {
            // No path at all lets nothing through; one this walk cannot follow leaves its box.
            const s = outline(g.ctm, path, waiting === "eoClip");
            if (s) clip(s); else { if (boxed) clip(boxed); g.clipSure = false; }
            waiting = null;
          }
        } else if (fn === OPS.shadingFill) {
          // Everywhere the clip lets it.
          paint(g.clips ? g.clips.shape : { box: [-Infinity, -Infinity, Infinity, Infinity], poly: null, odd: false }, gradient(a[0], g.ctm), g.alpha, i);
        } else if (fn === OPS.paintSolidColorImageMask) paint(rect(g.ctm, 0, 0, 1, 1), g.fill === "none" ? null : g.fill, g.alpha, i);
        // A stencil lets its colour through at some of its dots only.
        else if (fn === OPS.paintImageMaskXObject) paint(rect(g.ctm, 0, 0, 1, 1), g.fill === "none" ? null : g.fill, g.alpha, i, { picture: true, gaps: true });
        else if (IMAGES.has(fn!)) paint(rect(g.ctm, 0, 0, 1, 1), null, g.alpha, i, { picture: true, dots: dotsOf(a[0]) });
        else if (fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat) {
          const mask = fn === OPS.paintImageMaskXObjectRepeat, [sx, kx, ky, sy] = (mask ? a.slice(1, 5) : [a[1], 0, 0, a[2]]) as number[], places = (mask ? a[5] : a[3]) as ArrayLike<number>;
          for (let k = 0; k + 1 < places.length; k += 2) paint(rect(mul([sx!, kx!, ky!, sy!, places[k]!, places[k + 1]!], g.ctm), 0, 0, 1, 1), null, g.alpha, i, { picture: true });
        } else if (fn === OPS.paintImageMaskXObjectGroup || fn === OPS.paintInlineImageXObjectGroup) {
          for (const im of ((fn === OPS.paintImageMaskXObjectGroup ? a[0] : a[1]) as { transform?: number[] }[] | undefined) ?? []) if (im.transform?.length === 6) paint(rect(mul(im.transform as unknown as M, g.ctm), 0, 0, 1, 1), null, g.alpha, i, { picture: true });
        } else if (fn === OPS.beginText) { tm = [1, 0, 0, 1, 0, 0]; along = 0; letters = false; }
        // Text in a mode that clips leaves its own letters as the clip for what follows.
        else if (fn === OPS.endText) { if (letters) g.clipSure = false; letters = false; }
        else if (fn === OPS.setTextMatrix) { const m = (Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as ArrayLike<number>; tm = [m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!]; along = 0; }
        else if (fn === OPS.moveText) move(a[0] as number, a[1] as number);
        else if (fn === OPS.setLeadingMoveText) { g.leading = -(a[1] as number); move(a[0] as number, a[1] as number); }
        else if (fn === OPS.setLeading) g.leading = a[0] as number;
        else if (fn === OPS.nextLine) move(0, -g.leading);
        else if (fn === OPS.setFont) { g.font = fontOf(a[0]); g.size = Math.abs(a[1] as number); g.turned = (a[1] as number) < 0; }
        else if (fn === OPS.setTextRenderingMode) g.mode = a[0] as number;
        else if (fn === OPS.setHScale) g.across = (a[0] as number) / 100;
        else if (fn === OPS.setTextRise) g.rise = a[0] as number;
        else if (fn === OPS.setCharSpacing) g.letter = a[0] as number;
        else if (fn === OPS.setWordSpacing) g.word = a[0] as number;
        else if (fn === OPS.showText) {
          const size = g.size ?? 0, unit = g.font.unit;
          let text = "", x = along, own = 0;
          const plainly: number[] = [];
          let blank = 0, noDigit = false, unsure = false, some = 0, tags = "", unnamed = "";
          const at0: number[] = [], half0: number[] = [], at1: number[] = [], own0: string[] = [], own1: number[] = [];
          for (const c of (a[0] as unknown[]) ?? []) {
            // A wide step between two letters is a space to a person, also where the file writes none.
            if (typeof c === "number") { x -= (c / 1000) * size * g.across; if (c < -180) { own0.push(" "); at1.push(x); } continue; }
            if (!c || typeof c !== "object") continue;
            const { unicode, width, isSpace } = c as { unicode?: unknown; width?: unknown; isSpace?: unknown };
            const w = ((typeof width === "number" ? width : 0) * unit * size + g.letter + (isSpace ? g.word : 0)) * g.across;
            const u = typeof unicode === "string" ? unicode : "";
            const half = ((typeof width === "number" ? width : 0) * unit * size * g.across) / 2;
            if (squeeze(u)) { at0.push(x + half); half0.push(half); plainly.push(own + half); }
            own0.push(u); at1.push(x + half);
            if (u) { const n = u.charCodeAt(0); signs++; if (n < 9 || (n > 13 && n < 32) || (n > 126 && n < 160) || n === 0xfffd) noLetters++; }
            if (/^[\ue000-\uf8ff]$/.test(u) && !noBars.has(u)) { if (isBar(g.font, c as { fontChar?: unknown; operatorListId?: unknown })) bars.add(u); else { bars.delete(u); noBars.add(u); } }
            // Signs that no reader draws and that each stand for a letter: read by a computer only. A flag is made of them too.
            const tag = u.codePointAt(0) ?? 0;
            if (tag > 0xe0020 && tag < 0xe007f) { if (!text.includes("\u{1f3f4}")) tags += String.fromCharCode(tag - 0xe0000); } else if (tag === 0xe0020) tags += " ";
            const ink = glyphOf(g.font, c as { unicode?: unknown; fontChar?: unknown; operatorListId?: unknown; isInFont?: unknown });
            if (/[\p{L}\p{N}]/u.test(u)) some++;
            if (ink === "blank") { blank++; if (/\p{N}/u.test(u)) noDigit = true; } else if (ink === "other") liars.add(g.font.name!); else if (ink === "letter") misnamed.add(g.font.name!); else if (ink === "unsure") { if (squeeze(u)) unsure = true; else sure = false; } else if (/^[\ue000-\uf8ff]$/.test(u) && ink !== "yes") own1.push(own0.length - 1); else if (ink !== "yes") { liars.add(g.font.name!); if (!/[0-9]/.test(u)) unnamed += ink; }
            text += u; own += 2 * half;
            if (!g.font.down) x += w;
          }
          // Letters with an outline far broader than themselves paint over what stands around them, in a shape not followed here.
          const broad = halfLine();
          if ((g.mode & 3) % 3 && g.stroke !== "none" && broad > 0.5 && broad * 2 > 0.1 * size * g.font.em * scale(mul(tm, g.ctm))) {
            const em = size * g.font.em, m = mul(tm, g.ctm), { box } = rect(m, Math.min(along, x), g.rise - 0.3 * em, Math.max(along, x), g.rise + em), far = broad * g.limit;
            paint({ box: [box[0] - far, box[1] - far, box[2] + far, box[3] + far], poly: null, odd: false }, g.stroke, g.strokeAlpha, i, { sure: false });
          }
          along = x;
          if (tags.trim().length > 2 && !notes && spelled.length < MAX_RUNS) spelled.push(tags);
          // A digit the file has a sign of the font's own for, as a browser may write one: another number only where it belongs to a number.
          if (own1.some((k) => /[\d.,]/.test(`${own0[k - 1] ?? ""}${own0[k + 1] ?? ""}`))) unsure = true;
          const em0 = size * g.font.em, m0 = mul(tm, g.ctm), from = Math.min(at0[0] ?? x, x), upTo = Math.max(at1.at(-1) ?? x, x);
          if (unnamed && !notes && figures.length < MAX_RUNS) figures.push({ text: unnamed, box: rect(m0, from, g.rise, upTo, g.rise + 0.7 * em0).box });
          if (((notes && /[0-9]/.test(text)) || (own1.length > 0 && at0.length === own1.length)) && noted.length < MAX_RUNS) noted.push(rect(m0, at0[0]! - half0[0]!, g.rise, at0.at(-1)! + half0.at(-1)!, g.rise + 0.7 * em0).box);
          if (squeeze(text) && !notes) {
            const m = mul(g.turned ? mul([-1, 0, 0, -1, 0, 0], tm) : tm, g.ctm), em = size * g.font.em;
            // The em on the page along the line, and across it: a line pressed flat is as unreadable as a small one.
            const wide = em * Math.abs(g.across) * Math.hypot(m[0], m[1]), across = Math.hypot(m[0], m[1]);
            const high = across > 0 ? (em * Math.abs(m[0] * m[3] - m[1] * m[2])) / across : 0;
            // How far the letters reach, against how far their own widths would take them: pushed together, they lie on one heap.
            const n = at0.length, reach = n > 3 ? Math.abs(plainly[n - 1]! - plainly[0]!) : 0;
            const heap = !g.font.down && reach > 0 && Math.max(...[0, 1, 2, 3, 4].map((k) => Math.abs(at0[Math.floor(((n - 1) * k) / 4)]! - at0[0]!))) < 0.2 * reach;
            const every = Math.max(1, at0.length / MAX_POINTS), points: [number, number][] = [];
            for (let k = 0; k < at0.length; k += every) for (const up of [0.08, 0.4]) points.push(at(m, at0[Math.floor(k)]!, g.rise + up * em));
            const beside = shows && at1.length > 0 && [at1[0]!, at1[at1.length - 1]!].some((q) => [0.08, 0.4].some((up) => !inside(sheet.box, ...at(m, q, g.rise + up * em))));
            const clips: Clips | null = beside ? { shape: sheet, up: g.clips, n: (g.clips?.n ?? 0) + 1 } : g.clips;
            // Turned upside down or mirrored as the page is shown, a digit is read as another one.
            const down = (page.rotate ?? 0) % 360 === 180 ? -m[3] : (page.rotate ?? 0) % 180 === 0 ? m[3] : (page.rotate ?? 0) % 360 === 90 ? -m[2] : m[2], flat = Math.abs((page.rotate ?? 0) % 180 === 0 ? m[2] : m[3]);
            if (/[0-9]/.test(text) && (m[0] * m[3] - m[1] * m[2] < 0 || (down < 0 && -down > flat))) unsure = true;
            // Digits that go back as they are read, or stand a line or more above or below the words they are written with: the page says another number.
            let astray = Math.abs(g.rise) > em && /\p{Nd}/u.test(text), prior = -1;
            for (let k = 0; k < own0.length && !g.font.down; k++) if (/^\p{Nd}/u.test(own0[k]!)) { if (prior === k - 1 && k && at1[k]! - at1[prior]! < -0.1 * em) astray = true; prior = k; } else if (/^[.,]$/.test(own0[k]!) && prior === k - 1) prior = k;
            if (g.across < 0 && /[0-9]/.test(text)) unsure = true;
            // The same in pieces: each figure set against the left of the one before it.
            if (/^[\d.,]+$/.test(text.trim()) && at0.length) {
              const first = at(m, at0[0]! - half0[0]!, 0), last = at(m, at0.at(-1)! + half0.at(-1)!, 0);
              if (before) { const dx = before[0] - last[0], dy = before[1] - last[1], a = Math.hypot(m[0], m[1]) || 1; if (Math.abs((dx * m[0] + dy * m[1]) / a) < 0.2 * high && Math.abs((dy * m[0] - dx * m[1]) / a) < 0.2 * high) unsure = true; }
              before = first;
            } else before = null;
            const letters0 = clips ? own0.map((s, k): Letter => { const [x, y] = at(m, at1[k]!, g.rise + 0.08 * em), [x2, y2] = at(m, at1[k]!, g.rise + 0.4 * em); return { s, x, y, x2, y2 }; }) : null;
            const kind = g.mode & 3, paints: Run["paints"] = [];
            if (kind === 0 || kind === 2) paints.push({ color: rgb(g.fill), alpha: g.fill === "none" ? 0 : g.alpha * g.group, least: high < SMALL ? SMALL_LEAST : high >= LARGE ? LARGE_LEAST : CONTRAST });
            if (kind === 1 || kind === 2) {
              const ink = rgb(g.stroke), w = Math.hypot(g.ctm[0], g.ctm[1]), thin = Math.abs(g.line) * Math.min(w, w > 0 ? Math.abs(g.ctm[0] * g.ctm[3] - g.ctm[1] * g.ctm[2]) / w : 0) < HAIR;
              // An outline drawn over the letters' own fill, wide enough to fill them: only the outline is seen.
              const over = kind === 2 && g.line * scale(g.ctm) > 0.1 * high && g.strokeAlpha >= OPAQUE && g.stroke !== "none" && paints[0]!.alpha >= CLEAR;
              if (over) paints.length = 0;
              // A broken line, one as thin as a hair or one whose colour is not known may show nothing: nobody is said to read it.
              if (over || (ink && !g.broken && !thin)) paints.push({ color: ink, alpha: g.stroke === "none" ? 0 : g.strokeAlpha * g.group, least: OUTLINE });
            }
            runs.push({ astray, font: g.font.name ?? "", ink: noDigit || (blank > 0 && blank * 2 >= some) ? "blank" : unsure ? "unsure" : "yes", text, y: at(m, 0, g.rise)[1], size: size * scale(m), high, wide, points, letters: letters0, grid: { m, em, rise: g.rise, mid: at0, half: half0 }, paints: paints.filter((q) => q.alpha >= CLEAR), laid: laying(), group: g.one, none: kind === 3, heap, off: shown.includes(false), sized: g.size !== null, sure: laying() !== "other" && g.clipSure && !g.masked && !g.font.down, clips, at: i });
            if (g.mode >= 4) letters = true;
          }
        }
      }
      const judge = painted.length * runs.length <= MAX_COMPARE;
      const pictures = painted.filter((b) => b.picture);
      /** Pictures over most of the page together are a scan of it; else each is laid on it. */
      const scan = shows && pictures.reduce((n, { shape: { box: b } }) => n + Math.max(0, Math.min(b[2], sheet.box[2]) - Math.max(b[0], sheet.box[0])) * Math.max(0, Math.min(b[3], sheet.box[3]) - Math.max(b[1], sheet.box[1])), 0) >= MOST_OF_IT * (sheet.box[2] - sheet.box[0]) * (sheet.box[3] - sheet.box[1]);
      if (signs > 20 && noLetters * 10 > signs) sure = false; // a font that does not say which letters it shows
      let late = false;
      // The dots of the pictures that text a person may see is drawn on: they come after the operations, from their own decoder.
      const last = runs.reduce((n, r) => (r.paints.length ? Math.max(n, scan ? r.at : Infinity) : n), -1), dots = new Map<unknown, Dots["px"]>();
      for (const { dots: d, at: k } of pictures) if (d && k < last && judge) {
        if (!dots.has(d.id)) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const o = typeof d.id !== "string" ? d.id : late ? null : await Promise.race([new Promise<unknown>((then) => { try { const from = kept(d.id); if (from) from.get(d.id, then); else then(null); } catch { then(null); } }), new Promise<null>((then) => { timer = setTimeout(() => { late = true; then(null); }, 5_000); })]);
          clearTimeout(timer);
          const q = o as Dots["px"] | undefined, row = q && (q.kind === 1 ? Math.ceil(q.width / 8) : q.width * (q.kind + 1));
          dots.set(d.id, q?.data && row && [1, 2, 3].includes(q.kind) && q.data.length >= row * q.height ? q : null);
        }
        d.px = dots.get(d.id)!;
      }
      /** A picture's dots at a point and close around it (`far`): each colour, and how much of it there is; null: not known. */
      const dotsAt = (of: Dots, x: number, y: number, far: number): { c: RGB; alpha: number }[] | null => {
        const { inv, px, last } = of;
        if (!px) return null;
        if (last && last.x === x && last.y === y && last.far === far) return last.dots;
        const out: { c: RGB; alpha: number }[] = [], found = new Set<number>(), { width, height, kind, data } = px;
        steps += 25 * DOT;
        /** Each colour once. */
        const add = (r: number, g: number, b: number, a: number): void => { const n = ((r * 256 + g) * 256 + b) * 256 + a; if (!found.has(n)) { found.add(n); out.push({ c: [r / 255, g / 255, b / 255], alpha: a / 255 }); } };
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
          // Its first row lies along the top of its square.
          const [u, v] = at(inv, x + (i * far) / 2, y + (j * far) / 2);
          let cx = Math.floor(u * width), cy = Math.floor((1 - v) * height);
          if (!i && !j) { cx = Math.min(width - 1, Math.max(0, cx)); cy = Math.min(height - 1, Math.max(0, cy)); }
          if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
          if (kind === 1) { const on = (data[cy * Math.ceil(width / 8) + (cx >> 3)]! >> (7 - (cx & 7))) & 1; add(on * 255, on * 255, on * 255, 255); }
          else { const k = (cy * width + cx) * (kind + 1); add(data[k]!, data[k + 1]!, data[k + 2]!, kind === 3 ? data[k + 3]! : 255); }
        }
        of.last = { x, y, far, dots: out };
        return out;
      };
      /** What a person sees at one point of a run's letters, by all that is painted there (`near`, in the order it is drawn). */
      const seen = (r: Run, near: Painted[], x: number, y: number): "yes" | "no_contrast" | "covered" | "picture" | "unknown" => {
        let left = 1, over = false;
        // Both from the top down.
        const above: Painted[] = [], below: Painted[] = [], inks = new Map<Painted, ReturnType<typeof dotsAt>>(), groups = new Set<number>(r.group ? [r.group] : []);
        let twice = false;
        for (let k = near.length - 1; k >= 0; k--) {
          if (steps > MAX_STEPS) return "unknown"; // the run is then said not to be checked
          const b = near[k]!;
          if (b.at === r.at) continue; // the letters' own outline
          if (!holds(b.shape, x, y) || clipped(b.clips, x, y)) continue;
          // Two things in one group that is laid as one: how they lie on each other is not followed.
          if (b.group) { if (groups.has(b.group)) twice = true; groups.add(b.group); }
          // Nothing under a shape shows through one that is there, opaque and of a known colour; through any other it may.
          if (b.at < r.at) {
            below.push(b);
            const ink = b.dots ? dotsAt(b.dots, x, y, 0.12 * r.high) : null;
            if (ink) { inks.set(b, ink); steps += ink.length * DOT; }
            // Nor under a picture whose dots here are all opaque.
            if (b.sure && !b.gaps && b.laid === "over" && b.alpha > 0.999 && ink?.length && ink.every((q) => q.alpha === 1)) break;
            if (b.sure && !b.gaps && b.color && b.laid === "over" && b.alpha > 0.999) break;
            continue;
          }
          if (!b.sure || b.laid === "other") return "unknown";
          if (b.laid === "over") {
            if (b.picture) { if (!scan && b.dots && b.alpha > 0.999) { const ink = dotsAt(b.dots, x, y, 0.12 * r.high); if (ink?.length && ink.every((q) => q.alpha === 1)) return "covered"; } over = true; }
            else left *= 1 - (b.alpha >= OPAQUE ? 1 : b.alpha);
            if (left <= CLEAR) return "covered";
          }
          above.push(b);
        }
        if (over) return "picture";
        if (twice) return "unknown";
        // What is behind the letters: one colour, or anything between two (`dark`, `light`) where part of it is not known, is a
        // gradient or a picture, or may not be there.
        let dark = WHITE, light = WHITE;
        // Darken over what was itself mixed: programs that draw a PDF leave less contrast there than lay() works out (measured
        // on PDFium and Poppler, 24 Dec 2026), so what would count as seen is not known.
        let mixed = false, tangled = false;
        const mixing = (b: Painted): void => { if (b.laid === "darken" && mixed) tangled = true; if (b.laid !== "over" || b.alpha <= 0.999) mixed = true; };
        steps += 4 * (below.length + above.length);
        for (let k = below.length - 1; k >= 0; k--) {
          const b = below[k]!;
          mixing(b);
          if (b.laid === "other") { dark = BLACK; light = WHITE; continue; }
          const ink = inks.get(b);
          let d: RGB, l: RGB;
          if (ink) {
            d = WHITE; l = BLACK;
            for (const q of ink) { d = darkest(d, lay(dark, q.c, q.alpha * b.alpha, b.laid)); l = lightest(l, lay(light, q.c, q.alpha * b.alpha, b.laid)); }
          } else { d = lay(dark, b.color?.[0] ?? BLACK, b.alpha, b.laid); l = lay(light, b.color?.[1] ?? WHITE, b.alpha, b.laid); }
          if (b.sure && !b.gaps) { dark = d; light = l; } else { dark = darkest(dark, d); light = lightest(light, l); }
        }
        const one = same(dark, light), blind = above.some((b) => !b.color || !same(b.color[0], b.color[1]));
        for (let k = above.length - 1; k >= 0; k--) mixing(above[k]!);
        const got = new Set<string>();
        for (const q of r.paints) {
          /** The contrast before and after what is drawn over it, for each end of what is not known. */
          const before: number[] = [], after: number[] = [], darker = new Set<boolean>();
          for (const back of one ? [light] : [dark, light]) for (const c of q.color ? [q.color] : [BLACK, WHITE]) for (const end of blind ? [0, 1] as const : [0] as const) {
            let k = back, t = lay(back, c, q.alpha, r.laid);
            before.push(contrast(t, k));
            steps += above.length;
            for (let i = above.length - 1; i >= 0; i--) { const b = above[i]!, c = b.color?.[end] ?? (end ? WHITE : BLACK); t = lay(t, c, b.alpha, b.laid); k = lay(k, c, b.alpha, b.laid); }
            after.push(contrast(t, k)); darker.add(lum(t) < lum(k));
          }
          if (after.every((v) => v < q.least)) {
            // Very faint letters in a colour that would be seen: left to a person. A faint outline is not read.
            got.add(above.length && before.some((v) => v >= q.least) ? "covered" : q.least !== OUTLINE && one && q.color && contrast(lay(light, q.color, 1, r.laid), light) >= q.least ? "unknown" : "no_contrast");
          } else if (q.color && after.every((v) => v >= q.least) && darker.size === 1) return tangled ? "unknown" : "yes";
          else got.add("unknown");
        }
        return got.has("unknown") ? "unknown" : got.has("covered") ? "covered" : "no_contrast";
      };
      /**
       * Whether thin lines, side by side, take the run away: over the feet of its letters and over their middle. One line
       * through a word, or under it, touches only one of the two.
       */
      const hatched = (r: Run, around: Box, solid: Painted[]): boolean => {
        const near = lines.filter((b) => b.at !== r.at && b.shape.box[0] <= around[2] && b.shape.box[2] >= around[0] && b.shape.box[1] <= around[3] && b.shape.box[3] >= around[1]
          && (b.at > r.at || b.laid !== "over" || !b.color || b.alpha < OPAQUE || !same(b.color[0], b.color[1]) || r.paints.some((q) => !q.color || contrast(q.color, b.color![0]) < CONTRAST))).flatMap((b) => { const shape = nearby(b.shape, around); return shape ? [{ ...b, shape }] : []; });
        if (!near.length) return false;
        const hit = [0, 0], all = [...solid, ...near].sort((a, b) => a.at - b.at);
        r.points.forEach(([x, y], k) => { if (steps <= MAX_STEPS && near.some((b) => holds(b.shape, x, y) && !clipped(b.clips, x, y)) && seen(r, all, x, y) !== "yes") hit[k % 2]!++; });
        return Math.min(hit[0]!, hit[1]!) * 4 >= r.points.length && hit[0]! > 0;
      };
      /**
       * Whether one letter of the run is hidden, where its shapes do not lie alike under and over all of it: covered on both
       * its sides at most of its heights (a line through it or down it is not enough), or lost at two of them (a thin line
       * behind it does not make it readable).
       */
      const oneLetter = (r: Run, near: Painted[]): "covered" | "no_contrast" | null => {
        const { m, em, rise, mid, half } = r.grid;
        for (let k = 0; k < mid.length && near.length; k++) {
          const x = mid[k]!, side = half[k]! / 2, rows = HEIGHTS.map((up) => [at(m, x - side, rise + up * em), at(m, x + side, rise + up * em)]);
          const b = shapeOf(rows.flat(), null, false).box, foot = at(m, x, rise + 0.08 * em), middle = at(m, x, rise + 0.4 * em);
          // Cut off by a clip path: its word is hidden already.
          if (clipped(r.clips, ...foot) || clipped(r.clips, ...middle)) continue;
          steps += 10 + near.length / 4;
          const here = near.filter((q) => q.shape.box[0] <= b[2] && q.shape.box[2] >= b[0] && q.shape.box[1] <= b[3] && q.shape.box[3] >= b[1]);
          // Every shape lies under or over the whole letter: one look says it all.
          const alike = here.every((q) => !q.shape.poly && !q.shape.line && !q.clips && !q.dots && inside(q.shape.box, b[0], b[1]) && inside(q.shape.box, b[2], b[3]));
          const got = (alike ? [[rows[0]![0]!]] : rows).map((row) => row.map(([px, py]) => seen(r, here, px, py)));
          if (steps > MAX_STEPS) return null;
          const all = alike ? HEIGHTS.map(() => got[0]!) : got;
          if (all.filter((row) => row.every((g) => g === "covered")).length > HEIGHTS.length / 2) return "covered";
          if (all.filter((row) => row.every((g) => g === "covered" || g === "no_contrast")).length >= 2 && all.some((row) => row.includes("no_contrast"))) return "no_contrast";
        }
        return null;
      };
      /**
       * Whether something that is no text of the page makes another number of this one: a shape, or a figure that is not in the text, as tall as a
       * digit, standing on the same line right against its first or last digit, or a patch of a digit's size over one of them. A line through a number is seen by a person, and is left to one.
       */
      const altered = (r: Run): boolean => {
        const { m, em, rise, mid, half } = r.grid, t = r.text.trim(), det = m[0] * m[3] - m[1] * m[2];
        if (!/[0-9]/.test(t) || !mid.length || !(em > 0) || !(Math.abs(det) > 1e-12)) return false;
        const inv: M = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
        const left = mid[0]! - half[0]!, right = mid[mid.length - 1]! + half[half.length - 1]!, opens = /^[0-9]/.test(t), ends = /[0-9]$/.test(t), near = (gap: number): boolean => gap > -0.1 * em && gap < 0.25 * em, digits = [...r.text].flatMap((c) => (squeeze(c) ? [c] : []));
        const around = shapeOf([at(m, left - em, rise), at(m, right + em, rise + em)], null, false).box;
        steps += (painted.length + lines.length + noted.length) / 4;
        for (const b of [...painted, ...lines, ...noted]) {
          const box = Array.isArray(b) ? b : b.shape.box;
          if (box[0] > around[2] || box[2] < around[0] || box[1] > around[3] || box[3] < around[1] || (!Array.isArray(b) && b.at === r.at)) continue;
          const [x0, y0, x1, y1] = shapeOf([at(inv, box[0], box[1]), at(inv, box[2], box[1]), at(inv, box[2], box[3]), at(inv, box[0], box[3])], null, false).box, foot = (y0 - rise) / em, top = (y1 - rise) / em;
          // A patch or a stroke no larger than a digit, drawn over one: a line through the whole number, or a table's line down through it, is longer.
          if (!Array.isArray(b) && b.at > r.at && b.laid === "over" && x1 - x0 < 1.5 * em && foot > -0.3 && top < 1.1 && digits.length === mid.length && mid.some((c, k) => /[0-9]/.test(digits[k]!) && Math.min(x1, c + half[k]!) - Math.max(x0, c - half[k]!) > 0.05 * em && Math.min(top, 0.7) - Math.max(foot, 0) > 0.05)) return true;
          if ((Math.abs(foot) < 0.08 || (!Array.isArray(b) && b.picture && foot > -0.3 && foot < 0.08)) && top > 0.55 && top < (!Array.isArray(b) && b.picture ? 1.1 : 0.9) && x1 - x0 < 1.5 * em && ((opens && near(left - x1)) || (ends && near(x0 - right)))) return true;
        }
        return false;
      };
      const cuts = new Map<Run, Cut>();
      /** What the clip paths leave of a run, whole words at a time: half a word, and above all half a number, is not read. */
      const cutOf = (r: Run): Cut | null => {
        const all = r.letters;
        if (!all?.length) return null;
        const first = all[0]!, last = all[all.length - 1]!, on: Clips[] = [];
        // A box that holds both ends of the line holds all of it.
        for (let k = r.clips; k; k = k.up) if (k.shape.poly || ![[first.x, first.y], [first.x2, first.y2], [last.x, last.y], [last.x2, last.y2]].every(([x, y]) => inside(k!.shape.box, x!, y!))) on.push(k);
        if (!on.length) return null;
        const words: { s: string; cut: boolean; letters: Letter[] }[] = [];
        let word: (typeof words)[number] | null = null, gone = 0, some = 0;
        for (const l of all) {
          if (!squeeze(l.s)) { word = null; continue; }
          if (steps > MAX_STEPS) return null;
          some++;
          const out = on.some((k) => !holds(k.shape, l.x, l.y) || !holds(k.shape, l.x2, l.y2));
          if (out) gone++;
          if (!word) words.push((word = { s: "", cut: false, letters: [] }));
          word.s += l.s; word.letters.push(l); word.cut ||= out;
        }
        if (!gone) return null;
        const left = words.filter((w) => !w.cut).flatMap((w) => w.letters), every = Math.max(1, left.length / MAX_POINTS), points: [number, number][] = [];
        for (let k = 0; k < left.length; k += every) { const l = left[Math.floor(k)]!; points.push([l.x, l.y], [l.x2, l.y2]); }
        const join = (cut: boolean): string => words.filter((w) => w.cut === cut).map((w) => w.s).join(" ");
        return { cut: join(true), rest: join(false), most: gone * 2 >= some, points };
      };
      const why = (r: Run): HiddenWhy | null => {
        if (r.high < tiny || r.wide < tiny) { if (r.sized) return "tiny"; sure = false; return null; }
        if (r.off) return "switched_off";
        if (r.heap) return "piled";
        if (r.ink === "blank") return "invisible";
        if ((liars.has(r.font) && /[0-9]/.test(r.text)) || (misnamed.has(r.font) && /[A-Za-z]/.test(r.text))) return "drawn";
        if (r.ink === "unsure") sure = false;
        // A drawing made to stall the walk: nothing more is asked of it.
        const stop = steps > MAX_STEPS;
        if (stop || !judge) { sure = false; if (r.none && !pictures.length) return "invisible"; if (r.none) layered = true; else if (!r.paints.length) return "transparent"; }
        if (stop || (r.none && !judge)) return null;
        // The part a clip path leaves: what is cut off is hidden text, and what a person sees of the line is asked about below.
        const c = cutOf(r);
        if (steps > MAX_STEPS) { sure = false; return null; }
        if (c && !c.rest) return "clipped";
        if (c) { cuts.set(r, c); r = { ...r, points: c.points }; }
        const some = r.points.length;
        if (r.none) {
          // The invisible mode over a picture is a scan's OCR layer: the picture is what a person sees (see the file's head).
          let on = 0;
          for (const [x, y] of r.points) if (steps <= MAX_STEPS && pictures.some((b) => holds(b.shape, x, y) && !clipped(b.clips, x, y))) on++;
          if (steps > MAX_STEPS) sure = false;
          else if (!some || on * 2 < some) return "invisible";
          layered = true;
          return null;
        }
        if (!r.paints.length) return "transparent";
        if (!r.sure) sure = false;
        if (!judge) return null;
        const around = shapeOf(r.points, null, false).box;
        const near = painted.filter((b) => b.shape.box[0] <= around[2] && b.shape.box[2] >= around[0] && b.shape.box[1] <= around[3] && b.shape.box[3] >= around[1]);
        const got = { yes: 0, no_contrast: 0, covered: 0, picture: 0, unknown: 0 };
        for (const [x, y] of r.points) { got[seen(r, near, x, y)]++; if (steps > MAX_STEPS) break; }
        if (steps > MAX_STEPS) { sure = false; return null; }
        if (got.covered + got.no_contrast > 0) {
          if ((got.covered + got.no_contrast) * 2 >= some) return got.covered >= got.no_contrast ? "covered" : "no_contrast";
        }
        // Then every letter: "91000.00" with its first digit covered reads as another amount.
        const letter = oneLetter(r, near);
        if (steps > MAX_STEPS) { sure = false; return null; }
        if (letter) return letter;
        if (got.covered + got.no_contrast > 0) sure = false;
        if (lines.length * runs.length > MAX_COMPARE * 5 || (lines.length && hatched(r, around, near)) || steps > MAX_STEPS) sure = false;
        // Seen, but as another number than is read.
        if (r.astray) return "drawn";
        if (lines.length * runs.length <= MAX_COMPARE && altered(r)) sure = false;
        // A picture drawn over the text: what a person sees there is the picture.
        if (got.picture) layered = true;
        if (got.unknown) sure = false;
        return null;
      };
      /** What is hidden of each run, and what of it stays to be read (`keep`). */
      const found = runs.flatMap((r): { r: Run; why: HiddenWhy; text: string; keep: string; part: boolean }[] => {
        const w = why(r), c = cuts.get(r);
        return w ? [{ r, why: w, text: r.text, keep: "", part: false }] : c ? [{ r, why: "clipped", text: c.cut, keep: c.rest, part: !c.most }] : [];
      });
      // A note on the page without a drawing of its own (28 Dec 2026): a viewer draws one, over what stands there, and nothing
      // above says so. Only a link's thin border, and a note's window that is closed, are none.
      const laidOver = (await page.getAnnotations?.({ intent: "display" })) ?? [];
      // Each note is held against each line of words: a page with very many of both is not walked, and so not checked.
      if (laidOver.length * runs.length > 4_000_000) { sure = false; laidOver.length = 0; }
      const places = laidOver.length ? runs.map((r) => ({ b: shapeOf(r.points, null, false).box, size: r.size })) : [];
      for (const n of laidOver) {
        const q = n.rect as number[] | undefined, line = Number((n.borderStyle as { width?: unknown } | undefined)?.width ?? 0);
        if (n.hasAppearance || Number(n.annotationFlags ?? 0) & 2 || n.subtype === "Popup" || (n.subtype === "Link" && line <= 2)) continue;
        if (!q || q.length !== 4 || places.some(({ b, size }) => b[0] <= Math.max(q[0]!, q[2]!) + 2 && b[2] >= Math.min(q[0]!, q[2]!) - 2 && b[1] - size <= Math.max(q[1]!, q[3]!) && b[3] + size >= Math.min(q[1]!, q[3]!))) sure = false;
      }
      const read = (await page.getTextContent()).items.filter((it) => it.str != null).map((it) => ({ str: it.str, hasEOL: it.hasEOL, y: it.transform[5] ?? 0 }));
      /** The box of a run: its letters' own points, and a letter's height around them. */
      const stands = (r: Run): Box => { const b = shapeOf(r.points, null, false).box, d = r.high / 2; return [b[0] - d, b[1] - d, b[2] + d, b[3] + d]; };
      for (const { r, why: w, text, part: some } of found) if (hidden.length < MAX_RUNS) hidden.push({ page: p, why: w, text: text.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS), ...(some ? { part: true as const } : {}), ...(where && r.points.length ? { at: stands(r) } : {}) });
      for (const f of figures) if (hidden.length < MAX_RUNS) hidden.push({ page: p, why: "drawn", text: f.text.slice(0, MAX_CHARS), ...(where ? { at: f.box } : {}) });
      for (const t of spelled) if (hidden.length < MAX_RUNS) hidden.push({ page: p, why: "invisible", text: t.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS) });
      /** What is read of the page without these. */
      const without = (items: typeof read, list: typeof found): string => {
        for (const { r, why: w, keep } of list) {
          // Very many of them on a page of very many pieces: the rest stay in the text, and the invoice is held all the same.
          if ((steps += items.length) > MAX_STEPS) { sure = false; continue; }
          // Out of what is read: the item on the run's own line that is this run, or the run's words cut out of it.
          const want = squeeze(r.text);
          const line = items.filter((it) => Math.abs(it.y - r.y) <= Math.max(0.6, Math.max(r.size, r.high) * 0.25));
          const exact = line.find((it) => squeeze(it.str) === want);
          if (exact) { exact.str = keep; continue; }
          const part = line.find((it) => squeeze(it.str).includes(want));
          if (part) {
            // The run's characters, in order, with any white space between them: found by walking, never by a pattern
            // built from the document's own words.
            const src = part.str;
            for (let from = 0; from < src.length && steps <= MAX_STEPS; from++) {
              let i = from, k = 0;
              while (i < src.length && k < want.length) { steps++; if (/\s/.test(src[i]!)) { i++; continue; } if (src[i] !== want[k]) break; i++; k++; }
              if (k !== want.length) continue;
              // What is left of a number is another number: a digit hidden in it takes the rest of it along.
              let a = from, b = i;
              const figure = (c: string | undefined): boolean => c !== undefined && /[\p{N}.,'\u2019]/u.test(c);
              if (!keep && /\p{N}/u.test(want)) { if (figure(src[a])) while (figure(src[a - 1])) a--; if (figure(src[b - 1])) while (figure(src[b])) b++; }
              part.str = src.slice(0, a) + " " + (keep && `${keep} `) + src.slice(b); break;
            }
            continue;
          }
          // Or the pieces pdf.js cut the run into, one after the other.
          let out = false;
          for (let from = 0; from < line.length && !out && steps <= MAX_STEPS; from++) {
            let joined = "", to = from;
            while (to < line.length && joined.length < want.length && steps <= MAX_STEPS) { steps++; joined += squeeze(line[to++]!.str); }
            if (joined === want) { line.slice(from, to).forEach((it, k) => { it.str = k ? "" : keep; }); out = true; }
          }
          // Not found among what is read: it may be in it still.
          if (!out && w === "clipped") sure = false;
        }
        return items.map((it) => it.str + (it.hasEOL ? "\n" : "")).join("");
      };
      const cutHere = found.some((f) => f.why === "clipped");
      full.push(cutHere ? without(read.map((it) => ({ ...it })), found.filter((f) => f.why !== "clipped")) : null);
      cutAny ||= cutHere;
      pages.push(without(read, found));
      page.cleanup?.(); // its pictures, before the next page's
    }
    if (bars.size) { const plainly = (t: string): string => t.replace(/[\ue000-\uf8ff]/g, (c) => (bars.has(c) ? "-" : c)); plain.text = plainly(plain.text); pages.forEach((t, i) => { pages[i] = plainly(t); }); full.forEach((t, i) => { full[i] = t && plainly(t); }); }
    texts = pages;
    if (cutAny) whole = merged(full.map((t, i) => t ?? pages[i]!));
  } catch {
    return { text: plain.text, totalPages: plain.totalPages, hidden: [], scanned: false, layered: false };
  }
  return { text: hidden.length ? merged(texts) : plain.text, totalPages: plain.totalPages, hidden, scanned: sure, layered, ...(whole === undefined ? {} : { whole }) };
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

/** One named arrow function, only to read what the bundler calls its name helper here. */
const named = (): unknown => { const purserNamed = (): number => 0; return purserNamed; };
/**
 * The bundler's name helper as this very file calls it, given as a no-op: "__name" where nothing is minified, and any short name in
 * the deployed Worker (29 Dec 2026: there it was "i", the text below called it, and no PDF of a pilot's own was read on the live site
 * while every test passed). None in the text: none is needed. test/pdf-hidden-minified.test.ts runs the minified bundle.
 */
const nameHelper = (): string => { const h = /([A-Za-z_$][\w$]*)\(\s*(?:\(\)\s*=>|function)[^"']*["']purserNamed["']\s*\)/.exec(named.toString())?.[1]; return h ? `const ${h} = (f) => f; ` : ""; };
/** scanPdfText's and besidePdfText's own source, for the plain JavaScript of the worker thread, the reading process and a pilot's
 *  own device. Each in a block of its own, so no short name of the bundler meets one of the text around it. */
export const HIDDEN_SCAN_SOURCE = `const [scanPdfText, besidePdfText] = (() => { ${nameHelper()}return [${scanPdfText.toString()}, ${besidePdfText.toString()}]; })();`;
