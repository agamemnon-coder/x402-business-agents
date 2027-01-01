// A short film without sound out of the frames of a browser check (test/browser/support/film.ts): the real pages, large, with
// one sentence over each part, a hand that goes where it presses, and "test money" in sight from the first frame to the last.
// Nothing is added to a page. Drawn frame by frame in Chromium, put together by ffmpeg.
// Run: FILM_DIR=<frames> npx tsx test/browser/question-to-payday.check.ts "" nl, then npx tsx scripts/film/walk.ts <frames> <out.mp4> [nl|en]
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import type { Shot } from "../../test/browser/support/film.js";

const [dir = "film-frames", out = "film.mp4", lang = "nl"] = process.argv.slice(2), nl = lang === "nl", FPS = 30, MOST = 45;
const { size, shots } = JSON.parse(readFileSync(join(dir, "reel.json"), "utf8")) as { size: { width: number; height: number }; shots: Shot[] };
/** What is said over each part; a part without words keeps those before it. */
const WORDS: Record<string, [string, string]> = {
  stopped: ["Een factuur klopt niet. Purser houdt hem tegen.", "An invoice is wrong. Purser stops it."],
  mail: ["De vraag aan de leverancier ligt klaar. Jij stuurt hem.", "The question to the supplier is written. You send it."],
  asked: ["Gevraagd. Nu is de leverancier aan zet.", "Asked. Now it is the supplier's turn."],
  side: ["De goede komt binnen, naast de oude.", "The right one comes in, beside the old one."],
  replaced: ["De oude wordt nooit betaald. Een eigenaar kijkt de nieuwe na.", "The old one is never paid. An owner checks the new one."],
  payday: ["Betaaldag. Wat klaarstaat, op één vel.", "Payment day. What is ready, on one sheet."],
  filed: ["Drie betalingen, één handtekening.", "Three payments, one signature."],
  batch: ["Drie betalingen, één handtekening.", "Three payments, one signature."],
  signed: ["Getekend. Alles precies één keer betaald.", "Signed. Each paid exactly once."],
  paid: ["Getekend. Alles precies één keer betaald.", "Signed. Each paid exactly once."],
};
const W = 1920, H = 1080, TOP = 176, k = Math.min((W - 160) / size.width, (H - TOP - 44) / size.height), w = Math.round(size.width * k), h = Math.round(size.height * k);
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:M;src:url(/mona.woff2);font-weight:200 900;font-stretch:75% 125%}
*{box-sizing:border-box;margin:0}body{width:${W}px;height:${H}px;background:#0a1826;overflow:hidden;font-family:M;color:#fff}
h1{position:absolute;left:80px;right:420px;top:0;height:${TOP}px;display:flex;align-items:center;font-size:58px;line-height:1.04;font-weight:730;font-stretch:112%;letter-spacing:-.035em;text-wrap:balance}
#m{position:absolute;right:80px;top:${TOP / 2 - 29}px;height:58px;padding:0 24px;display:flex;align-items:center;border-radius:12px;background:#f2b84b;color:#2a1a00;font-size:27px;font-weight:700}
#s{position:absolute;left:${(W - w) / 2}px;top:${TOP}px;width:${w}px;height:${h}px;border-radius:18px;overflow:hidden;background:#eef3f3}#s img{position:absolute;inset:0;width:100%;height:100%}
#c{position:absolute;width:58px;height:58px;margin:-8px 0 0 -14px;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))}#r{position:absolute;width:0;height:0;border:5px solid #007f78;border-radius:50%;transform:translate(-50%,-50%);opacity:0}
</style><h1></h1><div id="m">${nl ? "Testgeld" : "Test money"}</div><div id="s"><img id="a"><img id="b"></div><div id="r"></div>
<svg id="c" viewBox="0 0 24 24"><path d="M5 2.5v16.2l4.3-4 2.7 6.3 3-1.3-2.7-6.2 5.9-.4z" fill="#fff" stroke="#0a1826" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
// Only the pictures that the reel names, and the letter: what is asked for picks one of them, and is no path itself.
const GIVES = new Map<string, string>([["/mona.woff2", resolve(import.meta.dirname, "../../src/ui/mona-sans.woff2")], ...shots.map((s): [string, string] => [`/${s.img}`, join(dir, s.img)])]);
const server = createServer((q, r) => { const p = q.url === "/" ? null : GIVES.get(q.url ?? ""); if (p === undefined) { r.writeHead(404).end(); return; } try { r.end(p ? readFileSync(p) : html); } catch { r.writeHead(404).end(); } });
await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", () => { ok(); }); });

// The frames of time: each shot stands `hold`; a shot of another page comes in over the last one; the hand goes there in half a second and presses.
const FADE = 0.28, held = shots.map((s) => ({ ...s, hold: s.to ? Math.max(s.hold, 1.25) : s.hold })), sum = (some: readonly Shot[]) => some.reduce((n, s) => n + s.hold, 0), moving = sum(held.filter((s) => s.hold < 0.1)), still = sum(held) - moving;
// Long enough to read, and never longer than MOST: what stands still is stretched, what scrolls goes as it was taken.
const stretch = Math.min(1.75, (MOST - 1.5 - moving) / still), all = held.map((s) => (s.hold < 0.1 ? s : { ...s, hold: s.hold * stretch }));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), page = await browser.newPage({ viewport: { width: W, height: H } });
await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`); await page.evaluate("document.fonts.load('730 58px M')");
const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", String(FPS), "-i", "-", "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
const done = new Promise<void>((ok, no) => ff.on("close", (c) => { if (c) no(new Error(`ffmpeg ${c}`)); else ok(); }));
let hand: [number, number] = [W * 0.62, H * 0.72], frames = 0, last = "", part = "", clock = 0; const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
for (const s of all) {
  clock += s.hold; const n = Math.max(1, Math.round(clock * FPS) - frames), to: [number, number] | null = s.to ? [(W - w) / 2 + s.to[0] * k, TOP + s.to[1] * k] : null, from = hand, moves = s.hold > 0.1;
  if (WORDS[s.part]) part = s.part;
  await page.evaluate(async ([a, b, t]) => { const A = document.getElementById("a") as HTMLImageElement, B = document.getElementById("b") as HTMLImageElement; if (a) A.src = `/${a}`; B.src = `/${b!}`; await Promise.all([a ? A.decode() : 0, B.decode()]); document.querySelector("h1")!.textContent = t!; }, [last, s.img, WORDS[part]?.[nl ? 0 : 1] ?? ""]);
  for (let i = 0; i < n; i++, frames++) {
    const t = i / FPS, x = to ? ease(Math.min(1, t / 0.55)) : 0; if (to) hand = [from[0] + (to[0] - from[0]) * x, from[1] + (to[1] - from[1]) * x];
    const press = to ? Math.max(0, Math.min(1, (t - 0.62) / 0.4)) : 0;
    await page.evaluate(([x, y, o, p]) => { document.getElementById("b")!.style.opacity = String(o); const c = document.getElementById("c")!.style; c.left = `${x}px`; c.top = `${y}px`; c.scale = p! > 0 && p! < 0.4 ? "0.86" : "1"; const r = document.getElementById("r")!.style; r.left = `${x}px`; r.top = `${y}px`; r.width = r.height = `${20 + 90 * p!}px`; r.opacity = p! > 0 && p! < 1 ? String(0.9 * (1 - p!)) : "0"; }, [hand[0], hand[1], !last || !moves ? 1 : Math.min(1, (t + 1 / FPS) / FADE), press]);
    const jpg = await page.screenshot({ type: "jpeg", quality: 94 }); if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once("drain", r));
  }
  last = s.img;
}
ff.stdin.end(); await done; await browser.close(); server.close();
console.log(`${out}: ${(frames / FPS).toFixed(1)} seconds, ${shots.length} pictures`);
