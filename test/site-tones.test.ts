// Colour by meaning on the site (13 Dec 2026, Max): blues for structure and identity, red for refusal and negative money,
// green only for money's gain, amber only for what is built, not live (simulated, sandbox only, test money, staged).
// src/ui/premium.ts keeps green and amber in two marked blocks, as Purser Cloud's console does (test/console-clean.test.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PREMIUM_CSS, PREMIUM_TOKENS, TONES_CSS } from "../src/ui/premium.js";
import { INSTRUMENT_CSS } from "../src/redesign/instrument.js";

const blocks = (css: string, name: string) => [...css.matchAll(new RegExp(`${name}-START \\*/([\\s\\S]*?)/\\* ${name}-END`, "g"))].map((m) => m[1]!);
const GREENS = ["#34d399", "#047857"], AMBERS = ["#f5a524", "#fbbf5a", "#92400e"];

describe("the site's tones", () => {
  const src = readFileSync(new URL("../src/ui/premium.ts", import.meta.url), "utf8");
  const money = blocks(src, "MONEY-TONES").join("\n"), built = blocks(src, "BUILT-NOT-LIVE").join("\n");
  const rest = src.replace(/MONEY-TONES-START \*\/[\s\S]*?\/\* MONEY-TONES-END/g, "").replace(/BUILT-NOT-LIVE-START \*\/[\s\S]*?\/\* BUILT-NOT-LIVE-END/g, "");

  it("green only in the money block, amber only in the built-not-live block", () => {
    expect([...money.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0]).every((h) => GREENS.includes(h.toLowerCase()))).toBe(true);
    expect([...built.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0]).every((h) => AMBERS.includes(h.toLowerCase()))).toBe(true);
    for (const h of [...GREENS, ...AMBERS]) expect(rest.toLowerCase()).not.toContain(h);
    expect(rest).not.toMatch(/var\(--gain|var\(--built/);
  });

  it("puts amber only on tags that say test money, sandbox, simulated or recorded, and green only on a gain", () => {
    for (const rule of blocks(TONES_CSS, "BUILT-NOT-LIVE").join("").split("}").filter((r) => r.includes("var(--built"))) expect(rule.split("{")[0]!).toMatch(/in-tag|pn-tag|pill\.note|pill\.run|chip\.sim|bl-tag|is-built/);
    for (const rule of blocks(TONES_CSS, "MONEY-TONES").join("").split("}").filter((r) => r.includes("var(--gain"))) expect(rule.split("{")[0]!.trim()).toBe(":root .is-gain");
    expect(PREMIUM_CSS).toContain("--gain: #34d399;");
    expect(PREMIUM_CSS).toContain("--built: #f5a524;");
    // In the page's last style, so the shared base style (and Purser Cloud's header) keeps its bytes.
    expect(PREMIUM_TOKENS).not.toMatch(/--gain|--built/);
  });

  it("draws the instrument in blues, its refusal in red: no green, no amber", () => {
    expect(INSTRUMENT_CSS).not.toMatch(/--gain|--built|#34d399|#f5a524|#fbbf5a/i);
    expect(INSTRUMENT_CSS).toMatch(/\.vl-refused \.vl-r \{ color: var\(--bad\)/);
  });
});
