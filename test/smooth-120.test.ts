// The movements are the same at 60 and at 120 frames a second, and at every rate between (22 Dec 2026): the code the site
// serves, fed by a clock of our own with gaps of 8.33 ms, of 16.67 ms and of a mix. After the same time everything stands
// in the same place; the judge keeps the sharpness at a steady 120 and never calls a steady 60 slow.
import { describe, expect, it } from "vitest";
import { stage } from "./fakes/globeStage.js";
import { FRAME_JUDGE_JS } from "../src/ui/frameJudge.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";
import { SITE_TOKENS } from "../src/ui/siteLook.js";

const F120 = 1000 / 120, F60 = 1000 / 60;
/** Gaps until ms have gone by: steady, or a mix as a phone gives it that changes its rate by itself. */
const gaps = (kind: "120" | "60" | "mixed", ms: number): number[] => { const g: number[] = []; let t = 0, i = 0; while (t < ms - 1e-6) { const v = Math.min(ms - t, kind === "120" ? F120 : kind === "60" ? F60 : [F120, F120, F60, F120, 25, F60][i++ % 6]!); g.push(v); t += v; } return g; };
const KINDS = ["120", "60", "mixed"] as const;
const cut = (re: RegExp) => { const m = re.exec(MOTION_JS); if (!m) throw new Error(`not in the script: ${re}`); return m[0]; };
type Vec = number[];
const S = new Function(`${cut(/const clamp = [^\n]*/)}\n${cut(/const follow = [^\n]*/)}\n${cut(/const near1 = [^\n]*/)}\n${cut(/const player = [\s\S]*?\n {2}\};/)}\nreturn { follow, near1, over1, player };`.replace(/^/, "const TAU = Math.PI * 2;\n"))() as {
  follow(v: Vec, x: number, y: number, dt: number): boolean; near1(v: number, to: number, k: number, dt: number): number; over1(v: number, to: number, k: number, dt: number): number;
  player(now: Record<string, number>): { play(steps: object[]): void; run(dt: number): void };
};

describe("the same place after the same time", () => {
  it("what follows the pointer", () => {
    const at = (kind: (typeof KINDS)[number]) => { const v: Vec = [0, 0]; for (const g of gaps(kind, 100)) S.follow(v, 1, -.5, g / 1000); return v; }, [a, b, c] = KINDS.map(at);
    for (const v of [b!, c!]) for (let i = 0; i < 4; i++) expect(v[i]).toBeCloseTo(a![i]!, 9);
    expect(a![0]).toBeGreaterThan(.1); expect(a![0]).toBeLessThan(.9);
  });
  it("sets off softly, never swings past and comes to rest", () => {
    const v: Vec = [0, 0], way: number[] = []; let n = 0; while (S.follow(v, 1, 0, F120 / 1000) && n++ < 1000) way.push(v[0]!);
    expect(way[1]! - way[0]!).toBeGreaterThan(way[0]!); expect(Math.max(...way)).toBeLessThanOrEqual(1); expect(n * F120).toBeLessThan(1500); expect(v).toEqual([1, 0, 0, 0]);
  });
  it("a speed that rises and falls, and the way it covers", () => {
    const at = (kind: (typeof KINDS)[number]) => { let pace = 0, way = 0; for (const g of gaps(kind, 900)) { way += S.over1(pace, 1, 2.4, g / 1000); pace = S.near1(pace, 1, 2.4, g / 1000); } return [pace, way]; }, [a, b, c] = KINDS.map(at);
    for (const v of [b!, c!]) { expect(v[0]).toBeCloseTo(a![0]!, 9); expect(v[1]).toBeCloseTo(a![1]!, 9); }
  });
  it("a run of steps, over the end of each step", () => {
    const at = (kind: (typeof KINDS)[number]) => { const now = { a: 0, b: 0 }, p = S.player(now); p.play([{ to: { a: 1 }, ms: 205, ease: (v: number) => v }, { to: { a: 3 }, ms: 111, ease: (v: number) => v }, { to: { b: 5 }, ms: 1000, ease: (v: number) => v }]); for (const g of gaps(kind, 700)) p.run(g / 1000); return now; };
    for (const kind of KINDS) { const n = at(kind); expect(n.a).toBe(3); expect(n.b).toBeCloseTo(5 * (700 - 316) / 1000, 6); }
  });
  it("the globe: the same country is named at the same moment", async () => {
    const at = async (kind: (typeof KINDS)[number], ms: number) => { const s = stage(); await s.show(true); await s.run(40, F60); await s.show(false); await s.run(1); await s.show(true); await s.run(1, 0); for (const g of gaps(kind, ms)) await s.run(1, g); return s.seen(); };
    for (const ms of [900, 4000, 8000]) { const [a, b, c] = await Promise.all(KINDS.map((k) => at(k, ms))); expect(b).toEqual(a); expect(c).toEqual(a); expect(a!.sees).toBe("drawing"); }
  });
});

describe("the judge of speed, by the screen's own rate", () => {
  type Judge = { ratio(): number; screen(): number; see(ms: number): "" | "ratio" | "stop" };
  const judge = (sharp: number) => new Function("s", `${FRAME_JUDGE_JS} return frameJudge(s);`)(sharp) as Judge, feed = (j: Judge, g: number[]) => g.map((x) => j.see(x)).filter(Boolean);
  it("learns the screen's rate from the shortest steady gaps", () => { for (const [kind, ms] of [["120", F120], ["60", F60], ["mixed", F120]] as const) { const j = judge(3); feed(j, gaps(kind, 3000)); expect(j.screen()).toBeCloseTo(ms, 1); } });
  it("keeps the full sharpness at a steady 120, for a minute", () => { const j = judge(3); expect(feed(j, gaps("120", 60000))).toEqual([]); expect(j.ratio()).toBe(3); });
  it("never calls a steady 60 slow: not from the start, and not on a faster screen that lowers its rate by itself", () => {
    const j = judge(3); expect(feed(j, gaps("60", 60000))).toEqual([]); expect(j.ratio()).toBe(3);
    const k = judge(3); expect(feed(k, [...gaps("120", 5000), ...gaps("60", 30000), ...gaps("120", 5000), ...gaps("60", 30000)])).toEqual([]); expect(k.ratio()).toBe(3);
  });
  it("on a 120 Hz screen gives up sharpness, not frames, when the drawing is what is slow, and settles", () => {
    const j = judge(3), said: string[] = []; for (const g of gaps("120", 200)) j.see(g);
    // Every pixel counts: at full sharpness a frame takes 14 ms, and frames come unevenly, on one beat or on the next.
    for (let i = 0; i < 9000; i++) { const cost = 14 * (j.ratio() / 3) ** 2; said.push(j.see(cost <= F120 ? F120 : i % 3 ? F60 : F120)); }
    const steps = said.filter(Boolean); expect(steps).not.toContain("stop"); expect(steps.length).toBeLessThanOrEqual(2); expect(j.ratio()).toBeLessThan(3); expect(j.ratio()).toBeGreaterThanOrEqual(1.5);
  });
  it("never goes to and fro between two sharpnesses", () => { for (let seed = 1; seed < 40; seed++) { const j = judge(3), seen = [3]; let r = seed; for (let i = 0; i < 6000; i++) { r = (r * 16807) % 2147483647; j.see(F120 * (1 + (r % 5)) ); if (j.ratio() !== seen.at(-1)) seen.push(j.ratio()); } const ups = seen.filter((v, i) => i > 0 && v > seen[i - 1]!).length; expect(ups).toBeLessThanOrEqual(1); if (ups) expect(seen.at(-1)).toBeGreaterThan(seen.at(-2)!); expect(seen.length).toBeLessThanOrEqual(5); } });
});

it("the pages share one set of easings and lengths", () => { expect(SITE_TOKENS).toMatch(/--ease:cubic-bezier\(.+?\); --ease-2:cubic-bezier\(.+?\); --dur:\.16s; --dur-2:\.36s; --dur-3:\.7s;/); });
