// How the small scenes behave under the visitor's hand (src/ui/railScenes.ts), run from the script the site serves, with a
// drawing context that only writes down what it is told: a scene plays once and only when it is well in view, then stands
// still; the pointer turns it a little and it rests again; "Play again" plays it from the start; nothing is drawn off screen.
import { describe, expect, it } from "vitest";
import { airwallexRail, altaRail, t0Rail, visaRail } from "../src/redesign/railFacts.js";
import { railSceneHtml, RAILS_JS } from "../src/ui/railScenes.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";

/** One object of a frame: where it stands, how large it is, and how much of its stamp is on it. */
type Thing = { M: number[]; size: number[]; thick: number; stamp: number };
type Guest = { el: unknown; up(): boolean; down(): void; flat(): void; paint(dt: number): boolean; loop: { go(): void } };
const facts = [airwallexRail()!, altaRail()!, visaRail()!, t0Rail()!];
/** The kit's own rule for following the pointer, out of the script that is served. */
const follow = new Function(`return ${/const follow = (\(v, x, y, dt\) => \{.*?return true; \});/.exec(MOTION_JS)![1]}`)() as (v: number[], x: number, y: number, dt: number) => boolean;

async function stage(count = 1, compiled = () => true, first = 0) {
  const drawn: { view: string; VP: number[]; things: Thing[] }[] = [], now: Record<string, number | number[]> = {}, printed: number[] = [], pointer = { x: 0, y: 0 }, watchers: ((share: number) => void)[] = []; let started = 0, item: Guest | null = null;
  const pen = () => new Proxy({} as Record<string, unknown>, { get: (o, k) => (k in o ? o[k as string] : k === "measureText" ? () => ({ width: 40 }) : k === "canvas" ? {} : () => ({})), set: (o, k, v) => { o[k as string] = v; return true; } });
  const gl = new Proxy({} as Record<string, unknown>, { get: (_o, k) => (k === "uniformMatrix4fv" ? (name: string, _t: boolean, m: Float32Array) => { if (name === "VP") drawn.push({ view: [...m].map((v) => v.toFixed(4)).join(), VP: [...m], things: [] }); if (name === "M" && now.self !== -1) drawn.at(-1)!.things.push({ M: [...m], size: now.size as number[], thick: now.thick as number, stamp: now.stamp as number }); } : k === "uniform1i" || k === "uniform1f" ? (name: string, v: number) => { now[name] = v; } : k === "uniform2f" ? (name: string, ...v: number[]) => { now[name] = v; } : k === "texImage2D" ? (...a: unknown[]) => { printed.push((a.at(-1) as { width: number }).width); } : k === "getExtension" ? () => null : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => ({})) });
  const canvas = () => ({ width: 0, height: 0, setAttribute() {}, getContext: pen, remove() {} });
  const scenes = facts.slice(first, first + count).map((f) => {
    const html = railSceneHtml(f), data = /data-facts="([^"]*)"/.exec(html)![1]!.replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"), clicks: (() => void)[] = [], classes = new Set<string>();
    const button = { hidden: /class="rs-again"[^>]* hidden/.test(html), addEventListener: (_: string, go: () => void) => clicks.push(go), click: () => clicks.forEach((go) => go()) };
    return { button, classes, el: { dataset: { rail: f.k, facts: data }, clientWidth: 400, clientHeight: 340, append() {}, closest: () => ({}), parentElement: { querySelector: () => button }, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } } };
  });
  const document = { querySelectorAll: () => scenes.map((s) => s.el), createElement: canvas, documentElement: { dataset: { theme: "light" } }, fonts: null };
  class Watch { constructor(private readonly tell: (l: unknown[]) => void) {} observe() { watchers.push((share) => this.tell([{ isIntersecting: share > 0, intersectionRatio: share }])); } }
  class Changes { observe() {} }
  let main: ((kit: object) => unknown) | null = null;
  new Function("document", "matchMedia", "IntersectionObserver", "MutationObserver", "PurserMotion", RAILS_JS)(document, () => ({ matches: false, addEventListener() {} }), Watch, Changes, { join: (g: typeof main) => { main = g; } });
  main!({ add: (it: Guest) => { it.loop = { go: () => { started++; } }; item = it; }, context: () => gl, program: () => ({ p: {}, u: (n: string) => n, ready: compiled }), end() {}, drop() {}, guard() {}, follow, sizer: (el: { clientWidth: number; clientHeight: number }) => () => ({ w: el.clientWidth, h: el.clientHeight }), pointer, ratio: () => 1 });
  const it = item as unknown as Guest; expect(it.up()).toBe(true); await new Promise((r) => setTimeout(r, 0));
  /** Frames as the site's loop asks for them: on while paint says there is more to come. */
  const run = (most = 400) => { let n = 0; while (n < most && it.paint(1 / 30)) n++; return n; };
  return { it, scenes, drawn, printed, pointer, run, show: (share: number, i = 0) => watchers[i]!(share), asked: () => started };
}

describe("a scene under the visitor's hand", () => {
  it("waits until it is well in view, plays once to its end, and stands still", async () => {
    const s = await stage(), { button } = s.scenes[0]!;
    expect(button.hidden).toBe(true);
    s.show(.3); expect(s.run()).toBeLessThan(12); expect(s.run()).toBe(0); expect(button.hidden).toBe(true);
    s.show(.8); const frames = s.run(); expect(frames).toBeGreaterThan(100); expect(frames).toBeLessThan(180); expect(button.hidden).toBe(false);
    expect(s.run()).toBe(0); s.show(0); s.show(.9); expect(s.run()).toBe(0); expect(button.hidden).toBe(false);
  });
  it("turns a little with the pointer, then rests", async () => {
    const s = await stage(); s.show(.9); s.run(); const still = s.drawn.at(-1)!.view;
    s.pointer.x = 1; s.pointer.y = -1; const n = s.run(); expect(n).toBeGreaterThan(5); expect(n).toBeLessThan(200); const turned = s.drawn.at(-1)!.view; expect(turned).not.toBe(still); expect(s.run()).toBe(0);
    s.pointer.x = -1; s.run(); expect(s.drawn.at(-1)!.view).not.toBe(turned); s.pointer.x = 0; s.pointer.y = 0; s.run(); expect(s.drawn.at(-1)!.view).toBe(still);
  });
  it("plays again from the button, each scene by itself, and never takes the button away from the keyboard", async () => {
    const s = await stage(4); for (let i = 0; i < 4; i++) s.show(.9, i); s.run(); expect(s.scenes.map((x) => x.button.hidden)).toEqual([false, false, false, false]);
    const before = s.asked(); s.scenes[1]!.button.click(); expect(s.asked()).toBeGreaterThan(before); expect(s.run()).toBeGreaterThan(100);
    expect(s.scenes.map((x) => x.button.hidden)).toEqual([false, false, false, false]); expect(s.run()).toBe(0);
  });
  it("draws nothing off screen, and gives the still picture back when it is cut short", async () => {
    const s = await stage(2); s.show(.9, 0); s.show(0, 1); for (let i = 0; i < 20; i++) s.it.paint(1 / 30); const one = s.drawn.length; s.it.paint(1 / 30); expect(s.drawn.length - one).toBe(1);
    s.it.flat(); for (const x of s.scenes) { expect(x.classes.has("rs-on")).toBe(false); expect(x.button.hidden).toBe(true); }
  });
  it("is made a little in each frame, only when it is near, and no finer than it is shown", async () => {
    const s = await stage(4); expect(s.run()).toBe(0); const none = s.printed.length; // the one blank plate
    s.show(.3, 2); let most = 0; for (let i = 0; i < 30; i++) { const was = s.printed.length; s.it.paint(1 / 60); most = Math.max(most, s.printed.length - was); }
    expect(most).toBe(1); expect(s.printed.length).toBeGreaterThan(none + 4); const made = s.printed.length; s.run(); expect(s.printed).toHaveLength(made); expect(Math.max(...s.printed)).toBeLessThan(420);
    expect(s.scenes.map((x) => x.classes.has("rs-on"))).toEqual([false, false, true, false]);
  });
  it("waits for the graphics card's own compiler without holding the page up", async () => {
    let done = false; const s = await stage(1, () => done); s.show(.9); expect(s.run()).toBe(0); expect(s.scenes[0]!.classes.has("rs-on")).toBe(false);
    done = true; await new Promise((r) => setTimeout(r, 90)); expect(s.run()).toBeGreaterThan(100);
  });
});

describe("what the scenes show, frame by frame", () => {
  const play = async (k: number) => { const s = await stage(1, () => true, k); s.show(.9); s.run(); return s.drawn; };
  /** A point of an object's face, on the picture: x and y from -1 to 1, and how far it is. */
  const see = (f: { VP: number[] }, o: Thing, x: number, y: number) => { const at = (m: number[], v: number[]) => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((n, c) => n + m[c * 4 + r]! * v[c]!, 0)), p = at(f.VP, at(o.M, [x, y, o.thick / 2, 1])); return { x: p[0]! / p[3]!, y: p[1]! / p[3]!, far: p[3]! }; };
  /** Whether an object's outline covers a point of the picture. */
  const covers = (f: { VP: number[] }, o: Thing, p: { x: number; y: number }) => { const [w, h] = o.size as [number, number], q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => see(f, o, x! * w / 2, y! * h / 2)), side = q.map((a, i) => { const b = q[(i + 1) % 4]!; return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)); }); return side.every((v) => v > 0) || side.every((v) => v < 0); };

  it("Airwallex: two sheets and nothing else, no line in the air; at the end the two halves of one seal meet along the whole seam", async () => {
    const frames = await play(0), end = frames.at(-1)!, [a, b] = end.things; expect(Math.max(...frames.map((f) => f.things.length))).toBe(2);
    for (const y of [-.9, 0, .9]) { const p = see(end, a!, a!.size[0]! / 2, y), q = see(end, b!, -b!.size[0]! / 2, y); expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(.012); }
    expect([a!.stamp, b!.stamp]).toEqual([1, 1]);
  });
  it("Visa: the second slip comes with the second use and is refused within a second", async () => {
    const frames = await play(2), came = frames.findIndex((f) => f.things.length === 3), refused = frames.findIndex((f) => f.things.length === 3 && f.things[1]!.stamp === 1);
    expect(came).toBeGreaterThan(30); expect(refused).toBeGreaterThan(came); expect((refused - came) / 30).toBeLessThanOrEqual(1);
  });
  it("T:0: nothing ever crosses a ledger's title", async () => {
    for (const [n, f] of (await play(3)).entries()) { const [ours, theirs, ...rest] = f.things; for (const book of [ours!, theirs!]) { const [w, h] = book.size as [number, number];
      for (let i = 0; i <= 12; i++) for (const y of [.15, .20, .26]) { const p = see(f, book, -w / 2 + .12 + i / 12 * (w - .30), h / 2 - y), by = rest.findIndex((o) => covers(f, o, p)); expect({ n, i, y, by }).toEqual({ n, i, y, by: -1 }); } } }
  });
  it("T:0: no object ever turns its blank back to the visitor", async () => {
    for (const f of await play(3)) for (const o of f.things) { const [p, q, s] = [see(f, o, 0, 0), see(f, o, .1, 0), see(f, o, 0, .1)]; expect((q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x)).toBeGreaterThan(-1e-3); }
  });
});
