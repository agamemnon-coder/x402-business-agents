// The README's pictures, in the site's look since 22 Dec 2026 (scripts/readme-visuals.ts, scripts/readme-hero.ts): the
// committed files are what it draws; each keeps the rules of a picture GitHub shows in an <img> (no script, nothing from
// outside, words as outlines, a label); the site's colours only, red only where something is refused; only the hero moves,
// and it has a still version; every card links something that is there; every figure is its record's; the README's blocks
// are the ones the script writes; the product's pictures are labelled and small.
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { C, svgRules } from "../scripts/page-kit.js";
import { HERO_MAX, HERO_SAYS } from "../scripts/readme-hero.js";
import { BUTTONS, DIR, PRODUCT, cards, productFile, readmeBlocks, readmeVisuals, tiles, withReadmeBlocks } from "../scripts/readme-visuals.js";
import { DESIGN_PARTNER_URL, FILM_URL, HERO } from "../src/config/brand.js";
import { HOME_LEAD } from "../src/redesign/home.js";
import { liveRunCount } from "../src/redesign/runs.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const there = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const README = read("README.md");
describe("the README's pictures (scripts/readme-visuals.ts)", () => {
  const drawn = readmeVisuals();

  it("are the committed files, every one (run npm run readme:visuals if not)", () => {
    expect(readdirSync(new URL(`../${DIR}/`, import.meta.url)).map((f) => `${DIR}/${f}`).sort()).toEqual(Object.keys(drawn).sort());
    for (const [f, s] of Object.entries(drawn)) expect({ f, same: read(f) === s }).toEqual({ f, same: true });
  });

  it("keep the rules of a picture in an <img>; red only where something is refused; only the hero moves", () => {
    for (const [f, s] of Object.entries(drawn)) {
      const hero = f.startsWith(`${DIR}/hero-`), theme = /dark/.test(f) ? "dark" : "light";
      expect({ f, bad: svgRules(s, hero ? HERO_MAX : 64_000) }).toEqual({ f, bad: [] });
      expect({ f, text: /<text\b/.test(s) }).toEqual({ f, text: false }); // no font of the reader's: every word is an outline
      expect({ f, moves: /@keyframes|<animate/.test(s) }).toEqual({ f, moves: hero && !f.endsWith("-still.svg") });
      if (!hero) expect({ f, red: s.includes(C[theme].bad) }).toEqual({ f, red: /architecture-/.test(f) });
    }
  });

  it("say the title and the line under it as Home does, and claim only the signature the record holds", () => {
    expect(HERO_SAYS).toContain(HERO);
    expect(HERO_SAYS).toContain(HOME_LEAD);
    expect(HERO_SAYS).toContain("Test money only.");
    // The hero's payment is the recorded walk's, signed with a passkey alone: nothing on it says post-quantum.
    for (const [f, s] of Object.entries(drawn)) if (f.startsWith(`${DIR}/hero-`)) expect(s).not.toMatch(/post-quantum/i);
    expect(HERO_SAYS).not.toMatch(/post-quantum/i);
  });

  it("link each card and button to something real; at most six cards", () => {
    expect(cards().length).toBeLessThanOrEqual(6);
    for (const k of cards()) {
      const [file, at] = k.href.split("#");
      if (file) expect({ k: k.slug, there: there(file) }).toEqual({ k: k.slug, there: true });
      else expect(README.split("\n").some((l) => l.startsWith("## ") && l.slice(3).toLowerCase().replace(/ /g, "-") === at)).toBe(true);
      expect(README).toContain(`<a href="${k.href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${DIR}/card-${k.slug}-dark.svg">`);
    }
    expect(BUTTONS.map((b) => b.href)).toEqual(["https://purseragent.com/try", FILM_URL, DESIGN_PARTNER_URL]);
  });

  it("read every figure from its record", () => {
    const [t, r, z, m] = tiles();
    const sum = JSON.parse(read("docs/assets/test-summary.json")) as { passed: number };
    expect(t!.big).toBe(sum.passed.toLocaleString("en-US"));
    expect(r!.big).toBe(String(liveRunCount()));
    const rt = redTeamRun(); // 21 Dec 2026: one count of attacks everywhere
    expect(z!.big).toBe(`${rt.stopped}/${rt.run}`);
    const tm = (JSON.parse(read("docs/evidence/tamper-matrix.json")) as { totals: { tried: number; refused: number } }).totals;
    expect(m!.big).toBe(`${tm.refused}/${tm.tried}`);
  });

  it("are all shown in the README, in the blocks the script writes", () => {
    for (const f of Object.keys(drawn)) expect({ f, shown: README.includes(f) }).toEqual({ f, shown: true });
    expect(Object.keys(readmeBlocks())).toEqual(["hero", "buttons", "cards", "architecture", "demo", "product", "proof"]);
    expect(withReadmeBlocks(README)).toBe(README);
  });
});

describe("the README's pictures of the product (npm run readme:shots -- --product)", () => {
  it("are six, light and dark, small, each labelled a local build with test money and made-up companies", () => {
    let bytes = 0;
    expect(PRODUCT).toHaveLength(6);
    for (const x of PRODUCT) for (const theme of ["light", "dark"] as const) {
      const f = `docs/assets/readme/${productFile(x.base, theme)}`;
      expect(README).toContain(f);
      expect(README).toContain(`alt="${x.alt} (a local build; test money, made-up companies)"`);
      bytes += statSync(new URL(`../${f}`, import.meta.url)).size;
    }
    expect(bytes).toBeLessThan(1_500_000);
    expect(README).toContain("A local build, 22 December 2026: test money, made-up companies, a virtual test passkey.");
  });
});
