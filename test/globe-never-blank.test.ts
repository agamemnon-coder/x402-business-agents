// Home's globe can never be a white field (22 Dec 2026): on a slow machine the watchdog ended every drawing, the globe's
// memory went with them, and an empty canvas stood there, white at night, with a Pause that paused nothing. Whatever takes
// the drawing away, the still picture stands in its place, with nothing to pause and no country named.
import { describe, expect, it } from "vitest";
import { GLOBE_CSS } from "../src/ui/engravedGlobe.js";
import { fakeGl, stage } from "./fakes/globeStage.js";

const still = (theme: string) => expect.stringContaining(`globe-${theme}.webp`);
const lose = (s: ReturnType<typeof stage>) => (s.by["g-gl"].fake as ReturnType<typeof fakeGl>).lose();

describe.each(["light", "dark"] as const)("the globe, %s", (theme) => {
  it("draws, and names a country only once its line is being drawn", async () => {
    const s = stage({ theme }); s.G.hold(true); await s.show(true); await s.run(30);
    expect(s.seen()).toMatchObject({ sees: "drawing", country: false, name: "" }); // the seal is still a seal
    s.G.hold(false); await s.run(5); expect(s.seen()).toMatchObject({ sees: "drawing", country: false });
    await s.run(60); expect(s.seen()).toMatchObject({ sees: "drawing", country: true, name: "United States", pause: true });
  });
  it("a reader who jumps to it before it is ready sees the picture first, and the drawing takes its place without a gap", async () => {
    let give = (): void => {}; const waits = new Promise<void>((r) => { give = r; });
    const s = stage({ land: async () => { await waits; return { ok: true, status: 200, text: async () => Array(360).fill("k0").join("|") }; } });
    await s.show(true); expect(s.seen()).toMatchObject({ sees: "picture", pause: false, country: false }); // at once, not after the setup
    give(); await s.settle(); await s.run(60); expect(s.seen()).toMatchObject({ sees: "drawing", pause: true, country: true });
  });
  it("the picture is decoded before the slow setup of the drawing starts, and a picture that never comes does not hold it up", async () => {
    let ready = (): void => {}; const s = stage(), make = s.doc.createElement as (t: string) => Record<string, unknown>;
    s.doc.createElement = (t: string) => Object.assign(make(t), { decode: () => new Promise<void>((r) => { ready = r; }) }) as never;
    await s.show(true); expect(s.seen().sees).toBe("picture"); ready(); await s.settle(); await s.run(60); expect(s.seen().sees).toBe("drawing");
    const never = stage(), make2 = never.doc.createElement as (t: string) => Record<string, unknown>; never.doc.createElement = (t: string) => Object.assign(make2(t), { decode: () => new Promise<void>(() => {}) }) as never;
    await never.show(true); await never.run(5); expect(never.seen().sees).toBe("picture"); await never.run(140); expect(never.seen().sees).toBe("drawing");
  });
  it("four frames of a quarter of a second in a row end every scene (the watchdog): the picture stands in the globe's place", async () => {
    const s = stage({ theme, motion: true }); await s.show(true); await s.run(20); await s.show(true); await s.run(10); expect(s.seen().sees).toBe("drawing");
    await s.run(8, 300); expect(s.seen()).toMatchObject({ sees: "picture", src: still(theme), pause: false, country: false }); expect(await s.run(10)).toBe(0);
  });
  it("ended, it stays the picture for good", async () => {
    const s = stage({ theme }); await s.show(true); await s.run(80);
    s.G.flat(); await s.settle();
    expect(s.seen()).toMatchObject({ sees: "picture", src: still(theme), pause: false, country: false });
    // For good: nothing that happens later brings the empty canvas back.
    s.G.wake(); s.by["g-gl"].fire("webglcontextrestored"); await s.show(false); await s.show(true); expect(await s.run(40)).toBe(0);
    expect(s.seen()).toMatchObject({ sees: "picture", pause: false, country: false });
  });
  it("rests while others need its memory, then stands there again", async () => {
    const s = stage({ theme }); await s.show(true); await s.run(80); await s.show(false);
    s.G.rest(); await s.settle(); expect(s.seen().sees).toBe("nothing"); s.G.wake(); await s.settle(); await s.show(true); await s.run(40);
    expect(s.seen()).toMatchObject({ sees: "drawing", pause: true });
  });
  it("comes on screen while it rests and nobody wakes it: the picture", async () => {
    const s = stage({ theme }); await s.show(true); await s.run(20); await s.show(false); s.G.rest(); await s.settle(); await s.show(true); await s.run(30);
    expect(s.seen()).toMatchObject({ sees: "picture", src: still(theme), pause: false, country: false });
    s.G.wake(); await s.settle(); await s.run(20); expect(s.seen()).toMatchObject({ sees: "drawing", src: "", pause: true });
  });
  it("the browser takes the memory away: the picture", async () => {
    const s = stage({ theme }); await s.show(true); await s.run(80); lose(s); await s.settle();
    expect(s.seen()).toMatchObject({ sees: "picture", src: still(theme), pause: false, country: false });
  });
  it("told to end or to rest before it was ever drawn: the picture, and no drawing after it", async () => {
    const s = stage({ theme }); s.G.flat(); await s.show(true); await s.run(30); expect(s.seen()).toMatchObject({ sees: "picture", pause: false, country: false });
    const r = stage({ theme }); r.G.rest(); await r.show(true); await r.run(30); expect(r.seen()).toMatchObject({ sees: "picture", pause: false, country: false });
  });
  it("no WebGL2, or no land data: the picture", async () => {
    for (const o of [{ gl: false }, { land: async () => ({ ok: false, status: 500, text: async () => "" }) }]) { const s = stage({ theme, ...o }); await s.show(true); await s.run(5); expect(s.seen()).toMatchObject({ sees: "picture", src: still(theme), pause: false, country: false }); }
  });
});

describe("the still picture lies where the drawing stands, whole", () => {
  // The picture is 1600 by 1000; scripts/engraved-globe-still.ts takes it on a wide screen, where the globe's middle is at 69% and its radius 45% of the height.
  const rule = (css: string) => { const [, left] = /\.g-pic img \{[^}]*left: ([\d.]+)%/.exec(css)!, [, h, vw] = /\.g-pic img \{[^}]*height: min\(([\d.]+)%, ([\d.]+)vw\)/.exec(css)!; return { left: Number(left) / 100, h: Number(h) / 100, vw: Number(vw) / 100 }; };
  const at = GLOBE_CSS.indexOf("@media (max-width: 900px)"), wide = rule(GLOBE_CSS.slice(0, at)), narrow = rule(GLOBE_CSS.slice(at));
  it.each([[320, 400], [390, 400], [640, 400], [768, 400], [900, 400], [1024, 768], [1440, 900], [1920, 900], [2560, 900]])("%i by %i", (w, h) => {
    const p = stage({ small: w <= 900 }).G.place() as { cx: number; cy: number; r: number }, css = w <= 900 ? narrow : wide, tall = Math.min(css.h * h, css.vw * w);
    expect(GLOBE_CSS).toContain("transform: translate(-69%, -50%)"); // the globe's own middle lies on left and top
    expect(Math.abs(css.left - p.cx) * w).toBeLessThan(1); expect(p.cy).toBe(.5); expect(Math.abs(tall * .45 - Math.min(w, h) * p.r)).toBeLessThan(1); expect(tall * .45 * 2).toBeLessThanOrEqual(h);
  });
});

describe("the rules over all drawings", () => {
  it("printing ends nothing: the globe stands on the paper and goes on afterwards", async () => {
    const s = stage({ motion: true }); await s.show(true); await s.run(20); await s.show(true); await s.run(40);
    s.win.fire("beforeprint"); await s.settle(); expect(s.seen().sees).toBe("drawing"); s.win.fire("afterprint"); await s.settle();
    expect(await s.run(10)).toBe(10); expect(s.seen()).toMatchObject({ sees: "drawing", pause: true });
  });
});
