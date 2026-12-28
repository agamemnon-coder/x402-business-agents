// One set of colours for the site, the portal, the demo and Purser OS (src/ui/family.ts, 24 Dec 2026): one file has the
// hex values, the site's tokens and the portal's palette are written from it, and every pair the design uses is readable.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSOLE_LOOK, PALETTE } from "../cloud/src/consoleLook.js";
import { FAMILY, familyTokens } from "../src/ui/family.js";
import { SITE_TOKENS } from "../src/ui/siteLook.js";

const THEMES = ["light", "dark"] as const;
const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };
/** The site's tokens of one theme, as a browser reads them. */
const site = (theme: "light" | "dark") => {
  const at = theme === "light" ? /:root \{([\s\S]*?)\n\}/ : /:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/;
  return Object.fromEntries([...at.exec(SITE_TOKENS)![1]!.matchAll(/--([a-z0-9-]+):([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
};

describe("the family's colours", () => {
  it.each(THEMES)("words pass AA on all three grounds (%s)", (theme) => {
    const f = FAMILY[theme];
    for (const ground of [f.ground, f.sheet, f.tint]) for (const word of ["ink", "ink2", "soft", "tealText", "red", "amber"] as const)
      expect(contrast(f[word], ground), `${theme} ${word} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(f.on, f.ink), "words on an ink button").toBeGreaterThanOrEqual(4.5);
  });
  it.each(THEMES)("a line that carries meaning passes 3 to 1 on the ground and on a sheet (%s)", (theme) => {
    const f = FAMILY[theme];
    for (const ground of [f.ground, f.sheet]) for (const line of ["edge", "teal", "s1", "s2", "s3"] as const)
      expect(contrast(f[line], ground), `${theme} ${line} on ${ground}`).toBeGreaterThanOrEqual(3);
  });
  it("has the same names by day and by night", () => expect(Object.keys(FAMILY.dark)).toEqual(Object.keys(FAMILY.light)));
  it("the chosen row of the night menu can be told from the menu itself", () => expect(contrast(FAMILY.dark.tint, FAMILY.dark.sheet)).toBeGreaterThan(1.1));
});

describe("one source", () => {
  it("the look of the site and of the portal hold no hex value of their own", () => {
    for (const file of ["src/ui/siteLook.ts", "cloud/src/consoleLook.ts"]) {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/@media print[^\n]*/g, "");
      expect(code.match(/#[0-9a-f]{3,8}\b/gi), file).toBeNull();
    }
  });
  it.each(THEMES)("both read the same value for the same thing (%s)", (theme) => {
    const f = FAMILY[theme], s = site(theme), p = PALETTE[theme];
    expect([s.bg, s.card, s.raise, s.line, s.text, s.muted, s.teal, s.ok, s.bad]).toEqual([f.ground, f.sheet, f.tint, f.line, f.ink, f.soft, f.teal, f.tealText, f.red]);
    expect([p.bg, p.surface, p.sunken, p.border, p.text, p.muted, p.ser1, p.accent, p.ok, p.warn]).toEqual([f.ground, f.sheet, f.tint, f.line, f.ink, f.soft, f.teal, f.tealText, f.tealText, f.red]);
  });
  it("only what was refused is red in the portal: no rule names the value itself", () => {
    // Light is set twice: for the screen, and once more for paper, which is never printed dark (27 Dec 2026).
    expect(CONSOLE_LOOK.split(FAMILY.light.red)).toHaveLength(3);
    expect(CONSOLE_LOOK.split(FAMILY.dark.red)).toHaveLength(3); // by the device, and as a person chose it
  });
  it("writes the tokens for the selectors it is given, day and night", () => {
    const css = familyTokens(".a", ".b");
    expect(css).toMatch(/^\.a \{ color-scheme: light; --ground: #eef3f4;/);
    expect(css).toContain(`.b { color-scheme: dark; --ground: ${FAMILY.dark.ground};`);
    for (const name of ["--ink-2: ", "--teal-t: ", "--ink-a: ", "--ink-b: ", "--ink-c: "]) expect(css.split(name)).toHaveLength(3);
    // The site spaces its pages with --s1 to --s6: a colour under those names would break every margin.
    expect(css).not.toMatch(/--s\d:/);
  });
});
