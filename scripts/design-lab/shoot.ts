// Pictures of a direction as it stands (SHARP=1 twice the pixels, CALM=1 less motion, NOGL=1 without WebGL): npx tsx scripts/design-lab/shoot.ts <out folder> <paper|bar|line> [en-light-1440 ...]
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { startLab } from "./serve.js";

const [out = "", name = "paper", ...only] = process.argv.slice(2);
if (!out) throw new Error("usage: npx tsx scripts/design-lab/shoot.ts <out folder> <direction> [lang-theme-width ...]");
mkdirSync(out, { recursive: true });
const { server, url } = await startLab(0);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
/** One tap on the direction's own signing button, as a visitor who only taps. */
const sign = async (page: Page): Promise<void> => { const b = page.locator("#sign"), r = await b.boundingBox(); if (!r) return; await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down(); await page.waitForTimeout(name === "bar" ? 1500 : 40); await page.mouse.up(); };
const all = ["en-light-1440", "en-dark-1440", "nl-light-390", "en-dark-390"].filter((k) => !only.length || only.includes(k));
await Promise.all((only.length ? only : all).map(async (k) => {
  const [lang, theme, width] = k.split("-") as [string, string, string], w = Number(width), h = w < 800 ? 844 : 900;
  const page = await browser.newPage({ reducedMotion: process.env.CALM ? "reduce" : "no-preference", viewport: { width: w, height: h }, deviceScaleFactor: process.env.SHARP ? 2 : 1 });
  page.on("console", (m) => { if (m.type() === "error") console.log(k, m.text()); }); page.on("pageerror", (e) => console.log(k, String(e)));
  if (process.env.NOGL) await page.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, o?: unknown) => unknown; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, o?: unknown) { return t.startsWith("webgl") ? null : g.call(this, t, o); } as typeof HTMLCanvasElement.prototype.getContext; });
  await page.goto(`${url}/${name}?lang=${lang}&theme=${theme}${process.env.NOGL ? "" : "&gl=soft"}`); await page.waitForTimeout(3500);
  await page.screenshot({ path: `${out}/${name}-${k}-1.png` });
  await sign(page); await page.waitForTimeout(name === "line" ? 2300 : 1500); await page.screenshot({ path: `${out}/${name}-${k}-2.png` });
  for (const [i, sel] of [".one", ".cent"].entries()) { await page.locator(sel).evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - Math.max(0, (innerHeight - e.clientHeight) / 2))); await page.waitForTimeout(1500); await page.screenshot({ path: `${out}/${name}-${k}-${i + 3}.png` }); }
  await page.locator("#add").click(); await page.waitForTimeout(1300); await page.screenshot({ path: `${out}/${name}-${k}-5.png` });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) console.log(k, "scrolls sideways", over);
  await page.close();
}));
await browser.close(); server.close();
