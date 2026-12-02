// The README's contents (1 December 2026, owner: clickable chapters that unfold into points, "enterprise, high-end
// fintech grade"): a header strip and seven chapters drawn by scripts/readme-nav-svg.ts, dark and light. Each file is
// what the script draws; the README carries the block as the script writes it; every point's link lands (a heading in
// this README, a file in the repository with its heading, or the live site); each figure is its record's; and the
// SVGs follow the README's rules for animated pictures: no script, nothing outside, reduced motion stops them, small.
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV_CHAPTERS, NAV_HEAD, NAV_HEAD_WIDE, glance, navFile, navMarkdown, navSvgs, navWideFile } from "../scripts/readme-nav-svg.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md");
const slug = (h: string) => `#${h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replace(/ /g, "-")}`;
const anchorsOf = (md: string) => new Set(md.split("\n").filter((l) => /^#{1,4} /.test(l)).map((l) => slug(l.replace(/^#+ /, ""))));

describe("the README's contents", () => {
  it("is what the script draws, and the README carries the block as the script writes it", () => {
    for (const [f, svg] of Object.entries(navSvgs())) expect({ f, same: read(f) === svg }).toEqual({ f, same: true });
    expect(README).toContain(`\n${navMarkdown()}\n`);
    expect(NAV_CHAPTERS.map((c) => c.n)).toEqual(["01", "02", "03", "04", "05", "06", "07"]);
    for (const c of NAV_CHAPTERS) expect({ c: c.slug, points: c.points.length >= 4 }).toEqual({ c: c.slug, points: true });
  });

  // 2 Dec 2026 (owner: "it is not clear that this is the table of contents"): "Contents" as the header's title with what
  // to do under it; on a laptop (wider than 600 pixels) each chapter is one line of an index: its number, its title, its
  // first points by name, its key fact and how many points it opens to. The phone keeps its large banners.
  it("reads as a table of contents, on a laptop and on a phone", () => {
    for (const th of ["dark", "light"] as const) for (const f of [NAV_HEAD(th), NAV_HEAD_WIDE(th)]) {
      expect(read(f)).toContain(">Contents</text>");
      expect(read(f)).toContain(`${NAV_CHAPTERS.length} chapters</tspan> · tap one to open its points`);
      expect(read(f)).not.toContain("CONTENTS · TAP A CHAPTER");
    }
    for (const c of NAV_CHAPTERS) {
      const wide = read(navWideFile(c.slug, "dark"));
      expect({ c: c.slug, names: glance(c).length >= 2 }).toEqual({ c: c.slug, names: true });
      for (const n of glance(c)) expect(wide).toContain(n.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
      expect(wide).toContain(`>${c.points.length} points</text>`);
      expect(navMarkdown()).toContain(`<source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="${navWideFile(c.slug, "dark")}"><source media="(min-width:601px)" srcset="${navWideFile(c.slug, "light")}"><source media="(prefers-color-scheme:dark)" srcset="${navFile(c.slug, "dark")}"><img src="${navFile(c.slug, "light")}"`);
    }
    // The architecture map is in view under "How it works", with its line to docs/architecture.md, and the chapter that
    // names it points there.
    expect(NAV_CHAPTERS.find((c) => c.slug === "how")!.points[0]).toMatchObject({ label: "The architecture map, in this README", href: "#how-it-works" });
    const at = README.indexOf("\n## How it works\n"), map = README.indexOf("docs/assets/anim/architecture-live-dark.svg");
    expect(map).toBeGreaterThan(at);
    expect(map).toBeLessThan(README.indexOf("\n| 1 · The agent asks |"));
    expect(README.slice(map, README.indexOf("\n| 1 · The agent asks |"))).toContain("](docs/architecture.md)");
  });

  it("every point lands", () => {
    const own = anchorsOf(README);
    for (const c of NAV_CHAPTERS) for (const p of c.points) {
      const where = `${c.slug}: ${p.label}`;
      if (p.href.startsWith("https://")) { expect({ where, site: p.href.startsWith("https://kit11.max-31b.workers.dev/") }).toEqual({ where, site: true }); continue; }
      if (p.href.startsWith("#")) { expect({ where, ok: own.has(p.href) }).toEqual({ where, ok: true }); continue; }
      const [file, hash] = p.href.split("#") as [string, string | undefined];
      expect({ where, exists: existsSync(new URL(`../${file}`, import.meta.url)) }).toEqual({ where, exists: true });
      if (hash) expect({ where, ok: anchorsOf(read(file)).has(`#${hash}`) }).toEqual({ where, ok: true });
      if (file.endsWith("/")) expect(statSync(new URL(`../${file}`, import.meta.url)).isDirectory()).toBe(true);
    }
  });

  it("says only what the records say", () => {
    const m = /(\d+) attacks run, (\d+) stopped/.exec(read("docs/zero-trust.md"))!;
    expect(NAV_CHAPTERS.find((c) => c.slug === "proof")!.fact).toBe(`${m[2]} of ${m[1]} attacks stopped`);
    expect(NAV_CHAPTERS.find((c) => c.slug === "verify")!.fact).toBe("3 commands");
    expect(README).toContain("\n## Verify it yourself in 3 commands\n");
    const version = (JSON.parse(read("package.json")) as { version: string }).version;
    // v1.6.1 (2 Dec 2026): its tag is annotated but not signed (made without the maintainer's key); the release's files
    // are still attested with Sigstore and SLSA provenance, so the banner says "attested", not "signed".
    expect(NAV_CHAPTERS.find((c) => c.slug === "project")!.fact).toBe(`v${version} · attested release`);
    expect(read("SECURITY.md")).toContain("v1.6.0");
  });

  it("has no script, nothing outside, an animation reduced motion stops, valid attributes, and stays small", () => {
    const files = [...NAV_CHAPTERS.flatMap((c) => [navFile(c.slug, "dark"), navFile(c.slug, "light"), navWideFile(c.slug, "dark"), navWideFile(c.slug, "light")]), NAV_HEAD("dark"), NAV_HEAD("light"), NAV_HEAD_WIDE("dark"), NAV_HEAD_WIDE("light")];
    expect([...files].sort()).toEqual(Object.keys(navSvgs()).sort());
    for (const f of files) {
      const svg = read(f);
      expect({ f, script: /<script|on[a-z]+=|<foreignObject|javascript:/i.test(svg) }).toEqual({ f, script: false });
      expect({ f, external: /(?:xlink:)?href="(?!#)|src="|url\((?!#)|@import|="https?:\/\/(?!www\.w3\.org\/2000\/svg")/.test(svg) }).toEqual({ f, external: false });
      expect(svg).toMatch(/@keyframes/);
      expect(svg).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
      expect({ f, twice: /<[^>]*\s(fill|stroke)="[^"]*"[^>]*\s\1="/.test(svg) }).toEqual({ f, twice: false }); // an attribute twice is not XML: the picture would not show
      expect(Buffer.byteLength(svg)).toBeLessThan((f.includes("nav-head-") ? 40 : 10) * 1024); // the header carries the Earth's land dots
    }
  });
});
