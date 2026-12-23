// A stage for Home's globe and the rules over it (test/globe-never-blank.test.ts, test/scenes-rest.test.ts): the scripts
// the site serves, with a page that only remembers what it is told and a clock that moves when the test says so.
import { globeJs } from "../../src/ui/engravedGlobe.js";
import { MOTION_JS } from "../../src/ui/sealMotion.js";

type Listener = (e?: unknown) => void;
export interface FakeEl { id: string; hidden: boolean; textContent: string; clientWidth: number; clientHeight: number; children: FakeEl[]; classes: Set<string>; fire(type: string, e?: unknown): void; [k: string]: unknown }

/** A drawing context that answers everything; what it was asked to lose or give back is written down. */
export function fakeGl(cv: () => FakeEl) {
  const log: string[] = []; let lost = false;
  const ext = { loseContext: () => { lost = true; log.push("lose"); queueMicrotask(() => cv().fire("webglcontextlost", { preventDefault() {} })); }, restoreContext: () => { lost = false; log.push("restore"); queueMicrotask(() => cv().fire("webglcontextrestored")); } };
  const gl = new Proxy({} as Record<string, unknown>, { get: (_o, k) => (k === "isContextLost" ? () => lost : k === "getExtension" ? (n: string) => (n === "WEBGL_lose_context" ? ext : null) : k === "createProgram" ? () => (lost ? null : {}) : k === "attachShader" ? (p: unknown) => { if (!p) throw new TypeError("no program"); } : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => ({})) });
  return { gl, log, lose: () => ext.loseContext() };
}

export function stage(o: { theme?: "light" | "dark"; calm?: boolean; /** A phone or a tablet held upright. */ small?: boolean; gl?: boolean; land?: () => Promise<{ ok: boolean; status: number; text(): Promise<string> }>; /** With the rules over all drawings, and one more drawing that always moves. */ motion?: boolean } = {}) {
  const pen = () => new Proxy({} as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : k === "createConicGradient" ? () => ({ addColorStop() {} }) : k === "measureText" ? () => ({ width: 5 }) : () => ({})), set: (t, k, v) => { t[k as string] = v; return true; } });
  const made: FakeEl[] = [];
  const el = (id: string, tag = "div"): FakeEl => {
    const on = new Map<string, Listener[]>(), classes = new Set<string>(), attrs = new Map<string, string>(), kids: FakeEl[] = [];
    const e: FakeEl = {
      id, tag, hidden: false, textContent: "", clientWidth: 1440, clientHeight: 900, width: 0, height: 0, style: {}, dataset: {}, children: kids, classes, firstChild: { textContent: "" }, lastChild: { textContent: "" },
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), toggle: (c: string, v: boolean) => (v ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) },
      addEventListener: (t: string, f: Listener) => on.set(t, [...(on.get(t) ?? []), f]), fire: (t: string, x?: unknown) => (on.get(t) ?? []).forEach((f) => f(x)),
      setAttribute: (k: string, v: string) => attrs.set(k, v), getAttribute: (k: string) => attrs.get(k) ?? "",
      append: (...c: FakeEl[]) => { for (const x of c) { kids.push(x); x.parent = e; } }, prepend: (...c: FakeEl[]) => { for (const x of c) { kids.unshift(x); x.parent = e; } }, before() {}, after() {},
      remove: () => { const p = e.parent as FakeEl | undefined; if (p) p.children.splice(p.children.indexOf(e), 1); e.parent = undefined; },
      getBoundingClientRect: () => ({ top: 0, bottom: 900, left: 0, right: 1440, width: 1440, height: 900 }),
    };
    if (tag === "canvas" || /^g-(gl|ov)$/.test(id)) { const g = fakeGl(() => e); e.fake = g; e.getContext = (t: string) => (t === "2d" ? pen() : o.gl === false ? null : g.gl); }
    made.push(e); return e;
  };
  const by = Object.fromEntries(["g-pic", "g-gl", "g-ov", "g-now", "g-stop"].map((id) => [id, el(id)])) as Record<"g-pic" | "g-gl" | "g-ov" | "g-now" | "g-stop", FakeEl>;
  by["g-now"].hidden = by["g-stop"].hidden = true; (by["g-ov"].setAttribute as (k: string, v: string) => void)("aria-label", "A globe");
  (by["g-pic"].append as (...c: FakeEl[]) => void)(by["g-gl"], by["g-ov"]);
  const page = el("document"), win = el("window"), watchers: { cb: (l: unknown[]) => void; margin: string }[] = [], frames = new Map<number, (at: number) => void>(), timers = new Map<number, { at: number; f: () => void }>(); let n = 1, now = 1000;
  const doc = Object.assign(page, { getElementById: (id: string) => (by as Record<string, FakeEl>)[id] ?? null, createElement: (t: string) => el("", t), readyState: "complete", documentElement: { dataset: { theme: o.theme ?? "light" } }, querySelectorAll: () => [] });
  const globals = {
    document: doc, navigator: {}, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900, addEventListener: win.addEventListener,
    matchMedia: (q: string) => ({ matches: /reduce/.test(q) ? !!o.calm : /max-width/.test(q) ? !!o.small : false, addEventListener() {} }),
    IntersectionObserver: class { constructor(private readonly cb: (l: unknown[]) => void, private readonly opt?: { rootMargin?: string }) {} observe() { watchers.push({ cb: this.cb, margin: this.opt?.rootMargin ?? "" }); } }, MutationObserver: class { observe() {} },
    requestAnimationFrame: (f: (at: number) => void) => { frames.set(n, f); return n++; }, cancelAnimationFrame: (i: number) => frames.delete(i),
    setTimeout: (f: () => void, ms = 0) => { timers.set(n, { at: now + ms, f }); return n++; }, clearTimeout: (i: number) => timers.delete(i), fetch: o.land ?? (async () => ({ ok: true, status: 200, text: async () => Array(360).fill("k0").join("|") })),
  };
  const names = Object.keys(globals), src = `${globeJs()}\n${o.motion ? `const PurserSeal = {};\n${MOTION_JS.replace('"use strict";', "")}\nPurserMotion.join((kit) => { kit.add({ el: document.getElementById("g-stop"), rank: 9, up: () => true, down() {}, flat() {}, paint: () => true }); });` : ""}\nreturn PurserGlobe;`;
  const G = (new Function(...names, src) as (...a: unknown[]) => { rest(): void; wake(): void; flat(): void; hold(on: boolean): void; place(): unknown })(...Object.values(globals));
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  return {
    G, by, win, doc, settle,
    /** The section comes near (500 px) and then on screen, or leaves. */
    show: async (on: boolean) => { for (const w of watchers) w.cb([{ isIntersecting: on, intersectionRatio: on ? 1 : 0 }]); await settle(); },
    /** Frames, ms apart; answers how many the page asked for. */
    run: async (count: number, ms = 16) => { let ran = 0; for (let i = 0; i < count; i++) { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.f(); } const list = [...frames.values()]; frames.clear(); if (list.length) ran++; for (const f of list) f(now); await settle(); } return ran; },
    /** What a visitor sees in the section: the drawing, the picture, or a canvas that lost its memory (a white field). */
    seen: () => { const g = by["g-gl"], img = by["g-pic"].children.find((c) => c.tag === "img"), lost = ((g.getContext as (t: string) => { isContextLost(): boolean } | null)("webgl2"))?.isContextLost() ?? false; return { sees: img && g.hidden ? "picture" : g.hidden ? "nothing" : lost ? "white field" : "drawing", src: img ? String(img.src) : "", pause: !by["g-stop"].hidden, country: !by["g-now"].hidden && by["g-now"].classes.has("g-on"), name: (by["g-now"].firstChild as { textContent: string }).textContent }; },
  };
}
