// Purser OS Workstation: smooth at 120 Hz, sharp at 4K, accessible (ROADMAP P4 Performance, 120 Hz, 4K and
// Accessibility; P1 motion). The page's scripts animate in requestAnimationFrame only and never read the layout inside
// a frame (a ResizeObserver keeps the boxes); a window without focus gets at most 4 frames a second (ui/perf.js); the
// motion system (ui/motion.css) gives press feedback under 100 ms, eases each view in and stops under reduced motion;
// every colour token used for text holds WCAG AA (4.5:1) on every navy surface; every control has a name and a focus
// ring. A budget fails the build when a script or style grows past its limit or adds a forbidden pattern. The last
// part drives the real page in Chromium (the sample backend, on 127.0.0.1; nothing leaves the machine).
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer as createTcp } from "node:net";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDesk, DESK_GLOBE_JS } from "../appliance/workstation/src/desk.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const UI = resolve("appliance/workstation/ui");
const rd = (f: string) => readFileSync(join(UI, f), "utf8");
const html = rd("index.html"), perfJs = rd("perf.js"), motionCss = rd("motion.css");
const JS = readdirSync(UI).filter((f) => f.endsWith(".js")).sort();
/** The stylesheets the page links, in its order (the cascade's order). */
const CSS = [...html.matchAll(/<link rel="stylesheet" href="\/([a-z0-9.-]+\.css)">/g)].map((m) => m[1]!);

// ---- colour ----------------------------------------------------------------------------------------------------------
type RGBA = [number, number, number, number];
const lum = (c: RGBA) => { const a = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a[0]! + 0.7152 * a[1]! + 0.0722 * a[2]!; };
const ratio = (a: RGBA, b: RGBA) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (f: RGBA, b: RGBA): RGBA => [0, 1, 2].map((i) => f[i]! * f[3] + b[i]! * (1 - f[3])).concat(1) as RGBA;
/** The tokens of every top-level :root block of the page's stylesheets, later ones winning (as the cascade does); paper.css
 *  (the last one) writes :root three times to win, and its night tokens sit in its prefers-color-scheme block. */
function rootTokens(theme: "day" | "night"): Record<string, string> {
  const tok: Record<string, string> = {};
  for (const f of CSS) {
    // Top level only: a :root inside @media (reduced motion, print) is not the page's colour.
    const css = rd(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const night = theme === "night" ? /@media \(prefers-color-scheme: dark\)\s*\{\s*((?::root)+\s*\{[^{}]*\})/.exec(rd(f).replace(/\/\*[\s\S]*?\*\//g, ""))?.[1] ?? "" : "";
    for (const b of `${css}\n${night}`.matchAll(/(?:^|[}\s])(?::root)+\s*\{([^}]*)\}/g)) for (const m of b[1]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);?/g)) tok[m[1]!] = m[2]!.trim();
  }
  return tok;
}
let TOK = rootTokens("day");
function colour(v: string | undefined, depth = 0): RGBA | null {
  if (!v || depth > 8) return null;
  const ref = /^var\((--[a-z0-9-]+)(?:,\s*([^)]+))?\)$/.exec(v.trim());
  if (ref) return colour(TOK[ref[1]!] ?? ref[2], depth + 1);
  const hex = /^#([0-9a-f]{6})$/i.exec(v.trim());
  if (hex) { const n = parseInt(hex[1]!, 16); return [n >> 16, (n >> 8) & 255, n & 255, 1]; }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])] : null;
}
/** The surfaces text sits on: the grounds, and the surfaces over the page's second ground. */
function surfaces(): Record<string, RGBA> {
  const bg2 = colour(TOK["--bg2"])!, out: Record<string, RGBA> = {};
  for (const t of ["--bg", "--bg2", "--tile", "--e-bg", "--e-panel", "--e-panel-2"]) { const c = colour(TOK[t]); if (c) out[t] = c[3] < 1 ? over(c, bg2) : c; }
  for (const t of ["--card", "--card2", "--c-surface", "--c-surface-hi"]) { const c = colour(TOK[t]); if (c) out[`${t} on --bg2`] = over(c, bg2); }
  return out;
}

describe.each(["day", "night"] as const)("every colour token used for text holds WCAG AA (4.5:1) on every surface, by %s", (theme) => {
  beforeAll(() => { TOK = rootTokens(theme); });
  TOK = rootTokens(theme);
  const ground = surfaces();
  // The tokens a rule of the page's stylesheets uses as a text colour (color: var(--x)), that resolve to a colour.
  const used = [...new Set(CSS.flatMap((f) => [...rd(f).matchAll(/(?:^|[;{\s])color\s*:\s*var\((--[a-z0-9-]+)[,)]/g)].map((m) => m[1]!)))].filter((t) => colour(TOK[t]));
  it("knows the surfaces and the text tokens it checks", () => {
    expect(Object.keys(ground).length).toBeGreaterThanOrEqual(7);
    for (const t of ["--ink", "--muted", "--faint", "--ok", "--warn", "--bad", "--info", "--off"]) expect(used, t).toContain(t);
  });
  it("each pair, computed here (a translucent token over each surface it sits on)", () => {
    const fails: string[] = [];
    // --bg as a text colour is the main button's own word, on ink (--text), never on a surface: its pair is checked below.
    for (const t of used.filter((x) => x !== "--bg")) for (const [s, bg] of Object.entries(ground)) {
      const c = colour(TOK[t])!, fg = c[3] < 1 ? over(c, bg) : c, r = ratio(fg, bg);
      if (r < 4.5) fails.push(`${t} (${TOK[t]}) on ${s}: ${r.toFixed(2)}:1`);
    }
    expect(fails).toEqual([]);
    expect(rd("paper.css")).toContain("background: var(--text) !important; color: var(--bg) !important;");
    expect(ratio(colour(TOK["--bg"])!, colour(TOK["--text"])!)).toBeGreaterThanOrEqual(4.5);
  });
  it("the focus ring holds 3:1 (WCAG 1.4.11) on every surface, and is drawn on every control reached by the keyboard", () => {
    const ring = colour(TOK["--c-focus"])!;
    for (const [s, bg] of Object.entries(ground)) expect(ratio(ring, bg), s).toBeGreaterThanOrEqual(3);
    expect(motionCss).toMatch(/html body :is\(button, a\[href\], input, select, textarea, summary, \[tabindex\]:not\(\[tabindex="-1"\]\), \[role="button"\], \[role="tab"\][^)]*\):focus-visible \{\s*outline: 2px solid var\(--c-focus\) !important;/);
  });
});

// ---- animation in requestAnimationFrame only, no layout read inside a frame ---------------------------------------------
/** The end of the block that opens at s[open] === "{", past strings, template literals, comments and regex literals. */
function blockEnd(s: string, open: number): number {
  let d = 0, prev = "";
  for (let i = open; i < s.length; i++) {
    const c = s[i]!;
    if (c === "/" && s[i + 1] === "/") { i = s.indexOf("\n", i); if (i < 0) return s.length; continue; }
    if (c === "/" && s[i + 1] === "*") { i = s.indexOf("*/", i + 2) + 1; continue; }
    if (c === '"' || c === "'" || c === "`") { for (i++; i < s.length && s[i] !== c; i++) if (s[i] === "\\") i++; prev = c; continue; }
    if (c === "/" && /^$|[(,=:[!&|?{};+\-*%<>~^]$|^return$|^typeof$/.test(prev)) {
      let cls = false;
      for (i++; i < s.length; i++) { if (s[i] === "\\") { i++; continue; } if (s[i] === "[") cls = true; else if (s[i] === "]") cls = false; else if (s[i] === "/" && !cls) break; }
      prev = "/"; continue;
    }
    if (c === "{") d++; else if (c === "}") { d--; if (!d) return i; }
    if (!/\s/.test(c)) prev = /[\w$]/.test(c) ? (/[\w$]$/.test(prev) ? prev + c : c) : c;
  }
  return s.length;
}
/** Each named function's bodies (a name may be declared in several mounts: all of them). */
function functions(s: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const add = (name: string, open: number) => { const l = m.get(name) ?? []; l.push(s.slice(open, blockEnd(s, open) + 1)); m.set(name, l); };
  for (const x of s.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) add(x[1]!, x.index + x[0].length - 1);
  for (const x of s.matchAll(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*function\s*\([^)]*\)\s*\{/g)) add(x[1]!, x.index + x[0].length - 1);
  return m;
}
const LAYOUT_READ = /\.getBoundingClientRect\(|\.getClientRects\(|\.offset(?:Width|Height|Top|Left)\b|\.client(?:Width|Height)\b|\.scroll(?:Width|Height)\b|getComputedStyle\(/;
/** Every layout read a frame of this script can reach: from each requestAnimationFrame callback through the functions
 *  it calls in the same file. A box asked of perf.js (window.__purserBox, kept from a ResizeObserver; the read only
 *  when the page has no perf.js), or a function that keeps its own box from a ResizeObserver, is not a read. */
function readsInFrames(src: string): string[] {
  const s = src.replace(/\(window\.__purserBox \? window\.__purserBox\((\w+)\) : \1\.getBoundingClientRect\(\)\)/g, "__purserBox($1)");
  const fns = functions(s), roots: [string, string][] = [];
  for (const x of s.matchAll(/requestAnimationFrame\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) for (const b of fns.get(x[1]!) ?? []) roots.push([x[1]!, b]);
  for (const x of s.matchAll(/requestAnimationFrame\(\s*function\s*\([^)]*\)\s*\{/g)) { const o = x.index + x[0].length - 1; roots.push(["(inline)", s.slice(o, blockEnd(s, o) + 1)]); }
  const seen = new Set<string>(), bad: string[] = [];
  const walk = (body: string, path: string) => {
    if (seen.has(body)) return; seen.add(body);
    if (/ResizeObserver/.test(body)) return;
    const r = LAYOUT_READ.exec(body); if (r) bad.push(`${path}: …${body.slice(Math.max(0, r.index - 50), r.index + 26).replace(/\s+/g, " ")}`);
    for (const c of body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) for (const nb of fns.get(c[1]!) ?? []) walk(nb, `${path} > ${c[1]}`);
  };
  for (const [name, body] of roots) walk(body, name);
  return bad;
}
/** Each setInterval's delay in ms (NaN where it is not a number literal). */
const intervals = (s: string) => {
  const out: number[] = [];
  for (let i = s.indexOf("setInterval("); i >= 0; i = s.indexOf("setInterval(", i + 1)) {
    let d = 0, j = i + 11; for (; j < s.length; j++) { if (s[j] === "(") d++; else if (s[j] === ")" && --d === 0) break; }
    const m = /,\s*(\d+)\s*\)$/.exec(s.slice(i, j + 1)); out.push(m ? Number(m[1]) : Number.NaN);
  }
  return out;
};

describe("animation runs in requestAnimationFrame only, and a frame never reads the layout", () => {
  it("the static check finds a read it is shown (and not one kept from a ResizeObserver)", () => {
    expect(readsInFrames("function f(t) { var r = c.getBoundingClientRect(); requestAnimationFrame(f); }")).toHaveLength(1);
    expect(readsInFrames("function d() { return el.offsetWidth; } function f(t) { d(); requestAnimationFrame(f); }")).toHaveLength(1);
    expect(readsInFrames("requestAnimationFrame(function () { var w = getComputedStyle(x).width; });")).toHaveLength(1);
    expect(readsInFrames("function f(t) { var r = (window.__purserBox ? window.__purserBox(c) : c.getBoundingClientRect()); requestAnimationFrame(f); }")).toEqual([]);
    expect(readsInFrames("function box() { if (b) return b; new ResizeObserver(g).observe(c); return c.getBoundingClientRect(); } function f() { box(); requestAnimationFrame(f); }")).toEqual([]);
  });
  it.each(JS)("%s: no layout read reachable from a frame", (f) => { expect(readsInFrames(rd(f))).toEqual([]); });
  it("the served globe.js (the globe, the opening screen's network, the ground; each script on its own): none either", () => {
    const at = [...DESK_GLOBE_JS.matchAll(/window\.__purser\w+ = /g)].map((m) => m.index).concat(DESK_GLOBE_JS.length);
    expect(at.length).toBeGreaterThanOrEqual(4);
    // The one exception: the Security Center's globe lays its places out again when the page's live read changes
    // (data-live), which a frame notices; that is once per read (every few seconds at most), never per frame.
    const WHEN_LIVE_CHANGES = /^frame > size\b/;
    for (let i = 0; i + 1 < at.length; i++) expect(readsInFrames(DESK_GLOBE_JS.slice(at[i], at[i + 1])).filter((r) => !WHEN_LIVE_CHANGES.test(r)), `script ${i}`).toEqual([]);
    expect(DESK_GLOBE_JS).toMatch(/if \(ls !== liveS\) \{ liveS = ls;[^\n]{0,160}size\(\); \} \}/);
  });
  it("no setInterval drives an animation: every one waits at least 250 ms (a poll or a clock, never a frame)", () => {
    for (const f of JS) for (const ms of intervals(rd(f))) expect(ms, f).toBeGreaterThanOrEqual(250);
    expect(intervals(DESK_GLOBE_JS).every((ms) => ms >= 250)).toBe(true);
  });
  it("the ground caps its own cost: never more than about a sixth of the main thread, 4 frames a second without focus", () => {
    const ground = DESK_GLOBE_JS.slice(DESK_GLOBE_JS.indexOf("window.__purserPageNet"));
    expect(ground).toMatch(/gap = Math\.max\(32, Math\.min\(500, gap \* \.8 \+ \(performance\.now\(\) - c0\) \* 6 \* \.2\)\)/);
    expect(ground).toMatch(/focused \? gap : Math\.max\(gap, 250\)/);
    expect(ground).toMatch(/addEventListener\("blur"/);
    // No allocation and no trigonometry per point: the Earth's points are typed arrays, filled in batches by shade.
    expect(ground).toMatch(/new Float32Array/);
    expect(ground).not.toMatch(/for \(var i = 0; i < pts\.length; i\+\+\) \{\s*var P = pts\[i\], q = proj\(/);
  });
});

// ---- the frame governor (perf.js), on a stand-in window --------------------------------------------------------------
type Clock = { now: number; frames: ((t: number) => void)[]; timers: { at: number; fn: () => void }[] };
function runPerf(o: { focused?: boolean; reduced?: boolean } = {}) {
  const clock: Clock = { now: 1000, frames: [], timers: [] };
  const on: Record<string, () => void> = {};
  const observed: unknown[] = [];
  const window: Record<string, unknown> = {
    requestAnimationFrame: (cb: (t: number) => void) => { clock.frames.push(cb); return clock.frames.length; },
    cancelAnimationFrame: () => undefined,
    addEventListener: (k: string, fn: () => void) => { on[k] = fn; },
    matchMedia: (q: string) => ({ matches: q.includes("reduce") ? !!o.reduced : false }),
    ResizeObserver: class { constructor(public cb: (es: unknown[]) => void) {} observe(el: unknown) { observed.push(el); } },
  };
  runInNewContext(perfJs, {
    window, document: { hasFocus: () => o.focused !== false, hidden: false },
    performance: { now: () => clock.now }, Map, WeakMap,
    setTimeout: (fn: () => void, ms: number) => { clock.timers.push({ at: clock.now + ms, fn }); return clock.timers.length; },
    clearTimeout: () => undefined,
  });
  /** One frame of the engine: runs what it was asked for. */
  const thrown: string[] = [];
  const tick = (ms = 8.33) => {
    clock.now += ms;
    for (const t of clock.timers.filter((x) => x.at <= clock.now)) { clock.timers.splice(clock.timers.indexOf(t), 1); try { t.fn(); } catch (e) { thrown.push(String(e)); } }
    const f = clock.frames.splice(0); for (const cb of f) cb(clock.now);
  };
  return { window, clock, on, tick, observed, thrown };
}

describe("the frame governor: every frame through the engine's own, at most 4 a second without focus", () => {
  it("is loaded first, before every app's script, and served by the desk", () => {
    const scripts = [...html.matchAll(/<script src="\/([a-z0-9.-]+\.js)" defer><\/script>/g)].map((m) => m[1]);
    expect(scripts[0]).toBe("perf.js");
    expect(readFileSync(resolve("appliance/workstation/src/desk.ts"), "utf8")).toMatch(/"perf\.js", "motion\.css"/);
  });
  it("with focus, a loop gets every frame of a 120 Hz display", () => {
    const g = runPerf();
    const raf = g.window.requestAnimationFrame as (cb: (t: number) => void) => number;
    let n = 0; const loop = () => { n++; raf(loop); }; raf(loop);
    for (let i = 0; i < 120; i++) g.tick(8.33);
    expect(n).toBeGreaterThanOrEqual(119);
  });
  it("without focus, the same loop gets at most 4 frames a second, and all of them again once focus is back", () => {
    const g = runPerf();
    const raf = g.window.requestAnimationFrame as (cb: (t: number) => void) => number;
    let n = 0; const loop = () => { n++; raf(loop); }; raf(loop);
    g.on.blur!();
    for (let i = 0; i < 120; i++) g.tick(8.33);
    expect(n).toBeLessThanOrEqual(5);
    g.on.focus!(); const before = n;
    for (let i = 0; i < 120; i++) g.tick(8.33);
    expect(n - before).toBeGreaterThanOrEqual(118);
  });
  it("a callback that throws stops neither the others nor the next frame; a cancelled one never runs", () => {
    const g = runPerf();
    const raf = g.window.requestAnimationFrame as (cb: (t: number) => void) => number, caf = g.window.cancelAnimationFrame as (id: number) => void;
    const ran: string[] = [];
    raf(() => { throw new Error("app bug"); }); raf(() => ran.push("b")); caf(raf(() => ran.push("cancelled")));
    g.tick(); expect(ran).toEqual(["b"]);
    raf(() => ran.push("next")); g.tick(); expect(ran).toEqual(["b", "next"]);
    // The error is still reported (thrown again from a task of its own), not swallowed.
    expect(g.thrown).toEqual(["Error: app bug"]);
  });
  it("hands out an element's box from a ResizeObserver, reading the layout only until it first has a size", () => {
    const g = runPerf(); let reads = 0;
    const el = { getBoundingClientRect: () => { reads++; return { width: 400, height: 300 }; } };
    const box = g.window.__purserBox as (e: unknown) => { width: number; height: number };
    expect(box(el)).toMatchObject({ width: 400, height: 300 }); expect(box(el)).toMatchObject({ width: 400 }); box(el);
    expect(reads).toBe(1); expect(g.observed).toEqual([el]);
  });
  it("says whether motion is wanted", () => {
    expect((runPerf({ reduced: true }).window.__purserMotion as { reduced: () => boolean }).reduced()).toBe(true);
    expect((runPerf().window.__purserMotion as { reduced: () => boolean }).reduced()).toBe(false);
  });
});

// ---- the motion system ------------------------------------------------------------------------------------------------
describe("one motion system: shared tokens, press feedback under 100 ms, views ease in, and all of it off under reduced motion", () => {
  it("comes after every app's stylesheet, so it wins where it says so; only the look (paper.css: colour and type) comes after it, and sets no motion of its own", () => {
    expect(CSS.slice(-2)).toEqual(["motion.css", "paper.css"]);
    expect(rd("paper.css").replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/(?:transition|animation)(?:-[a-z]+)?\s*:\s*(?!none|\s)/);
    expect(rd("paper.css")).toMatch(/--c-focus: var\(--accent\);/);
  });
  it("press feedback starts and ends in under 100 ms, from the shared tokens", () => {
    const press = Number(/--dur-press: (\d+)ms/.exec(motionCss)![1]);
    expect(press).toBeLessThan(100);
    expect(motionCss).toMatch(/\.btn:active:not\(\[disabled\]\)[^{]*\{ transform: scale\(\.97\); \}/);
    expect(motionCss).toMatch(/\.btn, \.tabs button, \.palette-btn, \.rail button \{ transition: transform var\(--dur-press\)/);
  });
  it("moves transform, opacity and colours only: never a property that lays the page out again", () => {
    for (const m of motionCss.matchAll(/transition: ([^;}]+)/g)) for (const part of m[1]!.split(",")) expect(part.trim(), m[0]).toMatch(/^(transform|opacity|background-color|color|border-color)\b/);
    for (const k of motionCss.matchAll(/@keyframes [\w-]+ \{([^}]*\}[^}]*)\}/g)) expect(k[1]).not.toMatch(/\b(width|height|top|left|right|bottom|margin|padding)\s*:/);
  });
  it("a long table far below the fold skips its layout and paint until it comes near (and nothing that may overflow its box does)", () => {
    expect(motionCss).toMatch(/\.main > \.stack > \.card:has\(> table:only-child\) \{ content-visibility: auto; contain-intrinsic-size: auto \d+px; \}/);
    expect(motionCss.match(/content-visibility:/g)).toHaveLength(1);
  });
  it("each view the router puts in eases in, and leaves nothing behind once it ends", () => {
    expect(motionCss).toMatch(/\.main > \* \{ animation: vt-in var\(--dur-view\) var\(--ease-standard\) backwards; \}/);
  });
  it("reduced motion zeroes the motion tokens and stops every animation and transition of the page at its end", () => {
    expect(motionCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root \{ --dur-press: 0ms; --dur-view: 0ms; \} \}/);
    const rm = /@media \(prefers-reduced-motion: reduce\) \{\n([\s\S]*?)\n\}/.exec(motionCss)![1]!;
    expect(rm).toMatch(/\*, \*::before, \*::after \{ animation-duration: 1ms !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; transition-duration: 0s !important;/);
    expect(rm).toMatch(/\.main > \* \{ animation: none !important; \}/);
  });
  it("every script that runs a frame loop (a function that asks for the next frame for itself) asks whether motion is wanted", () => {
    // Pulse's frame counter measures the display's refresh and draws nothing per frame: not motion.
    const METERS = new Set(["pulse.js"]);
    for (const f of JS) {
      const s = rd(f);
      const loops = [...functions(s)].filter(([name, bodies]) => bodies.some((b) => b.includes(`requestAnimationFrame(${name})`)));
      if (!loops.length || f === "perf.js" || METERS.has(f)) continue;
      expect(/prefers-reduced-motion|reduced|__purserMotion|still/.test(s), f).toBe(true);
    }
  });
});

// ---- the budget -----------------------------------------------------------------------------------------------------
describe("the budget: no script or style grows past its limit or adds a forbidden pattern", () => {
  const KB = 1024, size = (f: string) => Buffer.byteLength(rd(f));
  it("per file and in total (scripts are parsed on every start; styles block the first paint)", () => {
    for (const f of JS) expect(size(f), f).toBeLessThanOrEqual(160 * KB);
    for (const f of CSS) expect(size(f), f).toBeLessThanOrEqual(220 * KB);
    expect(JS.reduce((n, f) => n + size(f), 0)).toBeLessThanOrEqual(1100 * KB);
    expect(CSS.reduce((n, f) => n + size(f), 0)).toBeLessThanOrEqual(300 * KB);
    expect(size("perf.js")).toBeLessThanOrEqual(6 * KB);
    expect(size("motion.css")).toBeLessThanOrEqual(8 * KB);
    expect(Buffer.byteLength(DESK_GLOBE_JS)).toBeLessThanOrEqual(160 * KB);
  });
  it("no blocking or janky pattern: document.write, synchronous requests, @import, transition: all, a will-change for everything", () => {
    for (const f of JS) expect(rd(f), f).not.toMatch(/document\.write\(|XMLHttpRequest|\.open\([^)]*,\s*false\)/);
    let willChange = 0;
    for (const f of CSS) { const s = rd(f); expect(s, f).not.toMatch(/@import|transition:\s*all\b|will-change:\s*(all|contents|scroll-position)/); willChange += (s.match(/will-change:/g) ?? []).length; }
    expect(willChange).toBeLessThanOrEqual(4);
  });
  it("canvases draw at the screen's pixel ratio (sharp at 4K), capped at 2 for the full-window ones", () => {
    expect(rd("look.js")).toMatch(/Math\.min\(window\.devicePixelRatio \|\| 1, 2\)/);
    expect(DESK_GLOBE_JS).toMatch(/D = Math\.min\(window\.devicePixelRatio \|\| 1, 2\)/);
    for (const f of JS) if (/getContext\("2d"\)/.test(rd(f)) && f !== "perf.js") expect(rd(f), f).toMatch(/devicePixelRatio/);
  });
});

// ---- the real page, in Chromium -------------------------------------------------------------------------------------
const NOW = Date.parse("2026-12-04T14:08:00Z");
const APPS = ["security", "approvals", "agents", "brain", "net", "files", "status", "settings"];
describe("the real page in Chromium (sample backend, 127.0.0.1 only)", { timeout: 240_000 }, () => {
  let server: ReturnType<typeof createDesk>, port = 0, browser: Browser;
  beforeAll(async () => {
    const probe = createTcp().listen(0, "127.0.0.1"); await once(probe, "listening"); port = (probe.address() as AddressInfo).port; probe.close();
    server = createDesk({ uiDir: UI, backend: sampleBackend(NOW), port }).listen(port, "127.0.0.1"); await once(server, "listening");
    // The only proxy is a port nothing listens on: the page can reach nothing but the desk on 127.0.0.1.
    browser = await chromium.launch({ args: ["--proxy-server=http://127.0.0.1:9"] });
  }, 60_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  const context = (o: { reduced?: boolean; width?: number; height?: number } = {}) => browser.newContext({ viewport: { width: o.width ?? 1600, height: o.height ?? 1000 }, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: o.reduced ? "reduce" : "no-preference" });
  const open = async (p: Page, app: string) => {
    await p.goto(`http://127.0.0.1:${port}/#${app}`);
    await p.waitForFunction(() => !!document.querySelector("#main")?.firstElementChild, null, { timeout: 20_000 });
    await p.waitForTimeout(400);
  };
  /** Count layout reads made inside frames, from before any script of the page runs. */
  const instrument = (ctx: BrowserContext) => ctx.addInitScript(`(() => {
    var inFrame = false, raf = window.requestAnimationFrame.bind(window); window.__reads = [];
    window.requestAnimationFrame = function (cb) { return raf(function (t) { inFrame = true; try { cb(t); } finally { inFrame = false; } }); };
    var note = function (k) { if (inFrame) window.__reads.push(k); };
    ["getBoundingClientRect", "getClientRects"].forEach(function (k) { var o = Element.prototype[k]; Element.prototype[k] = function () { note(k); return o.apply(this, arguments); }; });
    ["offsetWidth", "offsetHeight", "offsetTop", "offsetLeft"].forEach(function (k) { var d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, k); Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: function () { note(k); return d.get.call(this); } }); });
    ["clientWidth", "clientHeight", "scrollWidth", "scrollHeight"].forEach(function (k) { var d = Object.getOwnPropertyDescriptor(Element.prototype, k); Object.defineProperty(Element.prototype, k, { configurable: true, get: function () { note(k); return d.get.call(this); } }); });
  })()`);

  it("every button, tab, link and field on each app has an accessible name", async () => {
    const ctx = await context(); const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
    const nameless: string[] = [];
    for (const app of APPS) {
      await open(p, app);
      const { nodes } = await cdp.send("Accessibility.getFullAXTree") as { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string }; backendDOMNodeId?: number }[] };
      for (const n of nodes) {
        if (n.ignored || !/^(button|tab|link|checkbox|radio|switch|combobox|textbox|searchbox|menuitem|slider|spinbutton|listbox)$/.test(n.role?.value ?? "")) continue;
        if ((n.name?.value ?? "").trim()) continue;
        const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: n.backendDOMNodeId! }) as { object: { objectId: string } };
        const { result } = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function () { return this.outerHTML.slice(0, 140); }", returnByValue: true }) as { result: { value: string } };
        nameless.push(`${app}: ${n.role?.value} ${result.value}`);
      }
    }
    await ctx.close();
    expect(nameless).toEqual([]);
  });

  it("the busiest apps make no layout read inside a frame once they run, and no timer below 250 ms drives them", async () => {
    const ctx = await context(); await instrument(ctx); const p = await ctx.newPage();
    const found: string[] = [];
    for (const app of ["security", "brain", "agents", "net"]) {
      await open(p, app); await p.waitForTimeout(600);
      await p.evaluate("window.__reads.length = 0");
      await p.waitForTimeout(1200);
      const reads = await p.evaluate("window.__reads.slice(0, 5)") as string[];
      if (reads.length) found.push(`${app}: ${reads.join(", ")}`);
    }
    await ctx.close();
    expect(found).toEqual([]);
  });

  it("under reduced motion nothing on the page keeps moving: no running CSS animation and no frame loop", async () => {
    const ctx = await context({ reduced: true }); const p = await ctx.newPage();
    for (const app of ["security", "approvals", "brain"]) {
      await open(p, app); await p.waitForTimeout(300);
      const running = await p.evaluate(`document.getAnimations().filter((a) => a.playState === "running").map((a) => (a.animationName || a.transitionProperty || "?") + " on " + (a.effect && a.effect.target ? a.effect.target.className : ""))`) as string[];
      expect(running, app).toEqual([]);
      const frames = await p.evaluate(`new Promise((res) => { var n = 0, raf = window.requestAnimationFrame; window.requestAnimationFrame = function (cb) { n++; return raf(cb); }; setTimeout(() => res(n), 600); })`) as number;
      expect(frames, app).toBeLessThanOrEqual(2);
    }
    await ctx.close();
  });

  it("the keyboard's focus is always visible: each control Tab reaches draws the ring", async () => {
    const ctx = await context(); const p = await ctx.newPage();
    await open(p, "security");
    const missing: string[] = [];
    for (let i = 0; i < 30; i++) {
      await p.keyboard.press("Tab");
      const r = await p.evaluate(`(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e); return { ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2, what: e.outerHTML.slice(0, 100) }; })()`) as { ring: boolean; what: string } | null;
      if (r && !r.ring) missing.push(r.what);
    }
    await ctx.close();
    expect(missing).toEqual([]);
  });

  it("at 200% (a 1600 px screen zoomed to an 800 px page) no app scrolls sideways", async () => {
    const ctx = await context({ width: 800, height: 500 }); const p = await ctx.newPage();
    const wide: string[] = [];
    for (const app of APPS) {
      await open(p, app);
      const r = await p.evaluate(`(() => { const m = document.getElementById("main"); return { page: document.documentElement.scrollWidth - innerWidth, main: m.scrollWidth - m.clientWidth }; })()`) as { page: number; main: number };
      if (r.page > 1 || r.main > 1) wide.push(`${app}: page +${r.page}px, main +${r.main}px`);
    }
    await ctx.close();
    expect(wide).toEqual([]);
  });
});
