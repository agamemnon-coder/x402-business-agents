// Colour by meaning on the site. 21 Dec 2026 (the owner's second design): ink, paper and one blue; amber only for what
// waits (--warn), red only for a refusal. Until then green marked a gain and a second amber what is built, not live, in two
// marked blocks of src/ui/premium.ts; both left with the look, and must not come back by hand.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREMIUM_TOKENS } from "../src/ui/premium.js";

describe("the site's tones", () => {
  const src = readFileSync(new URL("../src/ui/premium.ts", import.meta.url), "utf8");

  it("has no green and none of the old ambers, in the tokens or the source", () => {
    for (const h of ["#34d399", "#047857", "#0b7d43", "#f5a524", "#fbbf5a", "#92400e"]) expect(src.toLowerCase()).not.toContain(h);
    expect(src).not.toMatch(/--gain|--built/);
  });

  it("gives the light and the dark theme the same set of colours, each its own value", () => {
    const names = (block: string) => [...block.matchAll(/(--[a-z-]+):\s*#/g)].map((m) => m[1]!);
    const themes = PREMIUM_TOKENS.split("}").filter((b) => /--bg:#/.test(b)).map(names);
    expect(themes.length).toBeGreaterThanOrEqual(2);
    for (const t of ["--bg", "--card", "--text", "--muted", "--accent", "--on-accent", "--warn"]) for (const have of themes) expect(have).toContain(t);
  });
});
