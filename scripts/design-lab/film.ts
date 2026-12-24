// A screen film of one direction, frame by frame on a clock of its own, so that it is smooth on any computer:
//   npx tsx scripts/design-lab/film.ts <paper|bar|line> <out.mp4> [light|dark] [en|nl]
// The pointer is a visitor's: nothing on these pages signs by itself. Needs ffmpeg.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { startLab } from "./serve.js";

const [name = "paper", out = "", theme = "light", lang = "en"] = process.argv.slice(2), FPS = 30, W = 1280, H = 800;
if (!out) throw new Error("usage: npx tsx scripts/design-lab/film.ts <direction> <out.mp4> [light|dark] [en|nl]");
const { server, url } = await startLab(0);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.addInitScript("globalThis.__name = (f) => f"); await page.clock.install(); await page.goto(`${url}/${name}?lang=${lang}&theme=${theme}&gl=soft`); await page.evaluate(() => document.fonts.ready.then(() => 0)); await page.waitForTimeout(400); await page.clock.pauseAt(Date.now() + 2000); // from here time moves only when the film says so
// A pointer that the film can see.
await page.evaluate(() => { const c = document.createElement("div"); c.id = "cur"; c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 2l14 11-6.5 .8L9 20z" fill="#0b1c2c" stroke="#fff" stroke-width="1.6"/></svg>'; document.body.append(c); Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "99", pointerEvents: "none", transform: "translate(700px,900px)" }); addEventListener("pointermove", (e) => { c.style.transform = `translate(${e.clientX - 5}px,${e.clientY - 2}px)`; c.style.opacity = name_ === "paper" && (e.target as HTMLElement).id === "sign" ? "0" : "1"; }, true); const name_ = location.pathname.slice(1); });
const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
let mx = 700, my = 860;
const shot = async (): Promise<void> => { await page.clock.runFor(1000 / FPS); await page.evaluate((ms) => { for (const a of document.getAnimations()) { if (a.playState === "running") a.pause(); if (a.playState === "paused") { const end = Number(a.effect?.getComputedTiming().endTime ?? 0), t = Number(a.currentTime ?? 0) + ms; if (t >= end) a.finish(); else a.currentTime = t; } } }, 1000 / FPS); if (!ff.stdin.write(await page.screenshot({ type: "jpeg", quality: 94 }))) await once(ff.stdin, "drain"); };
const hold = async (s: number): Promise<void> => { for (let i = 0; i < s * FPS; i++) await shot(); };
const soft = (t: number): number => t * t * (3 - 2 * t);
const to = async (x: number, y: number, s: number): Promise<void> => { const a = mx, b = my, n = Math.round(s * FPS); for (let i = 1; i <= n; i++) { const k = soft(i / n); mx = a + (x - a) * k; my = b + (y - b) * k; await page.mouse.move(mx, my); await shot(); } };
const mid = async (sel: string): Promise<[number, number, number, number]> => { const r = (await page.locator(sel).boundingBox())!; return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; };
const scroll = async (sel: string, s: number): Promise<void> => { const a = await page.evaluate(() => scrollY), b = await page.locator(sel).evaluate((e) => e.getBoundingClientRect().top + scrollY - Math.max(0, (innerHeight - e.clientHeight) / 2)), n = Math.round(s * FPS); for (let i = 1; i <= n; i++) { await page.evaluate((y) => window.scrollTo(0, y), a + (b - a) * soft(i / n)); await shot(); } };
/** A signature by hand: a few loops, not the page's own. */
const write = async (x: number, y: number, w: number, h: number, tilt: number): Promise<void> => { await page.mouse.move(x, y); await page.mouse.down(); const n = Math.round(1.5 * FPS), sub = 4; for (let i = 1; i <= n; i++) { for (let j = 1; j <= sub; j++) { const t = (i - 1 + j / sub) / n, X = x + w * (t + .055 * Math.sin(t * 34)), Y = y - h * (.5 * Math.sin(t * 34 + 1.2) * (1 - .72 * t) - .46) - tilt * w * t; await page.mouse.move(X, Y); mx = X; my = Y; } await shot(); } await page.mouse.up(); };

for (let i = 0; i < 40; i++) await page.clock.runFor(16); // the drawing is there
await hold(name === "bar" ? 2.6 : 3.4);
if (name === "bar") { const [x, y] = await mid("#sign"); await to(x, y, .9); await page.mouse.down(); await hold(1.3); await page.mouse.up(); await hold(2.6); }
else { const [x, y, w, h] = await mid("#sign"); if (name === "paper") { await to(x - w * .28, y + h * .04, .9); await write(x - w * .28, y + h * .04, w * .52, h * .34, .2); await hold(3.4); } else { await to(x - w * .32, y, .9); await write(x - w * .32, y - 6, w * .6, h * .5, 0); await hold(4.3); } }
await scroll("#one", 1.1); await hold(.3);
if (name === "paper") { const [x, y] = await mid("#rack"); await to(x + 40, y + 30, .5); await page.mouse.down(); await to(x - 80, y + 90, .9); await hold(.4); await to(x + 90, y - 10, 1.1); await page.mouse.up(); }
if (name === "bar") { const [x, y] = await mid("#month"), c = (await page.locator("#cut").boundingBox())!; await to(x, c.y, .5); await page.mouse.down(); await to(x, c.y + 70, .9); await hold(.4); await to(x, Math.min(y, c.y - 60), 1.1); await page.mouse.up(); }
if (name === "line") { const [x, y] = await mid("#knob i"); await to(x, y, .5); await page.mouse.down(); await to(x - 200, y, .9); await hold(.4); await to(x + 180, y, 1.1); await page.mouse.up(); }
await hold(.5); await scroll("#cent", 1.1); await hold(1.2); { const [x, y] = await mid("#add"); await to(x, y, .6); await page.mouse.down(); await page.mouse.up(); await hold(2.4); }
ff.stdin.end(); await once(ff, "close"); await browser.close(); server.close(); console.log(out);
