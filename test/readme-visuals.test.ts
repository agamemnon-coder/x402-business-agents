// The README's pictures (13 Dec 2026, Max: "it still feels so simple and ugly ... really upgrade it"), drawn by
// scripts/readme-visuals.ts: the committed files are what it draws; each keeps the rules of a picture GitHub shows in an
// <img> (no script, nothing from outside, reduced motion, a label); Purser's colours only, never green, red only for the
// refusal; every card links a document that is there; every figure is its record's; the README shows every one, dark
// and light; the screenshots stay small.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { svgRules } from "../scripts/page-kit.js";
import { BUTTONS, DIR, HERO_PITCH, cards, readmeVisuals, tiles } from "../scripts/readme-visuals.js";
import { DESIGN_PARTNER_URL, FILM_URL, IDEA } from "../src/config/brand.js";
import { liveRunCount } from "../src/redesign/runs.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const there = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const README = read("README.md");
const GREEN = /#(?:34d399|3ccf82|0b7d43|5ee0a0|14935a|0a7a46|10b981|047857|15803d|22c55e|16a34a|059669|6ee7b7|4ade80|86efac|a7f3d0|14b8a6|1a7f37|3fb950|2ea043)\b/i;
const ALLOWED = new Set(["#020814", "#071433", "#0b1a3a", "#081530", "#ffffff", "#b6c6e6", "#8494b8", "#a8c6ff", "#6ea0ff", "#5996f9", "#ff6b70", "#f7faff", "#e9f1ff", "#f4f8ff", "#0b1020", "#40506e", "#6a7a99", "#3f7fe8", "#2b5bd7", "#c5363c", "#0b1220", "#cfe0ff"]);

describe("the README's pictures (scripts/readme-visuals.ts)", () => {
  const drawn = readmeVisuals();

  it("are the committed files, every one (run npm run readme:visuals if not)", () => {
    expect(readdirSync(new URL(`../${DIR}/`, import.meta.url)).map((f) => `${DIR}/${f}`).sort()).toEqual(Object.keys(drawn).sort());
    for (const [f, s] of Object.entries(drawn)) expect({ f, same: read(f) === s }).toEqual({ f, same: true });
  });

  it("keep the rules of a picture in an <img>, in Purser's colours: never green, red only for the refusal", () => {
    for (const [f, s] of Object.entries(drawn)) {
      expect({ f, bad: svgRules(s, 24_000) }).toEqual({ f, bad: [] });
      expect({ f, green: GREEN.exec(s)?.[0] ?? null }).toEqual({ f, green: null });
      const off = [...new Set([...s.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()))].filter((h) => !ALLOWED.has(h));
      expect({ f, off }).toEqual({ f, off: [] });
      const red = /#(?:ff6b70|c5363c)/i.test(s);
      expect({ f, red }).toEqual({ f, red: /architecture-/.test(f) });
    }
  });

  it("say the title and the pitch as every surface does", () => {
    expect(HERO_PITCH.join(" ")).toBe(IDEA);
    for (const t of ["dark", "light"]) for (const l of HERO_PITCH) expect(drawn[`${DIR}/hero-${t}.svg`]).toContain(l.replace(/'/g, "&#39;"));
  });

  it("link each card and button to something real, and each card's line fits its card", () => {
    for (const k of cards()) {
      expect({ k: k.slug, there: there(k.href.split("#")[0]!) }).toEqual({ k: k.slug, there: true });
      expect(README).toContain(`<a href="${k.href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${DIR}/card-${k.slug}-dark.svg">`);
    }
    expect(BUTTONS.map((b) => b.href)).toEqual(["https://kit11.max-31b.workers.dev/try", FILM_URL, DESIGN_PARTNER_URL]);
  });

  it("read every figure from its record", () => {
    const [t, r, z, m] = tiles();
    const sum = JSON.parse(read("docs/assets/test-summary.json")) as { passed: number };
    expect(t!.big).toBe(sum.passed.toLocaleString("en-US"));
    expect(r!.big).toBe(String(liveRunCount()));
    const zt = JSON.parse(read("docs/zero-trust/report.json")) as { attacks_run: number; attacks_stopped: number };
    expect(z!.big).toBe(`${zt.attacks_stopped}/${zt.attacks_run}`);
    const tm = (JSON.parse(read("docs/evidence/tamper-matrix.json")) as { totals: { tried: number; refused: number } }).totals;
    expect(m!.big).toBe(`${tm.refused}/${tm.tried}`);
    const dafny = (JSON.parse(read("docs/badges/dafny.json")) as { message: string }).message;
    expect(cards().find((k) => k.slug === "dafny")!.line).toBe(`Dafny: ${dafny}`);
    expect(read("docs/evidence/mutation-testing.md")).toContain(cards().find((k) => k.slug === "mutation")!.line.replace(/ of .*/, ""));
    expect(read(cards().find((k) => k.slug === "evals")!.href.replace(/\.md$/, ".json"))).toContain('"held_out": true');
  });

  it("are all shown in the README, dark and light", () => {
    for (const f of Object.keys(drawn)) {
      const base = f.replace(/-(dark|light)\.svg$/, "");
      expect({ base, shown: README.includes(`srcset="${base}-dark.svg"><img src="${base}-light.svg"`) }).toEqual({ base, shown: true });
    }
  });
});

describe("the README's screenshots (npm run readme:shots -- --strip)", () => {
  it("are the strip's three, from a local build, small", () => {
    let bytes = 0;
    // Not imported: scripts/readme-shots.ts starts a browser's worth of set-up when loaded; its source names each file.
    for (const f of ["shot-try.webp", "shot-cloud.webp", "shot-phone.webp"]) {
      expect(read("scripts/readme-shots.ts")).toContain(`file: "${f}"`);
      expect(README).toContain(`src="docs/assets/readme/${f}"`);
      bytes += statSync(new URL(`../docs/assets/readme/${f}`, import.meta.url)).size;
    }
    bytes += statSync(new URL("../docs/assets/readme/try-phone.webp", import.meta.url)).size;
    expect(bytes).toBeLessThan(1_500_000);
  });
});
