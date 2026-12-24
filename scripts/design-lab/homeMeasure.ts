// What Home costs, as served: npx tsx scripts/design-lab/homeMeasure.ts [path] (GL=1: let WebGL draw on the processor)
// Paint: a phone 390 wide, 1.6 Mbit/s, 150 ms, processor 4 times slower, median of 3. Frames: the first screen, 1440 and
// 390 wide, processor 4 times slower, five seconds after the page settled. No graphics card in a container: with GL=1 the
// processor draws every pixel, the worst case there is; without it the page sees a slow card and uses its light drawing.
import { chromium, type Page } from "playwright";
import { startJudge } from "../../src/cli/judge.js";

const path = process.argv[2] ?? "/home", judge = await startJudge(0), url = `${judge.url}${path}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
/** Five seconds of frames, as text: the bundler would put a helper of its own into a function (test/page-functions.test.ts). */
const GAPS = "new Promise((ok) => { const g = []; let last = 0, sum = 0; const f = (t) => { if (last) { g.push(t - last); sum += t - last; } last = t; if (sum < 5000) requestAnimationFrame(f); else ok(g); }; requestAnimationFrame(f); })";
const mid = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1]!;
const soft = async (p: Page) => { await p.addInitScript("globalThis.__name = (f) => f"); if (process.env.GL) await p.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, o?: object) => unknown; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, o?: object) { return get.call(this, t, o && { ...o, failIfMajorPerformanceCaveat: false }); } as typeof HTMLCanvasElement.prototype.getContext; }); };
const paints: number[] = [], shifts: number[] = []; let sent = 0, scripts = 0, what = "";
for (let i = 0; i < 3; i++) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), p = await c.newPage(), cdp = await c.newCDPSession(p); await soft(p);
  sent = scripts = 0; const kind = new Map<string, string>(); cdp.on("Network.responseReceived", (e) => kind.set(e.requestId, e.type)); cdp.on("Network.loadingFinished", (e) => { sent += e.encodedDataLength; if (kind.get(e.requestId) === "Script") scripts += e.encodedDataLength; });
  await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 7.5e5 / 8 }); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await p.addInitScript(() => { const w = window as unknown as { lcp: number; cls: number; what: string }; w.lcp = w.cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) { w.lcp = e.startTime; const el = (e as unknown as { element?: Element }).element; w.what = el ? `${el.tagName}.${el.className}` : "?"; } }).observe({ type: "largest-contentful-paint", buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) w.cls += (e as unknown as { value: number }).value; }).observe({ type: "layout-shift", buffered: true }); });
  await p.goto(url, { waitUntil: "load" }); await p.waitForTimeout(4000);
  const r = await p.evaluate(() => { const w = window as unknown as { lcp: number; cls: number; what: string }; return [w.lcp, w.cls, w.what] as const; }); paints.push(r[0]); shifts.push(r[1]); what = r[2]; await c.close();
}
console.log(`first screen: ${(sent / 1000).toFixed(0)} kB sent, scripts ${(scripts / 1000).toFixed(0)} kB; largest paint ${mid(paints).toFixed(0)} ms (${what}); shift ${Math.max(...shifts).toFixed(3)}`);
for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  const p = await browser.newPage({ viewport: { width, height } }); await soft(p); const cdp = await p.context().newCDPSession(p); await p.goto(url, { waitUntil: "load" }); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); await p.waitForTimeout(7000); await cdp.send("Performance.enable");
  const cost = async () => (await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === "ScriptDuration")!.value, a = await cost();
  const gaps = await p.evaluate<number[]>(GAPS); const b = await cost(), sum = gaps.reduce((x, y) => x + y, 0); gaps.sort((x, y) => x - y);
  console.log(`${width}: ${(1000 * gaps.length / sum).toFixed(0)} frames/s, slowest of 20: ${gaps[Math.floor(gaps.length * .95)]!.toFixed(0)} ms, script in a frame ${(1000 * (b - a) / gaps.length).toFixed(1)} ms, drawing: ${await p.evaluate(() => document.documentElement.dataset.gl ?? document.querySelector<HTMLElement>("#demo")?.dataset.live ?? "light")}`); await p.close();
}
await browser.close(); process.exit(0);
