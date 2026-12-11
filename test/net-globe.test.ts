// The site's network over a dotted Earth (src/ui/netGlobe.ts, 11 Dec 2026): one script per canvas, built from constants.
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { netScript } from "../src/ui/netGlobe.js";
import { waveScript } from "../src/ui/wave.js";

describe("netScript", () => {
  it("embeds its options as literals no text can break out of: </script, <!--, & and U+2028 stay inside a string", () => {
    const js = netScript({ selector: "#g</script><script>alert(1)</script><!-- &   " });
    for (const bad of ["</script", "<script", "<!--", " ", " "]) expect(js.includes(bad), bad).toBe(false);
    expect(() => new Script(js)).not.toThrow();
  });

  it("builds a script for each placement, and refuses an intensity that is not a finite number", () => {
    for (const placement of ["hero", "page", "stage", "horizon"] as const) expect(() => new Script(netScript({ selector: "canvas.x", placement }))).not.toThrow();
    expect(() => netScript({ selector: "canvas.x", intensity: Number.NaN })).toThrow(/finite/);
    expect(() => netScript({ selector: "canvas.x", intensity: Infinity })).toThrow(/finite/);
  });

  it("stands still under reduced motion, pauses off screen and in a hidden tab, and reaches nothing outside the page", () => {
    const js = netScript({ selector: "canvas.x" });
    expect(js).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(js).toContain("IntersectionObserver");
    expect(js).toContain("visibilitychange");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie|import\(/);
  });

  it("is what every page that mounted the wave now draws", () => {
    expect(waveScript({ selector: "canvas.h-wave", placement: "hero" })).toBe(netScript({ selector: "canvas.h-wave", placement: "hero" }));
    expect(waveScript({ selector: "canvas.pw-wave", placement: "page", intensity: 1.15 })).toBe(netScript({ selector: "canvas.pw-wave", placement: "page", intensity: 1.15 }));
  });
});
