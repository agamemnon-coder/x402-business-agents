// Movements on Home end (22 Dec 2026): the globe tours its countries once and rests on the last one, the note comes to
// rest a few seconds after it has unrolled; each then offers Play, and nothing runs while it is out of view.
import { describe, expect, it } from "vitest";
import { stage } from "./fakes/globeStage.js";
import { GLOBE_TOUR } from "../src/ui/engravedGlobe.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";

describe("the globe", () => {
  it("makes one round, rests on the last country with Play, and makes another when asked", async () => {
    const s = stage(); await s.show(true); const frames = await s.run(1500, 33);
    expect(frames).toBeGreaterThan(GLOBE_TOUR.length * 95); expect(frames).toBeLessThan(GLOBE_TOUR.length * 106); expect(await s.run(20)).toBe(0);
    expect(s.by["g-stop"].textContent).toBe("Play"); const last = s.seen(); expect(last).toMatchObject({ sees: "drawing", country: true, pause: true }); expect(last.name).toBe("Germany");
    s.by["g-stop"].fire("click"); expect(await s.run(150, 33)).toBe(150); expect(s.by["g-stop"].textContent).toBe("Pause"); expect(s.seen().name).not.toBe("Germany");
  });
  it("draws nothing out of view, and a paused one is drawn again when its memory comes back", async () => {
    const s = stage(); await s.show(true); await s.run(60); await s.show(false); await s.run(1); expect(await s.run(20)).toBe(0);
    await s.show(true); s.by["g-stop"].fire("click"); await s.run(30); expect(await s.run(20)).toBe(0); await s.show(false); s.G.rest(); await s.settle(); s.G.wake(); await s.settle(); await s.show(true); await s.run(60);
    expect(s.seen()).toMatchObject({ sees: "drawing", country: true }); expect(await s.run(20)).toBe(0);
  });
});

/** The note's own code, cut from the script the site serves, with a paper that only remembers how it was drawn. */
/** Its exact steps, out of the script that is served, and a paper that never changes its size. */
const helpers = [...(new Function(`const near1 ${/const near1 = [^\n]*/.exec(MOTION_JS)![0].slice(12)} return [near1, over1];`)() as unknown[]), () => () => ({ w: 1200, h: 530, left: 100 })];
function note() {
  const from = MOTION_JS.indexOf("const paper = (el, stop) => {"), to = MOTION_JS.indexOf("// ---- From the seal to the globe", from), draws: { time: number; roll: number }[] = []; let asked = 0;
  const button = { hidden: true, textContent: "Pause", dataset: { pause: "Pause", play: "Play" }, click: () => {}, addEventListener(_: string, f: () => void) { this.click = f; } };
  const el = { clientWidth: 1200, clientHeight: 530, getBoundingClientRect: () => ({ left: 100 }), classList: { add() {}, remove() {}, toggle() {} } }, box = () => ({ style: {}, before() {}, remove() {}, setAttribute() {} });
  const seal = { kit: { inks: () => ({ dark: false }), fontsReady: async () => {}, platesSlowly: async () => ({}), slowly: async (job: Iterator<unknown>) => { while (!job.next().done); } }, at: () => ({ live: (f: ((x: object) => void) | null) => { if (f) f({ a: 1 }); } }) };
  const make = new Function("PurserSeal", "pointer", "ratio", "io", "follow", "near1", "over1", "sizer", "add", "canvas", "makeNote", "guard", "drop", "document", `${MOTION_JS.slice(from, to)}; return paper;`) as (...a: unknown[]) => (el: unknown, stop: unknown) => { up(): boolean; paint(dt: number): boolean; nudge(): void; share: number; loop: { go(): void } };
  const it = make(seal, { x: 0, y: 0 }, 1, (v: number) => v, () => false, ...helpers, (x: { loop: object }) => { x.loop = { go: () => { asked++; } }; return x; }, box, () => ({ made: () => true, art() {}, draw: (d: { time: number; roll: number }) => draws.push(d) }), () => {}, () => {}, { createElement: box })(el, button);
  return { it, button, draws, asked: () => asked, run: (most = 2000) => { let n = 0; while (n < most && it.paint(1 / 60)) n++; return n / 60; } };
}
describe("the note", () => {
  it("unrolls, moves for some seconds, comes to rest and offers Play; the pointer stirs it for a moment", async () => {
    const n = note(); n.it.share = 1; expect(n.it.up()).toBe(true); await new Promise((r) => setTimeout(r, 0)); expect(n.button.textContent).toBe("Pause");
    const s = n.run(); expect(s).toBeGreaterThan(6); expect(s).toBeLessThan(11); expect(n.button.textContent).toBe("Play"); expect(n.draws.at(-1)!.roll).toBe(1);
    const before = n.asked(); n.it.nudge(); expect(n.asked()).toBeGreaterThan(before); const stirred = n.run(); expect(stirred).toBeGreaterThan(1); expect(stirred).toBeLessThan(6); expect(n.button.textContent).toBe("Play");
    n.button.click(); expect(n.button.textContent).toBe("Pause"); n.run(60); n.button.click(); expect(n.button.textContent).toBe("Play"); expect(n.run()).toBeLessThan(.7); expect(n.run()).toBe(0); // it runs out softly
    n.it.nudge(); expect(n.run()).toBe(0); // paused by hand: the pointer does not wake it
  });
});

describe("from the seal to the globe", () => {
  it("draws the seal before it hides the globe's picture, and gives the globe back before the seal has faded", () => {
    const from = MOTION_JS.indexOf("const entry = (el, from) => {"), to = MOTION_JS.indexOf("/** Another file's drawings", from), log: string[] = [];
    const globe = { failed: () => false, place: () => ({ cx: .5, cy: .5, r: .46 }), hold: (on: boolean) => log.push(on ? "hold" : "go") }, el = { clientWidth: 1440, clientHeight: 900, classList: { add: (c: string) => log.push(`+${c}`), remove: (c: string) => log.push(`-${c}`) } };
    const it = (new Function("PurserGlobe", "PurserSeal", "canvas", "makeSeal", "guard", "drop", "clamp", "io", "add", "end", "sizer", `${MOTION_JS.slice(from, to)}; return entry;`) as (...a: unknown[]) => (el: unknown, from: () => object) => { up(): boolean; paint(dt: number): boolean; share: number })(
      globe, { kit: { noteFamilies: () => "ab" } }, () => ({ remove() {} }), () => ({ ready: () => true, terms: () => log.push("terms"), draw: (d: { seen: number }) => log.push(d.seen === 1 ? "seal" : "fading") }), () => {}, () => {}, (v: number) => Math.max(0, Math.min(1, v)), (v: number) => v, (x: unknown) => x, () => log.push("end"), (e: { clientWidth: number; clientHeight: number }) => () => ({ w: e.clientWidth, h: e.clientHeight }))(el, () => ({ sha: "ab".repeat(32), signatures: {} }));
    expect(it.up()).toBe(true); expect(log).toEqual(["terms", "hold", "seal", "+g-wait"]);
    it.share = 1; for (let i = 0; i < 400 && it.paint(1 / 60); i++); expect(log.indexOf("-g-wait")).toBeLessThan(log.indexOf("fading")); expect(log.at(-1)).toBe("end");
  });
});
