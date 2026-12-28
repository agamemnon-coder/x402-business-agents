// The page the pilot's report and the accountant's page are set on (24 Dec 2026): white A4 in our own letters
// (./savingsPdf.ts Sheet), tagged, so that a screen reader reads it in order and knows a heading, a table and a picture
// from decoration. The drawings are lines, never pictures: a payment's reed, and the seal of a signed payment
// (src/ui/seal.ts, the same formula; test/keeps-report.test.ts holds the two to the same numbers).
import { INK, Sheet, two, widthOf, wrap, type Lang, type Type } from "./savingsPdf.js";

export const PAGE = { w: 595.28, h: 841.89, l: 54, r: 595.28 - 54, main: 168, foot: 841.89 - 40 } as const;
export const SOFT = "#4a5a66", LINE = "#aeb9be";
const TAU = Math.PI * 2;
type Node = PDFKit.PDFStructureElement;

/** Wrapped as a compositor would: no last line of a word or two, when setting the paragraph a little narrower gives it more. */
export function even(t: string, width: number, o: Type): string[] {
  const ls = wrap(t, width, o), last = (x: string[]) => widthOf(x[x.length - 1]!, o);
  if (ls.length < 2 || last(ls) >= width * .22) return ls;
  for (let w = width - 3; w > width * .82; w -= 3) { const x = wrap(t, w, o); if (x.length > ls.length) break; if (last(x) >= width * .22) return x; }
  return ls;
}
export class KeepSheet extends Sheet {
  private readonly root: Node;
  private open: Node;
  constructor(title: string, lang: Lang, at: Date) {
    super(title, lang, at, { tagged: true, pdfVersion: "1.7" });
    this.root = this.doc.struct("Document");
    this.doc.addStructure(this.root);
    this.open = this.root;
  }
  override page(): void { super.page(null); }
  /** What `draw` sets is one element of the text, in reading order. */
  say(type: string, draw: () => void, o: { alt?: string; actual?: string; scope?: string } = {}): void { this.open.add(this.doc.struct(type, o, draw)); }
  /** The elements `inside` adds belong together: a table, its rows. */
  within(type: string, inside: () => void): void {
    const outer = this.open, node = this.doc.struct(type);
    outer.add(node); this.open = node;
    inside();
    node.end(); this.open = outer;
  }
  /** Rules, the running foot, the mark: on the page, and not read aloud. */
  deco(draw: () => void): void { this.doc.markContent("Artifact", { type: "Layout" }); draw(); this.doc.endMarkedContent(); }
  /** Lines of text from a baseline on; answers the baseline of the last. Each line but the last ends in a space, so words copied out stay apart. */
  lines(ls: readonly string[], x: number, y: number, o: Type, lead: number): number {
    ls.forEach((l, i) => this.text(i < ls.length - 1 ? `${l} ` : l, x, y + i * lead, o));
    return y + (ls.length - 1) * lead;
  }
  /** A paragraph (or a heading) at a width; answers the baseline of its last line. */
  para(t: string, x: number, y: number, width: number, o: Type, lead: number, type = "P"): number {
    const ls = even(t, width, o);
    this.say(type, () => { this.lines(ls, x, y, o, lead); });
    return y + (ls.length - 1) * lead;
  }
  finish(): Promise<Buffer> { this.root.end(); this.doc.end(); return this.done; }

  // ---- The drawings ----

  private path(p: readonly [number, number, number, number][]): string {
    let out = `${two(p[0]![0])} ${two(p[0]![1])} m`;
    for (let i = 1; i < p.length; i++) { const [a, b, da, db] = p[i - 1]!, [c, d, dc, dd] = p[i]!; out += `\n${two(a + da / 3)} ${two(b + db / 3)} ${two(c - dc / 3)} ${two(d - dd / 3)} ${two(c)} ${two(d)} c`; }
    return out;
  }
  /**
   * One invoice as a reed on the line `y`: `height` up (below the line when negative), `half` wide at its widest.
   * "lines": a spindle of fine lines that turn round each other in the rhythm of `h`; "solid": filled; "empty": its
   * outline; "struck": its outline, struck through; "dashed": its outline, broken.
   */
  reed(x: number, y: number, half: number, height: number, how: "lines" | "solid" | "empty" | "struck" | "dashed", color: string, h: readonly number[]): void {
    const { doc } = this, STEPS = 14, dir = Math.sign(height) || 1, tall = Math.abs(height);
    // Widest at two fifths of its height; a round foot and a drawn-out tip.
    const env = (u: number) => (u <= 0 || u >= 1 ? 0 : (u ** .62 * (1 - u) ** .93) / .4865);
    // Stepped finer towards foot and tip, where the edge turns: there its slope in u has no end, and in v it has.
    const turn = (v: number) => Math.sin(v * Math.PI / 2) ** 2;
    const along = (at: (u: number) => number) => (Array.from({ length: STEPS + 1 }, (_, j) => {
      const v = j / STEPS, u = turn(v), a = Math.max(0, v - 1e-3), b = Math.min(1, v + 1e-3);
      return [x + at(u), y - dir * u * tall, (at(turn(b)) - at(turn(a))) / (b - a) / STEPS, -dir * tall * (turn(b) - turn(a)) / (b - a) / STEPS] as [number, number, number, number];
    }));
    const line = (at: (u: number) => number) => this.path(along(at));
    const outline = `${line((u) => half * env(u))}\n${line((u) => -half * env(u))}`;
    doc.save().lineJoin("round").lineCap("butt");
    if (how === "solid") {
      doc.fillColor(color);
      // One shape, up the one side and down the other: two halves would show their seam.
      const up = along((u) => half * env(u)), back = along((u) => -half * env(u)).reverse().map(([a, b, da, db]): [number, number, number, number] => [a, b, -da, -db]);
      doc.addContent(`${this.path(up)}\n${this.path(back).replace(/^.*\n/, "")}\nf`);
    } else {
      doc.strokeColor(color).lineWidth(how === "lines" ? .34 : .7);
      if (how === "dashed") doc.dash(1.6, { space: 1.6 });
      if (how === "lines") {
        const n = Math.max(3, Math.min(11, Math.round(half * 1.35), Math.round(tall / 3.4))), turns = 1 + (h[0] ?? 0) % 3, ph = (h[1] ?? 0) / 255 * TAU;
        doc.addContent(`${outline}\n${Array.from({ length: n }, (_, i) => line((u) => half * env(u) * Math.cos(ph + i / n * Math.PI + turns * Math.PI * u))).join("\n")}\nS`);
      } else doc.addContent(`${outline}${how === "struck" ? `\n${two(x - half * .6)} ${two(y - dir * (tall * .4 - half * .9))} m ${two(x + half * .6)} ${two(y - dir * (tall * .4 + half * .9))} l` : ""}\nS`);
    }
    doc.restore();
  }
  /** The seal of a signed payment: the passkey's rings, drawn from the SHA-256 of its exact terms. */
  seal(sha: string, cx: number, cy: number, r: number, color = INK): void {
    const { doc } = this, STEPS = 150;
    let out = "";
    for (const g of sealRings(sha)) for (let i = 0; i < g.lines; i++) out += `${this.path(Array.from({ length: STEPS + 1 }, (_, j) => {
      const t = j / STEPS * TAU, e = 1e-4, at = (s: number): [number, number] => { const q = r * sealRadius(g, i, s); return [cx + q * Math.cos(s), cy + q * Math.sin(s)]; }, a = at(t), b = at(t + e), c = at(t - e);
      return [a[0], a[1], (b[0] - c[0]) / (2 * e) * TAU / STEPS, (b[1] - c[1]) / (2 * e) * TAU / STEPS] as [number, number, number, number];
    }))}\nS\n`;
    doc.save().lineWidth(r < 70 ? .13 : .17).strokeColor(color).addContent(out);
    doc.restore();
  }
}

export interface Ring { r: number; amp: number; n: number; p: number; pa: number; lines: number; tw: number; ph: number }
/** src/ui/seal.ts SEAL_RINGS_JS rings, the passkey's family: a Worker may not run a script from a text, so it is written out here. */
export function sealRings(sha: string): Ring[] {
  if (!/^[0-9a-f]{64}$/.test(sha)) return [];
  const h = sha.match(/../g)!.map((x) => parseInt(x, 16)), at = (i: number) => h[i]!, q = (i: number) => at(i) / 255;
  return [
    { r: .80, amp: .125, n: 7 + at(0) % 6, p: 5 + at(1) % 4, pa: .05 + .04 * q(2), lines: 34, tw: 1 + at(3) % 2, ph: q(4) * TAU },
    { r: .55, amp: .07, n: 11 + at(5) % 7, p: 6 + at(6) % 5, pa: .03 + .03 * q(7), lines: 22, tw: 1, ph: q(8) * TAU },
  ];
}
/** src/ui/seal.ts SEAL_RINGS_JS radius: how far line i of a ring is from the middle at angle t. */
export function sealRadius(g: Ring, i: number, t: number): number {
  const f = i / g.lines * TAU;
  return g.r + g.amp * (1 + 2 * g.pa * Math.sin(g.p * t + g.ph)) * Math.sin(g.n * t + f) * Math.cos(g.tw * f / 2 + (g.p >> 1) * t + g.ph) + .018 * Math.sin(3 * g.n * t + f * 2);
}

