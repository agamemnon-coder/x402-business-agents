// A bill as a scanner or a phone makes it (1 January 2027): a picture of a page, with the faults such pictures have, as a
// one-page PDF by the product's own way for a photo (src/ap/scan.ts imageToPdf). The readers of Azure are measured on these
// (src/evals/scanSet.ts). Everything comes from the text, the look and a seed, so the same case is the same picture. The
// letters are the outlines of the repository's own font, filled here: no canvas, no program of another maker.
import PDFDocument from "pdfkit";
import { deflateSync } from "node:zlib";
import { imageToPdf } from "../ap/scan.js";
import { fontOf, wrap } from "./heldout/render.js";

/** clean: a good scan. skewed: it lay askew. grey: a copy of a copy. folded: a fold through it. phone: a photo, from the side and in bad light. */
export const LOOKS = ["clean", "skewed", "grey", "folded", "phone"] as const;
export type Look = (typeof LOOKS)[number];
/** A grey picture, one byte a dot: 0 is black. */
export interface Grey { width: number; height: number; data: Uint8Array }

/** Numbers from 0 to 1 that follow from a seed (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const DPI = 150, PER_PT = DPI / 72, WIDTH = Math.round(595.28 * PER_PT), HEIGHT = Math.round(841.89 * PER_PT), FINE = 4;
type Cmd = { command: string; args: number[] };

/** The page as a printer would put it down: black on white, smooth at the edges. */
export function printed(text: string): Grey {
  const doc = new PDFDocument({ size: "A4" }), font = fontOf(doc);
  doc.resume(); doc.end();
  const data = new Uint8Array(WIDTH * HEIGHT).fill(255);
  // Filled on four times as many dots across and four lines within each dot's height, which are then counted.
  const sum = new Uint16Array(WIDTH * HEIGHT);
  const fill = (edges: [number, number, number, number][]) => {
    let lo = Infinity, hi = -Infinity;
    for (const [, y0, , y1] of edges) { lo = Math.min(lo, y0, y1); hi = Math.max(hi, y0, y1); }
    for (let line = Math.max(0, Math.floor(lo * FINE)); line <= Math.min(HEIGHT * FINE - 1, Math.ceil(hi * FINE)); line++) {
      const y = (line + 0.5) / FINE, hits: [number, number][] = [];
      for (const [x0, y0, x1, y1] of edges) if (y0 <= y !== y1 <= y) hits.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
      hits.sort((p, q) => p[0] - q[0]);
      for (let i = 0, turns = 0; i + 1 < hits.length; i++) {
        turns += hits[i]![1];
        if (turns) for (let x = Math.max(0, Math.round(hits[i]![0] * FINE)); x < Math.min(WIDTH * FINE, Math.round(hits[i + 1]![0] * FINE)); x++) { const at = Math.floor(line / FINE) * WIDTH + Math.floor(x / FINE); sum[at] = Math.min(FINE * FINE, sum[at]! + 1); }
      }
    }
  };
  let y = 60;
  for (const [n, row] of text.split("\n").entries()) {
    const size = n === 0 ? 15 : 10;
    for (const part of row ? wrap(font, row, size) : [""]) {
      const laid = font.layout(part), s = (size / font.unitsPerEm) * PER_PT;
      let x = 50 * PER_PT;
      laid.glyphs.forEach((g, i) => {
        const p = laid.positions[i]!, ox = x + p.xOffset * s, oy = (y + size) * PER_PT - p.yOffset * s, edges: [number, number, number, number][] = [];
        let cx = 0, cy = 0, sx = 0, sy = 0;
        const to = (a: number, b: number) => { edges.push([ox + cx * s, oy - cy * s, ox + a * s, oy - b * s]); cx = a; cy = b; };
        for (const { command, args: a } of (g.path as unknown as { commands: Cmd[] }).commands) {
          if (command === "moveTo") { cx = sx = a[0]!; cy = sy = a[1]!; }
          else if (command === "lineTo") to(a[0]!, a[1]!);
          else if (command === "closePath") to(sx, sy);
          else {
            const [x0, y0] = [cx, cy], cubic = command === "bezierCurveTo", at = (t: number, k: 0 | 1) => { const q = k ? y0 : x0, u = 1 - t; return cubic ? u ** 3 * q + 3 * u * u * t * a[k]! + 3 * u * t * t * a[2 + k]! + t ** 3 * a[4 + k]! : u * u * q + 2 * u * t * a[k]! + t * t * a[2 + k]!; };
            for (let i = 1; i <= 8; i++) to(at(i / 8, 0), at(i / 8, 1));
          }
        }
        if (edges.length) fill(edges);
        x += p.xAdvance * s;
      });
      y += size * 1.6;
    }
  }
  for (let i = 0; i < data.length; i++) data[i] = 255 - Math.round((sum[i]! / (FINE * FINE)) * 235);
  return { width: WIDTH, height: HEIGHT, data };
}

/** The picture with each dot taken from where `from` says; outside it `outside`. */
function moved(g: Grey, width: number, height: number, outside: (x: number, y: number) => number, from: (x: number, y: number) => [number, number]): Grey {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [sx, sy] = from(x, y), ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
    if (ix < 0 || iy < 0 || ix + 1 >= g.width || iy + 1 >= g.height) { data[y * width + x] = outside(x, y); continue; }
    const p = iy * g.width + ix;
    data[y * width + x] = (g.data[p]! * (1 - fx) + g.data[p + 1]! * fx) * (1 - fy) + (g.data[p + g.width]! * (1 - fx) + g.data[p + g.width + 1]! * fx) * fy;
  }
  return { width, height, data };
}
const light = (g: Grey, f: (v: number, x: number, y: number) => number): Grey => { for (let y = 0, i = 0; y < g.height; y++) for (let x = 0; x < g.width; x++, i++) g.data[i] = Math.min(255, Math.max(0, Math.round(f(g.data[i]!, x, y)))); return g; };
/** Each dot with its neighbours: a lens that is not quite sharp. */
const soft = (g: Grey): Grey => { const d = g.data, w = g.width, out = new Uint8Array(d); for (let y = 1; y < g.height - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; out[i] = (4 * d[i]! + 2 * (d[i - 1]! + d[i + 1]! + d[i - w]! + d[i + w]!) + d[i - w - 1]! + d[i - w + 1]! + d[i + w - 1]! + d[i + w + 1]!) / 16; } return { ...g, data: out }; };

/** The printed page after what happened to it. */
export function looking(g: Grey, look: Look, seed: number): Grey {
  const r = rng(seed), noise = (most: number) => (r() + r() - 1) * most;
  if (look === "clean") return light(g, (v) => v - 3 + noise(4));
  if (look === "skewed") {
    const a = ((r() < 0.5 ? -1 : 1) * (1.2 + 2 * r()) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), mx = g.width / 2, my = g.height / 2;
    return light(moved(g, g.width, g.height, () => 238, (x, y) => [mx + c * (x - mx) + s * (y - my), my - s * (x - mx) + c * (y - my)]), (v) => v - 6 + noise(10));
  }
  if (look === "grey") {
    const paper = 178 + 30 * r(), ink = 70 + 35 * r(), out = light(soft(soft(g)), (v) => ink + ((v - 20) / 235) * (paper - ink) + noise(34));
    // Dirt on the glass, copied along.
    for (let n = 0; n < 260; n++) { const x = Math.floor(r() * (g.width - 3)), y = Math.floor(r() * (g.height - 3)), v = 60 + 80 * r(); for (const i of [0, 1, g.width]) out.data[y * g.width + x + i] = v; }
    return out;
  }
  if (look === "folded") {
    // Through the top of the page, where the name, the number and the date stand.
    const at = g.height * (0.07 + 0.16 * r()), slope = (r() - 0.5) * 0.06, out = moved(g, g.width, g.height, () => 240, (x, y) => { const d = y - (at + slope * x); return [x + (d > 0 ? 2.5 : 0), y + (d > 0 ? 1.5 : 0) + 2 * Math.exp(-(d * d) / 50)]; });
    return light(out, (v, x, y) => { const d = y - (at + slope * x); return v * (1 - 0.42 * Math.exp(-(d * d) / 12) - (d > 0 ? 0.13 * Math.exp(-d / 90) : 0)) - 4 + noise(9); });
  }
  // From the side: the far edge is shorter, the page is turned a little, the light falls from one corner, and a table shows beside it.
  const W = 1500, H = 2000, tilt = 0.05 + 0.07 * r(), lean = (r() - 0.5) * 0.06, a = ((r() - 0.5) * 5 * Math.PI) / 180, side = r() < 0.5 ? 0 : 1, desk = 70 + 40 * r();
  const from = (x: number, y: number): [number, number] => {
    const u0 = (x - W / 2) / (W * 0.44), v0 = (y - H / 2) / (H * 0.455), u = Math.cos(a) * u0 + Math.sin(a) * v0, v = Math.cos(a) * v0 - Math.sin(a) * u0, far = 1 - tilt * (1 - v) / 2;
    return [(0.5 + (u / far + lean * v) / 2) * g.width, (0.5 + v / 2) * g.height];
  };
  return soft(light(moved(g, W, H, () => desk, from), (v, x, y) => { const away = Math.hypot(side ? W - x : x, y) / Math.hypot(W, H); return v * (1.02 - 0.45 * away) + noise(16); }));
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A grey picture as a PNG. */
export function pngOf(g: Grey): Buffer {
  const rows = Buffer.alloc((g.width + 1) * g.height);
  for (let y = 0; y < g.height; y++) rows.set(g.data.subarray(y * g.width, (y + 1) * g.width), y * (g.width + 1) + 1);
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(g.width, 0); head.writeUInt32BE(g.height, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** The bill as the product keeps a photo of it. */
export async function paperOf(text: string, look: Look, seed: number): Promise<{ pdf: Buffer; png: Buffer; width: number; height: number }> {
  const g = looking(printed(text), look, seed), png = pngOf(g);
  return { pdf: await imageToPdf(png, g), png, width: g.width, height: g.height };
}
