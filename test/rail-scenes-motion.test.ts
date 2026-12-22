// How the small scenes behave under the visitor's hand (src/ui/railScenes.ts), run from the script the site serves, with a
// drawing context that only writes down what it is told: a scene plays once and only when it is well in view, then stands
// still; the pointer turns it a little and it rests again; "Play again" plays it from the start; nothing is drawn off screen.
import { describe, expect, it } from "vitest";
import { airwallexRail, altaRail, t0Rail, visaRail } from "../src/redesign/railFacts.js";
import { railSceneHtml, RAILS_JS } from "../src/ui/railScenes.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";

type Guest = { el: unknown; up(): boolean; down(): void; flat(): void; paint(dt: number): boolean; loop: { go(): void } };
const facts = [airwallexRail()!, altaRail()!, visaRail()!, t0Rail()!];
/** The kit's own rule for following the pointer, out of the script that is served. */
const follow = new Function(`return ${/const follow = (\(v, x, y, dt\) => \{.*?return true; \});/.exec(MOTION_JS)![1]}`)() as (v: number[], x: number, y: number, dt: number) => boolean;

async function stage(count = 1, compiled = () => true) {
  const drawn: { view: string }[] = [], printed: number[] = [], pointer = { x: 0, y: 0 }, watchers: ((share: number) => void)[] = []; let started = 0, item: Guest | null = null;
  const pen = () => new Proxy({} as Record<string, unknown>, { get: (o, k) => (k in o ? o[k as string] : k === "measureText" ? () => ({ width: 40 }) : k === "canvas" ? {} : () => ({})), set: (o, k, v) => { o[k as string] = v; return true; } });
  const gl = new Proxy({} as Record<string, unknown>, { get: (_o, k) => (k === "uniformMatrix4fv" ? (name: string, _t: boolean, m: Float32Array) => { if (name === "VP") drawn.push({ view: [...m].map((v) => v.toFixed(4)).join() }); } : k === "texImage2D" ? (...a: unknown[]) => { printed.push((a.at(-1) as { width: number }).width); } : k === "getExtension" ? () => null : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => ({})) });
  const canvas = () => ({ width: 0, height: 0, setAttribute() {}, getContext: pen, remove() {} });
  const scenes = facts.slice(0, count).map((f) => {
    const html = railSceneHtml(f), data = /data-facts="([^"]*)"/.exec(html)![1]!.replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"), clicks: (() => void)[] = [], classes = new Set<string>();
    const button = { hidden: /class="rs-again"[^>]* hidden/.test(html), addEventListener: (_: string, go: () => void) => clicks.push(go), click: () => clicks.forEach((go) => go()) };
    return { button, classes, el: { dataset: { rail: f.k, facts: data }, clientWidth: 400, clientHeight: 340, append() {}, closest: () => ({}), parentElement: { querySelector: () => button }, classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) } } };
  });
  const document = { querySelectorAll: () => scenes.map((s) => s.el), createElement: canvas, documentElement: { dataset: { theme: "light" } }, fonts: null };
  class Watch { constructor(private readonly tell: (l: unknown[]) => void) {} observe() { watchers.push((share) => this.tell([{ isIntersecting: share > 0, intersectionRatio: share }])); } }
  class Changes { observe() {} }
  let main: ((kit: object) => unknown) | null = null;
  new Function("document", "matchMedia", "IntersectionObserver", "MutationObserver", "PurserMotion", RAILS_JS)(document, () => ({ matches: false, addEventListener() {} }), Watch, Changes, { join: (g: typeof main) => { main = g; } });
  main!({ add: (it: Guest) => { it.loop = { go: () => { started++; } }; item = it; }, context: () => gl, program: () => ({ p: {}, u: (n: string) => n, ready: compiled }), end() {}, drop() {}, guard() {}, follow, pointer, ratio: () => 1 });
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
    s.show(.3, 2); let most = 0; for (let i = 0; i < 12; i++) { const was = s.printed.length; s.it.paint(1 / 60); most = Math.max(most, s.printed.length - was); }
    expect(most).toBe(2); expect(s.printed.length).toBeGreaterThan(none + 4); const made = s.printed.length; s.run(); expect(s.printed).toHaveLength(made); expect(Math.max(...s.printed)).toBeLessThan(420);
    expect(s.scenes.map((x) => x.classes.has("rs-on"))).toEqual([false, false, true, false]);
  });
  it("waits for the graphics card's own compiler without holding the page up", async () => {
    let done = false; const s = await stage(1, () => done); s.show(.9); expect(s.run()).toBe(0); expect(s.scenes[0]!.classes.has("rs-on")).toBe(false);
    done = true; await new Promise((r) => setTimeout(r, 90)); expect(s.run()).toBeGreaterThan(100);
  });
});
