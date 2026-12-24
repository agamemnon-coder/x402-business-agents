// The film's camera: opens ./engine.js and ./scenes.js in Chromium, asks for each frame by its number, and writes it to ffmpeg.
//   stills:  npx tsx scripts/game-film/render.ts still <out dir> [--size 1920x1080] [--many 1] --t 1.2,3.4,...
//   video:   npx tsx scripts/game-film/render.ts video <parts dir> --size 3840x2160 --fps 60 [--part 30] [--workers 3] [--from 0] [--to 33]
//   sound:   npx tsx scripts/game-film/render.ts cuts x > cuts.json
// A video is made in parts of so many frames; a part that is there and whole is not made again, so a stopped run goes on.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
// @ts-expect-error: ws comes with the installed tools and brings no types of its own.
import { WebSocketServer } from "ws";
import { PLATE_JS } from "../../src/ui/plate.js";
import { SEAL_JS } from "../../src/ui/seal.js";

const [mode = "still", out = "film-out", ...rest] = process.argv.slice(2), opt = (n: string, d: string) => { const i = rest.indexOf(`--${n}`); return i < 0 ? d : rest[i + 1]!; };
const [W, H] = opt("size", "1920x1080").split("x").map(Number) as [number, number], FPS = Number(opt("fps", "60")), PART = Number(opt("part", "30")), MANY = Number(opt("many", "1")), WORKERS = Number(opt("workers", "1")), here = fileURLToPath(new URL(".", import.meta.url));
mkdirSync(out, { recursive: true });
/** One exact change in the site's own drawing code; it stops the film when that code no longer reads so. */
const swap = (s: string, a: string, b: string, all = false) => { if (!s.includes(a)) throw new Error(`film: the site's code changed near: ${a.slice(0, 80)}`); return all ? s.replaceAll(a, b) : s.replace(a, b); };
let plate = swap(PLATE_JS, "return { Plate, Pen };", "return { Plate, Pen, SHADERS, QUILL };");
plate = swap(plate, "setSize(R > 520 ? 2048 : R > 345 ? 1536 : 1024)", "setSize(g.map)"); // a sharper map than any page needs
plate = swap(plate, "seg = R > 340 ? 1080 : 720", "seg = 2160");
plate = swap(plate, "gl.bindFramebuffer(gl.FRAMEBUFFER, null)", "gl.bindFramebuffer(gl.FRAMEBUFFER, gl.filmTarget)", true); // into the film's picture, over what is there
plate = swap(plate, "gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.useProgram(P2.p)", "gl.viewport(0, 0, W, H); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P2.p)");
const record = readFileSync(join(here, "verdicts.json"), "utf8"), said = record.replaceAll("\\u2019", "’");
const boot = `const film = {}; (async () => {
  const face = new FontFace("Mona", "url(/mona.woff2)", { weight: "200 900", stretch: "75% 125%" }); await face.load(); document.fonts.add(face);
  const K = Kit(${W}, ${H}, document.getElementById("c")), F = Film(K, ${record}), how = { fps: ${FPS}, many: ${MANY} }; let ws = null, busy = null;
  film.total = F.total; film.cuts = F.cuts(); film.events = F.events(); film.quotes = F.quotes;
  film.still = (t) => { F.frame(t, how); return K.still().toDataURL("image/png"); };
  film.open = (part) => new Promise((ok) => { ws = new WebSocket("ws://" + location.host + "/" + part); ws.onopen = () => ok(); });
  film.shoot = async (from, n, fps) => { const spent = [0, 0]; for (let i = 0; i < n; i++) { let q = performance.now(); F.frame((from + i) / fps, how); const p = K.planes(); spent[0] += performance.now() - q; q = performance.now(); if (busy) await busy; busy = new Promise((ok) => { ws.onmessage = ok; }); ws.send(p); spent[1] += performance.now() - q; } await busy; busy = null; return spent.map((v) => Math.round(v / n)); };
  film.ready = true;
})().catch((e) => { film.error = String(e.stack || e); });`;
const js = (s: string) => `<script>${s.replaceAll("</script", "<\\/script")}</script>`, page_ = () => `<!doctype html><html data-theme="light"><meta charset="utf-8"><body style="margin:0"><canvas id="c"></canvas>${js(SEAL_JS)}${js(plate)}${js(readFileSync(join(here, "engine.js"), "utf8"))}${js(readFileSync(join(here, "scenes.js"), "utf8"))}${js(boot)}</body></html>`;
const sinks = new Map<string, (b: Buffer) => Promise<void>>();
const server = createServer((q, r) => {
  const p = q.url!.split("?")[0]!; try {
    if (p === "/") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page_()); } else if (p === "/mona.woff2") r.end(readFileSync("src/ui/mona-sans.woff2")); else { r.statusCode = 404; r.end(); }
  } catch (e) { r.statusCode = 500; r.end(String(e)); console.log(String(e).slice(0, 200)); }
}).listen(0, "127.0.0.1");
new WebSocketServer({ server, maxPayload: 1e9, perMessageDeflate: false }).on("connection", (s: { on(e: string, f: (m: Buffer) => void): void; send(m: string): void }, q: { url: string }) => s.on("message", (m) => { void sinks.get(q.url.slice(1))!(m).then(() => s.send("k")); }));
await new Promise((ok) => server.once("listening", ok)); const port = (server.address() as { port: number }).port;
const open = async (): Promise<Page> => {
  const b = await chromium.launch({ ...(process.env.FILM_CHROMIUM ? { executablePath: process.env.FILM_CHROMIUM } : {}), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), p = await b.newPage(); p.setDefaultTimeout(0); p.on("pageerror", (e) => console.log(String(e))); p.on("console", (m) => { if (m.type() === "error") console.log(m.text().slice(0, 400)); });
  await p.goto(`http://127.0.0.1:${port}/`); await p.waitForFunction("film.ready || film.error", undefined, { timeout: 120_000 }); const e = await p.evaluate("film.error"); if (e) throw new Error(String(e)); for (const q of await p.evaluate("film.quotes") as string[]) if (!said.includes(q)) throw new Error(`film: the checks never said "${q}"`); return p;
};
if (mode === "cuts") { const p = await open(); console.log(JSON.stringify(await p.evaluate("({ total: film.total, cuts: film.cuts, events: film.events })"))); process.exit(0); }
if (mode === "still") {
  const p = await open(); for (const t of opt("t", "0").split(",")) { const q = performance.now(), d = await p.evaluate(`film.still(${Number(t)})`) as string; writeFileSync(join(out, `${opt("name", "s")}-${Number(t).toFixed(3).padStart(7, "0")}.png`), Buffer.from(d.split(",")[1]!, "base64")); console.log(t, Math.round(performance.now() - q), "ms"); }
  process.exit(0);
}
// Video: the parts, shared by the workers; each part is one short file at near-lossless quality.
const first = await open(), total = await first.evaluate("film.total") as number, F0 = Math.round(Number(opt("from", "0")) * FPS), F1 = Math.round(Math.min(total, Number(opt("to", String(total)))) * FPS), jobs: number[] = []; for (let f = F0; f < F1; f += PART) if (!existsSync(join(out, `p${String(f).padStart(6, "0")}.mkv`))) jobs.push(f);
console.log(`${total} s, ${F1 - F0} frames, ${jobs.length} parts to make`); const began = performance.now(); let made = 0; const all = jobs.length;
const work = async (p: Page, w: number) => {
  for (let f = jobs.shift(); f !== undefined; f = jobs.shift()) {
    const n = Math.min(PART, F1 - f), name = join(out, `p${String(f).padStart(6, "0")}.mkv`), half = name.replace(".mkv", ".part.mkv"); rmSync(half, { force: true });
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-", "-c:v", "libx264", "-preset", "ultrafast", "-crf", opt("crf", "8"), "-threads", "2", "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", half], { stdio: ["pipe", "inherit", "inherit"] }), ended = new Promise<number>((ok) => ff.on("close", ok));
    sinks.set(`w${w}`, (b) => new Promise((ok) => { ff.stdin.write(b, () => ok()); })); await p.evaluate(`film.open("w${w}")`); const ms = await p.evaluate(`film.shoot(${f}, ${n}, ${FPS})`) as number[]; ff.stdin.end(); if (await ended) throw new Error(`ffmpeg: part ${f}`); renameSync(half, name); made++;
    console.log(`part ${f} ${(f / FPS).toFixed(2)}s ${ms.join("+")} ms a frame, ${made}/${all}, ${Math.round((performance.now() - began) / 1000)} s`);
  }
};
await Promise.all([work(first, 0), ...Array.from({ length: Math.min(WORKERS, jobs.length + 1) - 1 }, async (_, i) => work(await open(), i + 1))]); console.log("done"); process.exit(0);
