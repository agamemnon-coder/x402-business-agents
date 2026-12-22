// Home's globe can never be a white field (22 Dec 2026): on a slow machine the watchdog ended every drawing, the globe's
// memory went with them, and an empty canvas stood there, white at night, with a Pause that paused nothing. Whatever takes
// the drawing away, the still picture stands in its place, with nothing to pause and no country named.
import { describe, expect, it } from "vitest";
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

describe("the rules over all drawings", () => {
  it("printing ends nothing: the globe stands on the paper and goes on afterwards", async () => {
    const s = stage({ motion: true }); await s.show(true); await s.run(20); await s.show(true); await s.run(40);
    s.win.fire("beforeprint"); await s.settle(); expect(s.seen().sees).toBe("drawing"); s.win.fire("afterprint"); await s.settle();
    expect(await s.run(10)).toBe(10); expect(s.seen()).toMatchObject({ sees: "drawing", pause: true });
  });
});
