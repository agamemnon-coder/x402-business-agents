// The pilot pass's seal as a picture (27 Dec 2026): a mailbox runs no script and shows no SVG, so the seal that the page
// draws on a canvas (../../src/ui/seal.ts, the passkey's family) is drawn here into a PNG. The same rings
// of the same hash: SHA-256 of PASS_DOMAIN, the name and the e-mail, as ../../src/redesign/pilotPass.ts makes it in the
// browser (test/pilot-pass-mail.test.ts holds both to one drawing). It is a picture of who asked; it proves nothing.
import { PASS_DOMAIN } from "../../src/redesign/pilotPass.js";

const TAU = Math.PI * 2;
/**
 * Cobalt, violet, rose, as the page's, between its light and its dark inks: a mailbox may turn the ground under a picture
 * dark without telling it, so one drawing must read on both (3:1 at least on the light card and the dark one, held by the
 * test). And the angle its turn of colours starts at.
 */
export const INKS = [[78, 104, 240], [150, 84, 236], [226, 62, 138]] as const;
const INK_FROM = 0.4;

export interface Ring { r: number; amp: number; n: number; p: number; pa: number; lines: number; tw: number; ph: number }
/** seal.ts rings(h, "a"). */
export function passRings(h: ArrayLike<number>): Ring[] {
  const at = (i: number) => h[i]!, q = (i: number) => at(i) / 255;
  return [
    { r: 0.8, amp: 0.125, n: 7 + (at(0) % 6), p: 5 + (at(1) % 4), pa: 0.05 + 0.04 * q(2), lines: 34, tw: 1 + (at(3) % 2), ph: q(4) * TAU },
    { r: 0.55, amp: 0.07, n: 11 + (at(5) % 7), p: 6 + (at(6) % 5), pa: 0.03 + 0.03 * q(7), lines: 22, tw: 1, ph: q(8) * TAU },
  ];
}
/** seal.ts radius(g, i, t). */
export function passRadius(g: Ring, i: number, t: number): number {
  const f = (i / g.lines) * TAU;
  return g.r + g.amp * (1 + 2 * g.pa * Math.sin(g.p * t + g.ph)) * Math.sin(g.n * t + f) * Math.cos((g.tw * f) / 2 + (g.p >> 1) * t + g.ph) + 0.018 * Math.sin(3 * g.n * t + f * 2);
}
/** The hash the page engraves: the name as typed, trimmed; the address in lower case. */
export async function passSha(name: string, email: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${PASS_DOMAIN}\n${name.trim()}\n${email.trim().toLowerCase()}`)));
}

/** The seal's pixels, `px` a side, on nothing: red, green, blue, cover. */
export function passPixels(sha: ArrayLike<number>, px: number): Uint8Array {
  const cover = new Float32Array(px * px), line = new Float32Array(px * px), c = px / 2, R = px * 0.436, half = (px / 248) * 0.42, STEPS = 720;
  for (const g of passRings(sha)) for (let i = 0; i < g.lines; i += 2) {
    const seen: number[] = [];
    let x0 = c + R * passRadius(g, i, 0), y0 = c;
    for (let k = 1; k <= STEPS; k++) {
      const t = (k / STEPS) * TAU, rr = R * passRadius(g, i, t), x1 = c + rr * Math.cos(t), y1 = c + rr * Math.sin(t), dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1, reach = half + 1;
      for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - reach)); y <= Math.min(px - 1, Math.ceil(Math.max(y0, y1) + reach)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - reach)); x <= Math.min(px - 1, Math.ceil(Math.max(x0, x1) + reach)); x++) {
          const u = Math.max(0, Math.min(1, ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / l2)), far = Math.hypot(x + 0.5 - x0 - u * dx, y + 0.5 - y0 - u * dy), on = Math.min(1, half + 0.5 - far), z = y * px + x;
          if (on > line[z]!) { if (line[z] === 0) seen.push(z); line[z] = on; }
        }
      x0 = x1; y0 = y1;
    }
    for (const z of seen) { cover[z] = 1 - (1 - cover[z]!) * (1 - line[z]!); line[z] = 0; }
  }
  const out = new Uint8Array(px * px * 4);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const z = y * px + x, a = cover[z]!; if (!a) continue;
    const u = (((Math.atan2(y + 0.5 - c, x + 0.5 - c) - INK_FROM) / TAU) % 1 + 1) % 1 * 3, i = Math.floor(u), k = u - i, from = INKS[i % 3]!, to = INKS[(i + 1) % 3]!;
    for (let j = 0; j < 3; j++) out[z * 4 + j] = Math.round(from[j]! + (to[j]! - from[j]!) * k);
    out[z * 4 + 3] = Math.round(a * 0.92 * 255);
  }
  return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type: string, data: Uint8Array): Uint8Array {
  const b = new Uint8Array(data.length + 12), v = new DataView(b.buffer);
  v.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(data, 8);
  let c = 0xffffffff; for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  v.setUint32(data.length + 8, (c ^ 0xffffffff) >>> 0); return b;
}
/** Pixels as a PNG (8 bits a colour, with cover), written here: no library. */
export async function png(px: number, rgba: Uint8Array): Promise<Uint8Array> {
  const raw = new Uint8Array(px * (px * 4 + 1)); for (let y = 0; y < px; y++) raw.set(rgba.subarray(y * px * 4, (y + 1) * px * 4), y * (px * 4 + 1) + 1);
  const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const head = new Uint8Array(13), v = new DataView(head.buffer); v.setUint32(0, px); v.setUint32(4, px); head.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", head), chunk("IDAT", data), chunk("IEND", new Uint8Array(0))], out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
/** The seal of a request, twice the size it is shown at, so it is sharp on a phone. */
export const passSealPng = async (name: string, email: string, px = 496): Promise<Uint8Array> => png(px, passPixels(await passSha(name, email), px));
