// The proof strip under the README's title (scripts/readme-proof-strip.ts, 17 Nov): drawn from the records, never typed.
// It is redrawn here and must equal the committed SVGs; each figure is read from its record; the README's alt text says
// what the picture shows; and, as GitHub shows it in an <img>, it carries no script and no external link, animates once,
// and reduced motion stops it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { latestVerification, proofStripSvg, STRIP_FILES, stripAlt, stripFigures, ZERO_TRUST_RECORD } from "../scripts/readme-proof-strip.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the README's proof strip", () => {
  it("is the committed SVGs, redrawn from the records (light and dark)", () => {
    // Fails if: a record changed and `npm run readme:strip` was not run.
    for (const theme of ["light", "dark"] as const) expect({ theme, same: read(STRIP_FILES[theme]) === proofStripSvg(theme) }).toEqual({ theme, same: true });
  });

  it("reads each figure from its record", () => {
    const t = JSON.parse(read("docs/assets/test-summary.json")) as { passed: number; total: number };
    const v = JSON.parse(read(latestVerification())) as { summary: string };
    const z = JSON.parse(read(ZERO_TRUST_RECORD)) as { attacks_run: number; attacks_stopped: number; attacks_where_money_moved: number };
    const f = stripFigures();
    expect(f.tests.passed).toBe(t.passed);
    expect(f.tests.total).toBe(t.total);
    expect(v.summary).toBe(`${f.verification.passed} checks passed, ${f.verification.couldNotRun} could not run here, ${f.verification.failed} failed`);
    expect(f.attacks).toMatchObject({ run: z.attacks_run, stopped: z.attacks_stopped, moved: z.attacks_where_money_moved });
    const svg = read(STRIP_FILES.light);
    for (const s of [t.passed.toLocaleString("en-US"), `>${f.verification.passed}<`, `>${f.attacks.stopped}<`, "Alta (formerly Metal)", "Test money only", "test world", "payment path"]) expect({ s, shown: svg.includes(s) }).toEqual({ s, shown: true });
  });

  // 2 Dec (one set of headline numbers): the strip's attacks are the zero-trust harness's attacks on the payment path,
  // the figure Home, /security and /proof name the same way; the red team's re-run of 20 Nov stays on /proof, off the strip.
  it("shows the zero-trust harness's attacks on the payment path in the canonical words, with their date", () => {
    const f = stripFigures();
    const alt = stripAlt();
    expect(alt).toContain(`${f.attacks.stopped} attacks on the payment path stopped, money moved in ${f.attacks.moved} (zero-trust harness, ${f.attacks.day}, test world)`);
    expect(alt).not.toMatch(/red team|\b48\b/);
    for (const theme of ["light", "dark"] as const) expect(proofStripSvg(theme)).toContain(`${f.attacks.day} · payment path · money moved in ${f.attacks.moved} · test world`);
  });

  // 13 Dec 2026: the strip is in docs/readme-in-full.md's "The proof" (read with its links from the root); the count's
  // line is on the README's front page.
  it("is shown under the title with the alt text the generator writes, linked to /proof", () => {
    const readme = readmeInFull();
    expect(readme).toContain(`<a href="https://kit11.max-31b.workers.dev/proof"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/proof-strip-dark.svg"><img src="docs/assets/readme/proof-strip-light.svg" alt="${stripAlt()}" width="100%"></picture></a>`);
    // The README's own test line says the same count.
    expect(read("README.md")).toContain(`**${stripFigures().tests.passed} tests passing**`);
  });

  it("has a title and description, no script or external link, one short animation that reduced motion stops", () => {
    for (const theme of ["light", "dark"] as const) {
      const svg = read(STRIP_FILES[theme]);
      expect(svg).toContain('<title id="t">Purser: proof from the records</title>');
      expect(svg).toMatch(/<desc id="d">[^<]{200,}<\/desc>/);
      expect(/<script|on[a-z]+=|<foreignObject|javascript:|<image/i.test(svg)).toBe(false);
      expect(/(?:xlink:)?href="(?!#)|src="|url\((?!#)|@import|="https?:\/\/(?!www\.w3\.org\/2000\/svg")/.test(svg)).toBe(false);
      expect(Buffer.byteLength(svg)).toBeLessThan(16 * 1024);
      expect(svg).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none/);
      expect(svg).not.toMatch(/infinite/);
      // Played once and done by 2 s: the latest entrance (delay + 0.5 s) and the bars (1.1 s + 0.7 s).
      const delays = [...svg.matchAll(/animation-delay:([\d.]+)s/g)].map((m) => Number(m[1]));
      expect(delays.length).toBeGreaterThanOrEqual(9);
      expect(Math.max(...delays) + 0.5).toBeLessThanOrEqual(2);
      expect(svg).toContain("animation:grow .7s cubic-bezier(.2,.7,.3,1) 1.1s both");
    }
  });
});
