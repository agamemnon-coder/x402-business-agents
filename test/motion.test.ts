// The shared motion module (master list 354): one set of keyframes, every animation off under reduced motion. (21 Dec
// 2026: the count-up left the site; a figure stands as it is.)
import { describe, expect, it } from "vitest";
import { MOTION_CSS, faceIdTick } from "../src/ui/motion.js";

describe("motion", () => {
  it("turns every animation off under prefers-reduced-motion", () => {
    // 21 Dec 2026: one animation is left, a fade, and it exists only for a reader who has not asked for less motion.
    const outside = MOTION_CSS.replace(/@media \(prefers-reduced-motion: no-preference\) \{[^{}]*\{[^{}]*\}[^{}]*\}/g, "");
    expect(MOTION_CSS).toContain("animation: mo-in");
    expect(outside).not.toMatch(/animation:|transition:/);
  });

  it("uses only the site's tokens, no new colour", () => {
    expect(MOTION_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    expect(faceIdTick()).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("keeps each animation between 150 and 400 ms", () => {
    const ms = [...MOTION_CSS.matchAll(/(?<![\w.])(\d*\.?\d+)(ms|s)\b/g)].map((m) => Number(m[1]) * (m[2] === "s" ? 1000 : 1));
    expect(ms.length).toBeGreaterThan(0);
    for (const d of ms) { expect(d).toBeGreaterThanOrEqual(150); expect(d).toBeLessThanOrEqual(400); }
  });

  it("the tick has a name for a screen reader", () => {
    expect(faceIdTick(18, 'A "b"')).toMatch(/role="img" aria-label="A &#34;b&#34;"/);
  });
});
