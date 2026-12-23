// The one judge of speed for Home's drawings (src/ui/frameJudge.ts, 22 Dec 2026).
import { describe, expect, it } from "vitest";
import { FRAME_JUDGE_JS } from "../src/ui/frameJudge.js";
import { globeJs } from "../src/ui/engravedGlobe.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";

const make = new Function(`${FRAME_JUDGE_JS} return frameJudge;`)() as (sharp: number) => { ratio(): number; see(ms: number): "" | "ratio" | "stop" };
/** Feeds gaps from a machine whose frame time may depend on the sharpness; answers what the judge said. */
const feed = (j: ReturnType<typeof make>, frames: number, gap: (ratio: number, i: number) => number) => { const said: string[] = []; for (let i = 0; i < frames; i++) { const v = j.see(gap(j.ratio(), i)); if (v) said.push(v); if (v === "stop") break; } return said; };

describe("the judge of speed", () => {
  it("accepts a steady 60, 120 or 30 frames a second as it is (a phone that saves power shows 30)", () => { for (const ms of [8.3, 16.7, 33.4]) { const j = make(2); expect(feed(j, 1200, () => ms)).toEqual([]); expect(j.ratio()).toBe(2); } });
  it("does not mind a late frame here and there", () => { const j = make(3); expect(feed(j, 900, (_r, i) => (i % 12 === 0 ? 130 : 16.7))).toEqual([]); expect(j.ratio()).toBe(3); });
  it("draws less sharp where that helps, and never under 1.5 on a sharp screen", () => { const j = make(3); expect(feed(j, 900, (r) => 9 * r * r)).toEqual(["ratio", "ratio"]); expect(j.ratio()).toBeCloseTo(1.6875); const k = make(2); feed(k, 900, (r) => 25 * r * r); expect(k.ratio()).toBe(1.5); expect(make(1).ratio()).toBe(1); });
  it("puts the sharpness back when less did not help, and leaves it there", () => { const j = make(2); expect(feed(j, 900, () => 50)).toEqual(["ratio", "ratio"]); expect(j.ratio()).toBe(2); });
  it("sees uneven frames too: a third of them late", () => { const j = make(2); expect(feed(j, 60, (r, i) => (r > 1.6 && i % 3 === 0 ? 90 : 16.7))).toEqual(["ratio"]); });
  it("stops on a machine that cannot follow: at once when it all but stands, else after two looks", () => { expect(feed(make(2), 10, () => 300)).toEqual(["stop"]); const j = make(2); expect(feed(j, 200, () => 120)).toEqual(["ratio", "stop"]); expect(feed(make(1), 40, () => 120)).toEqual(["stop"]); });
  it("is the only one: the globe and the scenes both ask it, and neither counts frames itself", () => { for (const js of [globeJs(), MOTION_JS]) { expect(js).toContain(FRAME_JUDGE_JS); expect(js.replace(FRAME_JUDGE_JS, "")).not.toMatch(/\bslow \?=|\bawful\b|ratio \* \.75/); } });
});
