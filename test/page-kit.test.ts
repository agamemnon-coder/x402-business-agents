// The shared drawing kit (scripts/page-kit.ts): its rules catch what GitHub's <img> would break on, and the header
// it builds links the README and the mark from any folder.
import { describe, expect, it } from "vitest";
import { badge, frame, C, pageHeader, pagePicture, stripTags, svgRules } from "../scripts/page-kit.js";

describe("page kit", () => {
  const ok = frame(C.dark, 640, 200, "A test picture with a long enough label", `<rect class="rail" x="0" y="0" width="1" height="1"/>`);
  it("a framed picture keeps every rule", () => expect(svgRules(ok)).toEqual([]));
  it("catches a script, an outside load, a duplicate attribute and a missing reduced-motion rule", () => {
    expect(svgRules(ok.replace("</svg>", "<script>x</script></svg>"))).toContain("script or event handler");
    expect(svgRules(ok.replace("</svg>", '<image href="https://x.test/a.png"/></svg>'))).toContain("loads something from outside");
    expect(svgRules(ok.replace('<rect class="rail"', '<rect fill="red" fill="blue" class="rail"')).some((b) => b.startsWith("duplicate attribute"))).toBe(true);
    expect(svgRules(ok.replace("prefers-reduced-motion: reduce", "x"))).toContain("no prefers-reduced-motion");
    // A picture that does not move needs no such rule.
    expect(svgRules('<svg role="img" aria-label="A picture that stands still"></svg>')).toEqual([]);
  });
  it("builds the header and the picture with paths relative to the page", () => {
    const h = pageHeader("docs/evidence/x.md", "Title", "One sentence.", [badge("money", "test only", "d97706", "Money: test only", "#a")], [["A", "#a"]]);
    expect(h).toContain('<a href="../../README.md">');
    expect(h).toContain('srcset="../assets/brand/purser-mark-dark.svg"');
    expect(h).toContain("\n# Title\n");
    expect(h).toContain("https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c");
    expect(pagePicture("x", "sdk/typescript", "alt text")).toContain('srcset="../../docs/assets/pages/x-dark.svg"');
  });
  it("strips nested and split tags until none is left", () => {
    expect(stripTags("a <b>bold</b> c")).toBe("a bold c");
    expect(stripTags("<scr<script>ipt>x")).toBe("x");
    expect(stripTags("a > b")).toBe("a  b");
  });
});
