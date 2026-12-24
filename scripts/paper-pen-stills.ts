// The pen of Home's desk as a picture, one for each theme (src/ui/paper.ts): what the first paint shows, and what the light
// drawing moves. The pen's own drawing (src/ui/plate.ts) in the desk's own camera, on nothing. No server and no network.
// It writes the pictures, their place (PEN_STILL) and the versions, the script's too, into the source.
//   npx tsx scripts/paper-pen-stills.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { DESK, deskMatrix, PEN_KIT_JS, PEN_REST, PEN_STILL, PROGRAM_JS } from "../src/ui/paper.js";

const R = 600, W = 1500, H = 1500, MOST = 40_000, at = (p: string) => new URL(`../${p}`, import.meta.url), version = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 12);
const page_ = `<!doctype html><meta charset="utf-8"><canvas id="c" width="${W}" height="${H}"></canvas><script>${PROGRAM_JS}\n${PEN_KIT_JS}
globalThis.still = (dark) => { const cv = document.getElementById("c"), gl = cv.getContext("webgl2", { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true }), pen = globalThis.pen ??= PenKit.Pen.make(gl, program, PenKit.sh, PenKit.quill), M = new Float32Array(${JSON.stringify(deskMatrix())}), P = ${JSON.stringify(PEN_REST)}, deg = Math.PI / 180, CAM = ${DESK.cam}, cx = 300, cy = 900;
  pen.ready(); gl.viewport(0, 0, ${W}, ${H}); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  pen.draw({ W: ${W}, H: ${H}, R: ${R}, cx, cy: ${H} - cy, cam: CAM, dark: dark ? 1 : 0, hub: -1, M, light: [-2.7, 3.4, 3.7] }, { ...P, turn: P.turn * deg, lean: P.lean * deg, on: 1, press: 0, mark: 1 });
  const flat = document.createElement("canvas"); flat.width = ${W}; flat.height = ${H}; const g = flat.getContext("2d", { willReadFrequently: true }); g.drawImage(cv, 0, 0); const px = g.getImageData(0, 0, ${W}, ${H}).data; let x0 = ${W}, y0 = ${H}, x1 = 0, y1 = 0; for (let y = 0; y < ${H}; y++) for (let x = 0; x < ${W}; x++) if (px[(y * ${W} + x) * 4 + 3] > 2) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = CAM / (CAM - M[2] * P.x - M[5] * P.y) * ${R}, nx = cx + (M[0] * P.x + M[3] * P.y) * k, ny = cy - (M[1] * P.x + M[4] * P.y) * k, room = globalThis.room ??= { x0: x0 - 2, y0: y0 - 2, x1: x1 + 3, y1: y1 + 3 }, w = room.x1 - room.x0, h = room.y1 - room.y0, o = document.createElement("canvas"); o.width = w; o.height = h; o.getContext("2d").drawImage(cv, -room.x0, -room.y0);
  return { edge: x0 < 3 || y0 < 3 || x1 > ${W - 4} || y1 > ${H - 4}, w: w / ${R}, h: h / ${R}, x: (nx - room.x0) / ${R}, y: (ny - room.y0) / ${R}, url: [.9, .8, .7, .6].map((q) => o.toDataURL("image/webp", q)).find((u) => (u.length - 23) * .75 < ${MOST}) }; };</script>`;
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), page = await browser.newPage();
await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: page_ })); await page.goto("http://stills.test/");
const versions: Record<string, string> = {}; let place = "";
for (const theme of ["light", "dark"] as const) {
  const s = await page.evaluate((d) => (globalThis as unknown as { still: (d: boolean) => { edge: boolean; w: number; h: number; x: number; y: number; url?: string } }).still(d), theme === "dark");
  if (s.edge || !s.url) throw new Error(`the pen does not fit its picture (${JSON.stringify({ ...s, url: !!s.url })})`);
  const body = Buffer.from(s.url.split(",")[1]!, "base64"), file = PEN_STILL[theme]; writeFileSync(at(`src/ui/${file}`), body); versions[file] = version(body); const f = (v: number) => String(Number(v.toFixed(4))); place = `w: ${f(s.w)}, h: ${f(s.h)}, x: ${f(s.x)}, y: ${f(s.y)}`; console.log(file, body.length, place);
}
await browser.close();
const src = at("src/ui/paper.ts"); writeFileSync(src, readFileSync(src, "utf8").replace(/(PEN_STILL = \{ )w: [^"]*?(, light:)/, `$1${place}$2`));
const list = at("src/ui/assetVersions.ts"); writeFileSync(list, Object.entries(versions).reduce((t, [f, v]) => t.replace(new RegExp(`("${f.replaceAll(".", "\\.")}": ")[0-9a-f]*(")`), `$1${v}$2`), readFileSync(list, "utf8")));
