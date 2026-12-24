// What each direction costs, as measured here: npx tsx scripts/design-lab/measure.ts
// Paint: a phone 390 wide, 1.6 Mbit/s, 150 ms, processor 4 times slower. Frames: 1440 wide, processor 4 times slower.
// There is no graphics card in a container: WebGL is drawn by the processor, so for paper and line the time of the page's
// own script in a frame says more than the frame rate.
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { DIRECTIONS, startLab } from "./serve.js";

const { server, url } = await startLab(0);
const gl = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
for (const d of DIRECTIONS) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: gl });
  let raw = 0, zip = 0; for (const s of d.scripts) { const b = Buffer.from(await (await fetch(`${url}/${d.name}/${s}`)).arrayBuffer()); raw += b.length; zip += gzipSync(b).length; }
  const paints: number[] = [], shifts: number[] = [];
  for (let i = 0; i < 3; i++) {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), p = await c.newPage(), cdp = await c.newCDPSession(p);
    await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 7.5e5 / 8 }); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await p.addInitScript(() => { const w = window as unknown as { lcp: number; cls: number }; w.lcp = w.cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) w.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) w.cls += (e as unknown as { value: number }).value; }).observe({ type: "layout-shift", buffered: true }); });
    await p.goto(`${url}/${d.name}?gl=soft`); await p.waitForTimeout(3000);
    const r = await p.evaluate(() => { const w = window as unknown as { lcp: number; cls: number }; return [w.lcp, w.cls]; }); paints.push(r[0]!); shifts.push(r[1]!); await c.close();
  }
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await p.addInitScript("globalThis.__name = (f) => f"); const cdp = await p.context().newCDPSession(p); await p.goto(`${url}/${d.name}?gl=soft`); await p.waitForTimeout(2500);
  await cdp.send("Performance.enable"); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const cost = async () => { const m = (await cdp.send("Performance.getMetrics")).metrics; return m.find((x) => x.name === "ScriptDuration")!.value; };
  const a = await cost(), gaps = await p.evaluate(() => new Promise<number[]>((ok) => { const g: number[] = []; let last = 0; const f = (t: number) => { if (last) g.push(t - last); last = t; if (g.length < 1 || g.reduce((x, y) => x + y, 0) < 5000) requestAnimationFrame(f); else ok(g); }; requestAnimationFrame(f); })), b = await cost(); gaps.sort((x, y) => x - y);
  const mid = (v: number[]) => [...v].sort((x, y) => x - y)[v.length >> 1]!;
  console.log(d.name.padEnd(6), `script ${(raw / 1000).toFixed(0)} kB (${(zip / 1000).toFixed(0)} kB sent)`, `largest paint ${mid(paints).toFixed(0)} ms`, `shift ${Math.max(...shifts).toFixed(3)}`, `frames ${(1000 * gaps.length / gaps.reduce((x, y) => x + y, 0)).toFixed(0)}/s, slowest of 20: ${gaps[Math.floor(gaps.length * .95)]!.toFixed(0)} ms`, `script in a frame ${(1000 * (b - a) / gaps.length).toFixed(1)} ms`);
  await browser.close();
}
server.close();
