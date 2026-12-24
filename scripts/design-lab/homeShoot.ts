// Home's first screens as served, for a person to look at: npx tsx scripts/design-lab/homeShoot.ts <out folder> [light-1440 dark-390 ...]
// GL=1 the full drawing (on the processor), else the light one; CALM=1 less motion; NOJS=1 no script; SHARP=1 twice the pixels; FULL=1 the whole page; PAGE=/nl another page.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { NL_CSP, NL_PAGE } from "../../src/servers/dashboard.js";

const [out = "", ...only] = process.argv.slice(2), E = process.env, path = E.PAGE ?? "/home"; if (!out) throw new Error("say where the pictures go"); mkdirSync(out, { recursive: true });
const judge = await startJudge(0), browser = await chromium.launch({ executablePath: E.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
await Promise.all((only.length ? only : ["light-1440", "dark-1440", "light-390", "dark-390"]).map(async (k) => {
  const [theme, width] = k.split("-") as ["light" | "dark", string], w = Number(width), c = await browser.newContext({ viewport: { width: w, height: w < 800 ? 844 : w < 1200 ? 768 : 900 }, colorScheme: theme, deviceScaleFactor: E.SHARP ? 2 : 1, reducedMotion: E.CALM ? "reduce" : "no-preference", javaScriptEnabled: !E.NOJS, hasTouch: w < 800, isMobile: w < 800 }), p = await c.newPage(), shot = (n: string, o = {}) => p.screenshot({ path: `${out}/${k}-${n}.png`, ...o });
  p.on("console", (m) => { if (m.type() === "error" && !m.text().includes("Failed to load")) console.log(k, m.text()); }); p.on("pageerror", (e) => console.log(k, String(e)));
  // A clock of its own, one beat a frame: the pictures want the full drawing though the processor is slow.
  if (E.GL) await p.addInitScript(`{ const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return get.call(this, t, o && { ...o, failIfMajorPerformanceCaveat: false }); }; const say = performance.now.bind(performance), raf = requestAnimationFrame.bind(globalThis); let n = 0; globalThis.requestAnimationFrame = (f) => raf(() => f(n += 16.7)); performance.now = () => n; }`);
  await p.route("**/nl", (r) => r.fulfill({ contentType: "text/html", headers: { "content-security-policy": NL_CSP }, body: NL_PAGE })); // the judge's server has no Dutch page
  await p.goto(`${judge.url}${path}`, { waitUntil: "load" }); await p.waitForTimeout(E.GL ? 9000 : 3300); await shot("1");
  if (E.FULL) { const h = await p.evaluate("document.documentElement.scrollHeight") as number; for (let y = 0; y < h; y += 700) { await p.evaluate(`scrollTo(0, ${y})`); await p.waitForTimeout(120); } await p.evaluate("scrollTo(0, 0)"); await shot("all", { fullPage: true }); }
  if (!E.NOJS) { const b = await p.locator("#p-sign").boundingBox(); if (b) { const x = b.x + b.width / 2, y = b.y + b.height / 2; if (w < 800) await p.touchscreen.tap(x, y); else await p.mouse.click(x, y); } await p.waitForTimeout(E.GL ? 7000 : 1900); await shot("2"); }
  for (const [i, s] of ["#how", "#cent"].entries()) { if (!await p.locator(s).count()) continue; await p.evaluate(`{ const e = document.querySelector("${s}"), r = e.getBoundingClientRect(); scrollTo(0, r.top + scrollY + ${i || w < 800 ? 40 : 90}); }`); await p.waitForTimeout(1600); await shot(String(3 + i)); }
  if (!E.NOJS) { await p.click("#p-add"); await p.waitForTimeout(1200); await shot("5"); }
  console.log(k, "drawing:", await p.evaluate(`document.getElementById("demo").dataset.live || "none"`), "sideways:", await p.evaluate("document.documentElement.scrollWidth - innerWidth")); await c.close();
}));
await browser.close(); process.exit(0);
