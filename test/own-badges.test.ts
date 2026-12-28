// Our own badges (src/ui/ownBadges.ts, npm run badges:own; 27 Dec 2026): no page of the repository waits for shields.io,
// every picture a page asks for is there and is what its name says, and the two notations are one badge.
import { describe, expect, it } from "vitest";
import { badgeFile, badgeOf, badgeOfFile, badgeSvg, ownBadges, shieldsForm, shieldsUrl } from "../src/ui/ownBadges.js";
import { badgesOwned } from "../scripts/own-badges.js";

const U = (p: string) => `https://img.shields.io/badge/${p}?style=flat-square&labelColor=0b1c2c`;

describe("the repository's badges", () => {
  it("are all here: no page asks shields.io for a fact of ours, none misses its picture, none is left over (npm run badges:own)", () => {
    expect(badgesOwned(false)).toEqual({ pages: [], missing: [], unused: [] });
  });
  it("are found from wherever the page stands, and by a whole address where the page is read outside GitHub", () => {
    const md = `![x](${U("money-test_only-46596a")})`;
    expect(ownBadges(md, "README.md")).toBe("![x](docs/assets/badges/money-test_only-46596a.svg)");
    expect(ownBadges(md, "docs/security/README.md")).toBe("![x](../assets/badges/money-test_only-46596a.svg)");
    expect(ownBadges(md, "sdk/typescript/README.md")).toContain("(https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/");
    for (const page of ["README.md", "docs/a.md", "docs/a/b.md", "sdk/python/README.md"]) { const once = ownBadges(md, page); expect(ownBadges(once, page)).toBe(once); expect(shieldsForm(once)).toBe(md); }
  });
  it("keep every sign of their words, there and back", () => {
    for (const b of [{ label: "a-b_c d", message: "894/894 refused · 95.1% (x), \"y\" & <z>", colour: "007f78" }, { label: "@claude", message: "O'Neil * 2?", colour: "46596a" }]) {
      expect(badgeOf(shieldsUrl(b).split("/badge/")[1]!.split("?")[0]!)).toEqual(b); expect(badgeOfFile(badgeFile(b))).toEqual(b); expect(badgeFile(b)).toMatch(/^[\w.~-]+\.svg$/);
      const svg = badgeSvg(b); expect(svg).not.toMatch(/<z>|<script|href|url\(/i); expect(svg).toMatch(/^<svg [^>]*role="img" aria-label="/);
    }
  });
  it("leave alone what is no static badge, and take GitHub's own for a workflow", () => {
    for (const x of ["https://img.shields.io/badge/dynamic/json?url=x", "https://img.shields.io/npm/v/purser-client", "https://img.shields.io/badge/no-colour"]) expect(ownBadges(`![x](${x})`, "README.md")).toContain(x);
    expect(ownBadges("(https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square)", "README.md")).toBe("(https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)");
  });
});
