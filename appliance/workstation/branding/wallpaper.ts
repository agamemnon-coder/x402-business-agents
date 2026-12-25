// Purser's desktop pictures: a banknote's engraving of the Earth, as on the website (src/ui/engravedGlobe.ts), drawn
// once and still. One set of parallel cuts follows the latitude; a cut is thick over land and on the side away from the
// light, a hairline over the sea. Two inks: the day's (ink on paper) and the night's (words on night ink). No glow, no
// gradient, no lines between places: it is a ground to work on, quiet enough for words to stand on it.
// Land: Natural Earth 1:50m (public domain), scripts/security-visuals/land-mask.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright";

export const INKS = { day: { ground: "#eef3f4", line: "#0b1c2c", alpha: 0.4 }, night: { ground: "#07121d", line: "#a5b8c5", alpha: 0.4 } } as const;
/** Where the Earth stands, in shares of the picture (r in its height): the desktop's at the right, bleeding off; the lock's a horizon at the foot. */
export const PLACES = { desk: { x: 0.79, y: 0.62, r: 0.6, lon: 8, lat: 36 }, horizon: { x: 0.5, y: 1.86, r: 1.22, lon: 8, lat: -8 } } as const;
const LAND = JSON.parse(readFileSync(join(import.meta.dirname, "../../../scripts/security-visuals/land-mask.json"), "utf8")) as { grid: { cols: number; rows: number }; rle: string };

/** One picture, 3840 x 2400 (a 4K panel's width), as a JPEG. */
export async function wallpaper(browser: Browser, file: string, ink: keyof typeof INKS, placement: keyof typeof PLACES, size = { w: 3840, h: 2400 }): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: size.w, height: size.h } });
  const p = await ctx.newPage();
  const draw = String.raw`(function (o) {
    var c = document.getElementById("c"), x = c.getContext("2d"), W = o.w, H = o.h, D = Math.PI / 180;
    // The land mask as a grid of 0 and 1, read between its cells so that a coast is a curve and not a stair.
    var g = o.rle.split("|").map(function (row) { var a = new Uint8Array(o.cols), at = 0, on = 0; row.split(",").forEach(function (n) { n = parseInt(n, 36); if (on) a.fill(1, at, at + n); at += n; on ^= 1; }); return a; });
    // Rounded twice over its neighbours: the cells are half a degree, 25 pixels on the horizon picture.
    for (var pass = 0; pass < 2; pass++) g = g.map(function (a, i) { var up = g[Math.max(0, i - 1)], dn = g[Math.min(o.rows - 1, i + 1)], b = new Float32Array(o.cols); for (var j = 0; j < o.cols; j++) { var l = (j + o.cols - 1) % o.cols, r = (j + 1) % o.cols; b[j] = (4 * a[j] + 2 * (a[l] + a[r] + up[j] + dn[j]) + up[l] + up[r] + dn[l] + dn[r]) / 16; } return b; });
    function land(lat, lon) {
      var r = (90 - lat) * o.rows / 180 - 0.5, q = (lon + 540) % 360 * o.cols / 360 - 0.5, r0 = Math.floor(r), q0 = Math.floor(q), fr = r - r0, fq = q - q0, m = o.cols;
      function v(i, j) { return g[Math.max(0, Math.min(o.rows - 1, i))][(j + m) % m]; }
      return (v(r0, q0) * (1 - fq) + v(r0, q0 + 1) * fq) * (1 - fr) + (v(r0 + 1, q0) * (1 - fq) + v(r0 + 1, q0 + 1) * fq) * fr;
    }
    var R = o.r * H, cx = o.x * W, cy = o.y * H, l0 = o.lon * D, p0 = o.lat * D, sp = Math.sin(p0), cp = Math.cos(p0);
    x.fillStyle = o.ground; x.fillRect(0, 0, W, H);
    x.strokeStyle = o.line; x.globalAlpha = o.alpha; x.lineCap = "butt";
    var step = 11 / R, turn = 5 / R; // a cut every 11 pixels, a new width every 5
    for (var la = -Math.PI / 2 + step; la < Math.PI / 2; la += step) {
      var sl = Math.sin(la), cl = Math.cos(la), px = null, py = 0, n = Math.ceil(2 * Math.PI * Math.max(cl, 0.02) / turn);
      for (var i = 0; i <= n; i++) {
        var lo = -Math.PI + 2 * Math.PI * i / n, co = Math.cos(lo), z = sp * sl + cp * cl * co;
        if (z < 0.02) { px = null; continue; }
        var X = cx + R * cl * Math.sin(lo), Y = cy - R * (cp * sl - sp * cl * co);
        if (px !== null && X > -20 && X < W + 20 && Y > -20 && Y < H + 20) {
          var t = Math.max(0, Math.min(1, (land(la / D, (lo + l0) / D) - 0.38) / 0.16)), nx = (X - cx) / R, ny = (cy - Y) / R;
          // The light stands at the upper left: a cut swells away from it, and thins at the rim where cuts run together.
          var shade = 0.5 - 0.5 * (-0.55 * nx + 0.5 * ny + 0.67 * z), rim = Math.min(1, z * 2.6);
          x.lineWidth = (0.9 + t * (3.6 + 3.4 * shade) + (1 - t) * 1.1 * shade) * (0.35 + 0.65 * rim);
          x.beginPath(); x.moveTo(px, py); x.lineTo(X, Y); x.stroke();
        }
        px = X; py = Y;
      }
    }
    x.globalAlpha = o.alpha * 1.2; x.lineWidth = 2.4; x.beginPath(); x.arc(cx, cy, R, 0, 2 * Math.PI); x.stroke();
  })`;
  await p.setContent(`<!doctype html><html><body style="margin:0;overflow:hidden"><canvas id="c" width="${size.w}" height="${size.h}" style="display:block"></canvas></body></html>`);
  await p.evaluate(`${draw}(${JSON.stringify({ ...size, ...INKS[ink], ...PLACES[placement], cols: LAND.grid.cols, rows: LAND.grid.rows, rle: LAND.rle })})`);
  await p.screenshot({ path: file, type: "jpeg", quality: 86, timeout: 120_000 });
  await ctx.close();
}
