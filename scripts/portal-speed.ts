// How fast Purser Cloud's portal is, measured in Chromium on this machine (docs/portal-speed.md holds the numbers and how they
// were taken). No network, test data only.
//   npx tsx scripts/portal-speed.ts [out.json] [phone|laptop|all] [first|visits|list|memory|all]
// Two machines: a slow phone (6x CPU, 1.6 Mbit/s down, 150 ms a round trip, 390 px) and an old office laptop (2x CPU,
// 10 Mbit/s, 40 ms, 1366 px). For each: a first visit and a second one (the browser's cache as the page left it), the time
// from a click on each menu item to its screen, a list of 1,000 invoices, and the memory after 30 minutes of use (the page's
// and the cloud's clocks moved on, a screen a minute). Three runs, the median (RUNS=n for another number).
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { CDPSession, Page } from "playwright";
import { portalWorld, type PortalSession, type PortalWorld } from "../test/browser/support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const MACHINES = {
  phone: { cpu: 6, down: 1_600_000 / 8, up: 750_000 / 8, latency: 150, viewport: { width: 390, height: 844 }, mobile: true },
  laptop: { cpu: 2, down: 10_000_000 / 8, up: 5_000_000 / 8, latency: 40, viewport: { width: 1366, height: 768 }, mobile: false },
} as const;
type Machine = keyof typeof MACHINES;
const MENU = ["invoices", "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "security", "register", "pq", "records", "connections", "settings", "overview"];
const OWNER_MENU = ["invoices", "suppliers", "books", "agents", "passports", "security", "register", "pq", "records", "connections", "pilot", "sandbox", "onboarding", "exit", "settings", "company", "overview"];
const RUNS = Number(process.env.RUNS ?? 3);
const median = (xs: number[]) => Math.round(xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]!);

/** In the page before its own scripts: paints, long tasks, and when the first screen stands (a heading, no skeleton). */
const PROBE = `(() => { const m = window.__m = { fcp: 0, lcp: 0, long: 0, longest: 0, tasks: 0, usable: 0 };
new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') m.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
new PerformanceObserver((l) => { for (const e of l.getEntries()) m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
new PerformanceObserver((l) => { for (const e of l.getEntries()) { m.tasks++; m.long += e.duration; m.longest = Math.max(m.longest, e.duration); } }).observe({ type: 'longtask', buffered: true });
window.__stands = () => { const v = document.getElementById('view'); return !!(v && !v.querySelector('.skel') && v.querySelector('h1,h2') && document.querySelector('#tabs a[aria-current]')); };
const look = () => { if (window.__stands()) m.usable = performance.now(); else requestAnimationFrame(look); }; requestAnimationFrame(look); })()`;

/** A cloud that has answered the page once: a Worker just started takes longer over its first (docs/portal-speed.md). */
async function warm(o: { invoices?: number } = {}): Promise<PortalWorld> { const w = await portalWorld(o); await (await fetch(w.origin)).text(); return w; }
async function open(w: PortalWorld, m: Machine, s: PortalSession): Promise<{ page: Page; cdp: CDPSession; tab(): Promise<Page>; close(): Promise<void> }> {
  const k = MACHINES[m], browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  // Without the app's service worker: it fetches in a process of its own, which the speed set for the page does not reach.
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: k.viewport, isMobile: k.mobile, hasTouch: k.mobile });
  // The page's clock starts where the cloud's stands. A string, so nothing of the bundler's is in it.
  await ctx.addInitScript({ content: `window.__name = (f) => f; (() => { const real = Date, off = ${w.cloud.clock.now.getTime()} - real.now(); window.__ahead = 0; const at = () => real.now() + off + window.__ahead;
window.Date = class extends real { constructor(...a) { if (a.length) super(...a); else super(at()); } static now() { return at(); } };
})();\n${PROBE}` });
  await ctx.addInitScript((v) => { if (window.top === window && !sessionStorage.getItem("purser.cloud.session")) sessionStorage.setItem("purser.cloud.session", v); }, JSON.stringify(s));
  const slowPage = async () => {
    const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: k.latency, downloadThroughput: k.down, uploadThroughput: k.up });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: k.cpu });
    return { page, cdp };
  };
  const { page, cdp } = await slowPage();
  return { page, cdp, tab: async () => { await page.close(); return (await slowPage()).page; }, close: async () => { await browser.close(); } };
}
const stands = (page: Page) => page.waitForFunction(() => (window as unknown as { __stands(): boolean }).__stands(), undefined, { timeout: 90_000, polling: "raf" });
/** Until the page asked nothing for 400 ms (its polls aside, at most 4 s). */
const quiet = async (w: PortalWorld, page: Page) => { for (let i = 0, n = -1; i < 10 && n !== w.asked.length; i++) { n = w.asked.length; await page.waitForTimeout(400); } };

async function visit(w: PortalWorld, page: Page): Promise<Record<string, number>> {
  const from = w.asked.length;
  await page.goto(`${w.origin}/#/overview`, { waitUntil: "commit" });
  await stands(page); await quiet(w, page);
  const m = await page.evaluate(() => (window as unknown as { __m: Record<string, number> }).__m);
  const own = w.asked.slice(from), files = own.filter((r) => !r.path.startsWith("/v1/"));
  return { ...m, requests: own.length, wire: own.reduce((n, r) => n + r.wire, 0), page_wire: files.filter((r) => !/woff2|png|ico|svg/.test(r.path)).reduce((n, r) => n + r.wire, 0) };
}
/** The time from the click on a menu item to its screen. */
async function click(page: Page, tab: string): Promise<number> {
  return page.evaluate(async (tab) => {
    const v = document.getElementById("view")!, t0 = performance.now(), before = v.firstElementChild, a = document.querySelector<HTMLAnchorElement>(`#tabs a[data-tab="${tab}"]`)!;
    if (a) a.click(); else location.hash = `#/${tab}`;
    for (;;) {
      await new Promise((r) => requestAnimationFrame(r));
      if (v.firstElementChild !== before && (window as unknown as { __stands(): boolean }).__stands()) { await new Promise((r) => requestAnimationFrame(r)); return performance.now() - t0; }
      if (performance.now() - t0 > 15_000) return -1;
    }
  }, tab);
}

async function measure(m: Machine, menu: boolean): Promise<Record<string, unknown>> {
  const first: Record<string, number>[] = [], second: Record<string, number>[] = [], clicks: Record<string, number[]> = {}, again: Record<string, number[]> = {}, owner: Record<string, number[]> = {};
  for (let i = 0; i < RUNS; i++) {
    const w = await warm();
    const p = await open(w, m, w.guest);
    first.push(await visit(w, p.page));
    if (menu) for (const tab of MENU) { (clicks[tab] ??= []).push(await click(p.page, tab)); await quiet(w, p.page); }
    if (menu) for (const tab of MENU) { (again[tab] ??= []).push(await click(p.page, tab)); await quiet(w, p.page); }
    // The same browser, another tab: the cache as the first left it .
    second.push(await visit(w, await p.tab())); await p.close();
    if (!menu) { await w.close(); continue; }
    const o = await open(w, m, w.owner); await visit(w, o.page);
    for (const tab of OWNER_MENU) { (owner[tab] ??= []).push(await click(o.page, tab)); await quiet(w, o.page); }
    await o.close(); await w.close();
  }
  const mid = (xs: Record<string, number>[]) => Object.fromEntries(Object.keys(xs[0]!).map((k) => [k, median(xs.map((x) => x[k]!))]));
  const mids = (xs: Record<string, number[]>) => Object.fromEntries(Object.entries(xs).map(([k, v]) => [k, median(v)]));
  return { first_visit: mid(first), second_visit: mid(second), click_ms: mids(clicks), click_again_ms: mids(again), owner_click_ms: mids(owner) };
}

/** A company with 1,000 invoices: the list opened and read to its end, then one letter typed in its search. */
async function longList(m: Machine): Promise<Record<string, number>> {
  const w = await warm({ invoices: 1_000 }), p = await open(w, m, w.guest);
  await visit(w, p.page);
  const opened = await click(p.page, "invoices"); await quiet(w, p.page);
  const t0 = Date.now();
  for (let i = 0; i < 4; i++) { const n = i; await p.page.evaluate(() => { [...document.querySelectorAll<HTMLButtonElement>("#view .ilist > button.btn")].find((b) => !b.hidden)?.click(); }); await p.page.waitForFunction((n) => (document.querySelector("#view .ilist-tot .sub")?.textContent ?? "").replace(/\D/g, "").startsWith(String((n + 2) * 200)), n, { timeout: 60_000 }); }
  const all = Date.now() - t0;
  const r = await p.page.evaluate(async () => { const q = document.querySelector<HTMLInputElement>("#view input[type=search]")!, t = performance.now(); q.value = "z"; q.dispatchEvent(new Event("input", { bubbles: true })); void document.body.offsetHeight; const typed = performance.now() - t; q.value = ""; const u = performance.now(); q.dispatchEvent(new Event("input", { bubbles: true })); void document.body.offsetHeight; const cleared = performance.now() - u; while (document.querySelectorAll("#view .list a.row").length < 1_000) await new Promise((r) => requestAnimationFrame(r)); return { typed, cleared, last: performance.now() - u, nodes: document.querySelectorAll("#view *").length }; });
  await p.close(); await w.close();
  return { open_ms: Math.round(opened), read_all_ms: all, search_ms: Math.round(r.typed), clear_search_ms: Math.round(r.cleared), last_row_ms: Math.round(r.last), nodes: r.nodes };
}

/** 30 minutes of use, a screen a minute; the heap after a collection, and what the page asked while it was hidden. */
async function halfHour(m: Machine): Promise<Record<string, number>> {
  const w = await warm(), p = await open(w, m, w.owner);
  await p.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await visit(w, p.page);
  const heap = async () => { await p.cdp.send("HeapProfiler.collectGarbage"); return ((await p.cdp.send("Runtime.getHeapUsage")).usedSize / 1_048_576); };
  const start = await heap();
  for (let i = 0; i < 30; i++) { w.cloud.clock.now = new Date(w.cloud.clock.now.getTime() + 60_000); await p.page.evaluate(() => { (window as unknown as { __ahead: number }).__ahead += 60_000; }); await click(p.page, OWNER_MENU[i % OWNER_MENU.length]!); await p.page.waitForTimeout(150); }
  await quiet(w, p.page);
  const end = await heap(), nodes = (await p.cdp.send("Memory.getDOMCounters")) as { nodes: number; jsEventListeners: number };
  await p.close(); await w.close();
  return { heap_start_mb: Math.round(start * 10) / 10, heap_end_mb: Math.round(end * 10) / 10, dom_nodes: nodes.nodes, listeners: nodes.jsEventListeners };
}

const out = process.argv[2] ?? "", which = (process.argv[3] ?? "all") as Machine | "all", part = process.argv[4] ?? "all";
const result: Record<string, unknown> = {};
for (const m of Object.keys(MACHINES) as Machine[]) if (which === "all" || which === m) {
  result[m] = { ...(part === "all" || part === "visits" || part === "first" ? await measure(m, part !== "first") : {}), ...(part === "all" || part === "list" ? { list_1000: await longList(m) } : {}), ...(part === "all" || part === "memory" ? { after_30_minutes: await halfHour(m) } : {}) };
}
if (out) writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`); else console.log(JSON.stringify(result, null, 2));
process.exit(0);
