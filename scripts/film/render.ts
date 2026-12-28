// The film's camera: opens ./engine.js and ./scenes.js in Chromium, asks for each frame by its number, and writes it to ffmpeg.
//   stills:  npx tsx scripts/film/render.ts still <shots dir> <out dir> [--size 1920x1080] [--lang en] --t 1.2,3.4,...
//   video:   npx tsx scripts/film/render.ts video <shots dir> <parts dir> --size 3840x2160 --fps 120 [--part 120] [--workers 3] [--from 0] [--to 56.4]
// A video is made in parts of so many frames; a part that is there and whole is not made again, so a stopped run goes on.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
// @ts-expect-error: ws comes with the installed tools and brings no types of its own.
import { WebSocketServer } from "ws";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { globeJs } from "../../src/ui/engravedGlobe.js";
import { PLATE_JS } from "../../src/ui/plate.js";
import { SEAL_JS } from "../../src/ui/seal.js";

const [mode = "still", shots = "film-shots", out = "film-out", ...rest] = process.argv.slice(2), opt = (n: string, d: string) => { const i = rest.indexOf(`--${n}`); return i < 0 ? d : rest[i + 1]!; };
const [W, H] = opt("size", "1920x1080").split("x").map(Number) as [number, number], FPS = Number(opt("fps", "120")), PART = Number(opt("part", "120")), WORKERS = Number(opt("workers", "1")), lang = opt("lang", "en"), here = fileURLToPath(new URL(".", import.meta.url));
mkdirSync(out, { recursive: true });
/** One exact change in the site's own drawing code; it stops the film when that code no longer reads so. */
const swap = (s: string, a: string, b: string, all = false) => { if (!s.includes(a)) throw new Error(`film: the site's code changed near: ${a.slice(0, 80)}`); return all ? s.replaceAll(a, b) : s.replace(a, b); };
let plate = swap(PLATE_JS, "return { Plate, Pen };", "return { Plate, Pen, SHADERS, QUILL };");
plate = swap(plate, "setSize(R > 520 ? 2048 : R > 345 ? 1536 : 1024)", "setSize(g.map)"); // a sharper map than any page needs
plate = swap(plate, "seg = R > 340 ? 1080 : 720", "seg = 2160");
plate = swap(plate, "gl.bindFramebuffer(gl.FRAMEBUFFER, null)", "gl.bindFramebuffer(gl.FRAMEBUFFER, gl.filmTarget)", true); // into the film's picture, over what is there
plate = swap(plate, "gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.useProgram(P2.p)", "gl.viewport(0, 0, W, H); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(P2.p)");
const G = globeJs(), a = G.indexOf("const make=async"), z = G.indexOf(" return frame};", a), D = /const D = (\{.*\});\n/.exec(G)![1]!; if (a < 0 || z < 0) throw new Error("film: the globe's code changed");
let ball = G.slice(a, z) + " return frame};"; ball = swap(ball, "*exp(-(r-1.)*15.)*.22*", "*exp(-(r-1.)*260.)*.5*"); /* a thin edge, no glow */ ball = swap(ball, "const cap=(w,h)=>Math.min(ratio(),4096/Math.max(w,h,1))", "const cap=()=>1");
const globe = `const FilmGlobe = async (W, H, land) => { const D = ${D}, size = () => ({ w: W, h: H }); ${ball}
const b = document.createElement("canvas"), o = document.createElement("canvas"), f = await make(b, o, D.P, D.T, land, () => 1, async () => true); return { ball: b, dots: o, draw: (t, v) => f(t, { ...v, dark: true }) }; };`;
const boot = `const film = {}; (async () => {
  const face = new FontFace("Mona", "url(/mona.woff2)", { weight: "200 900", stretch: "75% 125%" }); await face.load(); document.fonts.add(face);
  const K = Kit(${W}, ${H}, document.getElementById("c")), img = async (n) => { const i = new Image(); i.src = "/shots/" + n + ".png"; await i.decode(); return i; }, json = async (n) => (await fetch("/shots/" + n + ".json")).json(), site = ${scriptJson(lang)} === "nl" ? { rows: [], asked: "7c7ca57df84f4961f9cd2f5560c10417a2fda9a07fb48b3a5bc11415347bef15" } : await json("site"), desk = await json("desk");
  const [limit, note, held, done, home, sign] = await Promise.all([${scriptJson(lang)} === "nl" ? "desk-note" : "site-limit", "desk-note", "desk-held", "desk-done", "phone-home", "phone-sign"].map(img));
  const A = { site, sha: desk.sha, limit: K.texture(limit), note: K.texture(note), held: K.texture(held), done: K.texture(done), img: { home, sign }, globe: await FilmGlobe(${W}, ${H}, await (await fetch("/land.txt")).text()) };
  const F = Film(K, A, ${scriptJson(lang)}); let ws = null, busy = null;
  film.total = F.total; film.cuts = F.cuts(); film.frame = (t) => { F.frame(t); };
  film.still = (t) => { F.frame(t); return K.still().toDataURL("image/png"); };
  film.open = (part) => new Promise((ok) => { ws = new WebSocket("ws://" + location.host + "/" + part); ws.onopen = () => ok(); });
  film.shoot = async (from, n, fps) => { const spent = [0, 0]; for (let i = 0; i < n; i++) { let q = performance.now(); F.frame((from + i) / fps); const p = K.planes(); spent[0] += performance.now() - q; q = performance.now(); if (busy) await busy; busy = new Promise((ok) => { ws.onmessage = ok; }); ws.send(p); spent[1] += performance.now() - q; } await busy; busy = null; return spent.map((v) => Math.round(v / n)); };
  film.ready = true;
})().catch((e) => { film.error = String(e.stack || e); });`;
const js = (s: string) => `<script>${s.replaceAll("</script", "<\\/script")}</script>`, page_ = () => `<!doctype html><html data-theme="light"><meta charset="utf-8"><body style="margin:0"><canvas id="c"></canvas>${js(SEAL_JS)}${js(plate)}${js(globe)}${js(readFileSync(join(here, "engine.js"), "utf8"))}${js(readFileSync(join(here, "scenes.js"), "utf8"))}${js(boot)}</body></html>`;
const sinks = new Map<string, (b: Buffer) => Promise<void>>();
/** The files of the shots folder by their address: nothing else is served. */
const shot = new Map(readdirSync(shots).map((n) => [`/shots/${n}`, join(shots, n)]));
const server = createServer((q, r) => {
  const p = q.url!.split("?")[0]!; try {
    if (p === "/") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page_()); } else if (p === "/mona.woff2") r.end(readFileSync("src/ui/mona-sans.woff2")); else if (p === "/land.txt") r.end((JSON.parse(readFileSync("scripts/security-visuals/land-mask.json", "utf8")) as { rle: string }).rle);
    else if (shot.has(p)) r.end(readFileSync(shot.get(p)!)); else { r.statusCode = 404; r.end(); }
  } catch (e) { r.statusCode = 500; r.end("failed"); console.log(String(e).slice(0, 200)); }
}).listen(0, "127.0.0.1");
new WebSocketServer({ server, maxPayload: 1e9, perMessageDeflate: false }).on("connection", (s: { on(e: string, f: (m: Buffer) => void): void; send(m: string): void }, q: { url: string }) => s.on("message", (m) => { void sinks.get(q.url.slice(1))!(m).then(() => s.send("k")); }));
await new Promise((ok) => server.once("listening", ok)); const port = (server.address() as { port: number }).port;
const open = async (): Promise<Page> => {
  const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), p = await b.newPage(); p.setDefaultTimeout(0); p.on("pageerror", (e) => console.log(String(e))); p.on("console", (m) => { if (m.type() === "error") console.log(m.text().slice(0, 400)); });
  await p.goto(`http://127.0.0.1:${port}/`); await p.waitForFunction("film.ready || film.error", undefined, { timeout: 120_000 }); const e = await p.evaluate("film.error"); if (e) throw new Error(String(e)); return p;
};
if (mode === "cuts") { const p = await open(); console.log(JSON.stringify(await p.evaluate("({ total: film.total, cuts: film.cuts })"))); process.exit(0); }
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
