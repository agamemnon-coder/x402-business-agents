// How much script the page runs in each frame while it is scrolled slowly, and which tasks hold it up for over 50 ms.
//   node scripts/smooth/measure.mjs <address> [width] [height] [ratio]        (with PLAYWRIGHT_BROWSERS_PATH as usual)
// The browser here draws in software, so its frame rate says nothing about a screen and is not reported. What the page's
// own script costs is: the draw calls and the clearing before them are left out (a graphics card does those), every frame is told that
// 8.33 ms went by, and the page moves 4 px a frame (480 px a second on a 120 Hz screen).
// half, p90, p99, most, over8 and mean time only what the page asked for with requestAnimationFrame. scriptMs is the browser's
// own count of all script while scrolling, idle work and observers too; allScriptPerFrame shares it out over the frames.
/* global HTMLCanvasElement, PerformanceObserver, console, document, innerHeight, performance, process, scrollBy, scrollY, window */
import { chromium } from "playwright";
const [address = "http://127.0.0.1:4482/home", width = "1440", height = "900", ratio = "2"] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const phone = Number(width) < 700, context = await browser.newContext({ viewport: { width: Number(width), height: Number(height) }, deviceScaleFactor: Number(ratio), isMobile: phone, hasTouch: phone, bypassCSP: true }), page = await context.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.addInitScript(() => {
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, o) { const c = get.call(this, t, o && { ...o, failIfMajorPerformanceCaveat: false }); if (c && t === "webgl2" && !c.held) { c.held = true; for (const n of ["drawElements", "drawArrays", "drawArraysInstanced"]) c[n] = () => { window.__m.draws++; }; c.clear = () => {}; } return c; };
  const m = window.__m = { frame: 0, clock: 1000, frames: [], long: [], draws: 0, on: false }, raf = window.requestAnimationFrame.bind(window), q = new Map(); let n = 1;
  const each = () => { const list = [...q.values()]; q.clear(); m.clock += 1000 / 120; const t = performance.now(); for (const f of list) f(m.clock); if (m.on) { m.frames.push(performance.now() - t); scrollBy(0, 4); } raf(each); };
  window.requestAnimationFrame = (f) => { q.set(n, f); return n++; }; window.cancelAnimationFrame = (i) => q.delete(i); raf(each);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (m.on) m.long.push({ ms: Math.round(e.duration), at: Math.round(scrollY), by: [...new Set((e.scripts || []).filter((s) => s.duration > 8).map((s) => `${s.invoker} ${Math.round(s.duration)}`))] }); }).observe({ type: "long-animation-frame" });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (m.on) (m.tasks ||= []).push([Math.round(e.duration), Math.round(scrollY)]); }).observe({ type: "longtask" });
});
const cdp = await context.newCDPSession(page); await cdp.send("Performance.enable");
const metric = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
await page.goto(address, { waitUntil: "load" }); await page.waitForTimeout(4000); const a = await metric();
if (process.env.PROFILE) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
await page.evaluate(() => { window.__m.on = true; });
await page.waitForFunction(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2, null, { timeout: 600000, polling: 500 });
const r = await page.evaluate(() => { const m = window.__m; m.on = false; return { frames: m.frames, long: m.long, tasks: m.tasks || [], draws: m.draws }; }), b = await metric();
if (process.env.PROFILE) { // the functions that took the most time themselves, and who called them
  const { profile } = await cdp.send("Profiler.stop"), of = new Map(profile.nodes.map((x) => [x.id, x])), up = new Map(), sum = new Map(); for (const x of profile.nodes) for (const c of x.children || []) up.set(c, x.id);
  profile.samples.forEach((id, i) => { const names = []; for (let k = id; k && names.length < 4; k = up.get(k)) names.push(of.get(k).callFrame.functionName || "?"); const key = names.join(" < "); sum.set(key, (sum.get(key) || 0) + profile.timeDeltas[i] / 1000); });
  for (const [k, v] of [...sum].sort((x, y) => y[1] - x[1]).slice(0, 45)) console.log(Math.round(v), k);
}
await browser.close();
const s = r.frames.sort((x, y) => x - y), at = (p) => +(s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0).toFixed(2);
const out = { frames: s.length, half: at(.5), p90: at(.9), p99: at(.99), most: at(1), over8: s.filter((x) => x > 8.33).length, mean: +(s.reduce((x, y) => x + y, 0) / s.length).toFixed(2), meanWithoutLongest: +(s.slice(0, -1).reduce((x, y) => x + y, 0) / Math.max(1, s.length - 1)).toFixed(2), tasksOver50: r.tasks.length, worstTask: Math.max(0, ...r.tasks.map((x) => x[0])), blocked: r.tasks.reduce((x, y) => x + y[0] - 50, 0), layouts: b.LayoutCount - a.LayoutCount, styles: b.RecalcStyleCount - a.RecalcStyleCount, layoutMs: Math.round((b.LayoutDuration - a.LayoutDuration) * 1000), styleMs: Math.round((b.RecalcStyleDuration - a.RecalcStyleDuration) * 1000), scriptMs: Math.round((b.ScriptDuration - a.ScriptDuration) * 1000), allScriptPerFrame: +((b.ScriptDuration - a.ScriptDuration) * 1000 / s.length).toFixed(2), drawCallsPerFrame: +(r.draws / s.length).toFixed(1) };
console.log(JSON.stringify(out)); if (process.env.LONG) for (const l of r.long.filter((x) => x.ms > 50)) console.log(JSON.stringify(l)); console.log("tasks", JSON.stringify(r.tasks));
