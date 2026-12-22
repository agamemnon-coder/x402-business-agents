// Legibility (site audit, 2 Dec): /proof's stage lines were small and grey on grey, /ask's disclaimer 11 px in the
// faintest grey, and the ".purser" suffix of the company address muted beside the field. Each now reads at body
// contrast: text mixed at least 80% toward --text, or --muted at 13 px and up for the small print. (/business's
// checklists and /status's table on a phone are held in test/business-prices-owner.test.ts and test/status-checks.test.ts.)
import { describe, expect, it } from "vitest";
import { proofPage } from "../src/redesign/proof.js";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("legible small print", () => {
  it("/proof: each stage's line is near body contrast and at least 14 px", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(proofPage())![1]!;
    const rule = /\.ps-line \{([^}]*)\}/.exec(css)![1]!;
    expect(Number(/font-size: ([\d.]+)px/.exec(rule)![1])).toBeGreaterThanOrEqual(14); // 21 Dec 2026: the site's sizes are whole; nothing under 14 px
    expect(rule).toMatch(/color: color-mix\(in srgb, var\(--text\) 8\d%, var\(--bg\)\)/);
  });

  it("/ask: the disclaimer under the box is at least 14 px in --muted, never --faint", () => {
    const src = read("cloud/src/ask/page.ts");
    const foots = [...src.matchAll(/\.foot\{([^}]*)\}/g)].map((m) => m[1]!);
    expect(foots.length).toBeGreaterThan(0);
    for (const f of foots) {
      expect(f).toMatch(/color:\s*var\(--muted\)/);
      expect(Number(/font-size:\s*([\d.]+)px/.exec(f)![1])).toBeGreaterThanOrEqual(14);
    }
  });

  it("the company address's suffix (.purser) reads in the text colour", () => {
    const sign = read("cloud/src/signInLook.ts"), con = read("cloud/src/console.ts");
    expect(/\.signed-out \.auth \.addr span \{[^}]*color: var\(--text\)/.test(sign)).toBe(true);
    expect(/\.addr span \{[^}]*color: var\(--text\)/.test(con)).toBe(true);
  });
});
