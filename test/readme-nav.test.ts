// The README's contents (1 December 2026, owner: chapters that take you everywhere). 4 Dec 2026 (owner, looking at the
// README on GitHub: "remove the visual Contents navigation", the Purser Security block in its place; since 4 Dec 2026,
// later still, owner: that block too high under the pitch, the block right under the text contents): the chapter
// banners and their header (docs/assets/readme/nav-*.svg) are gone with the code that drew them, so nothing checks
// their pictures any more; the text contents stays, written by scripts/readme-nav.ts. The README carries the block as
// the script writes it, no picture of the old banners is left, and every point's link lands (a heading in this README,
// a file in the repository with its heading, or the live site).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV_CHAPTERS, navHome, navTextMarkdown } from "../scripts/readme-nav.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md");
const slug = (h: string) => `#${h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").replace(/ /g, "-")}`;
const anchorsOf = (md: string) => new Set(md.split("\n").filter((l) => /^#{1,4} /.test(l)).map((l) => slug(l.replace(/^#+ /, ""))));

describe("the README's contents", () => {
  it("is the text the script writes, and no banner of the old picture contents is left", () => {
    expect(README).toContain(`\n${navTextMarkdown()}\n`);
    expect(NAV_CHAPTERS).toHaveLength(8); // 10 Dec 2026: "Start a pilot" first
    for (const c of NAV_CHAPTERS) expect({ c: c.slug, points: c.points.length >= 4 }).toEqual({ c: c.slug, points: true });
    // 4 Dec 2026 (owner): the visual contents is gone, from the README and from the folder.
    expect(README).not.toContain("docs/assets/readme/nav-");
    expect(README).not.toMatch(/<details><summary><picture>/);
    expect(readdirSync(new URL("../docs/assets/readme/", import.meta.url)).filter((f) => f.startsWith("nav-"))).toEqual([]);
  });

  // 2 Dec 2026 (review: on a laptop Ctrl+F and GitHub's Outline cannot read text in pictures): a "Contents" heading (so the
  // Outline lists it) and one numbered line per chapter, linked to its place, with a few of its points by short name.
  it("has text contents, one line per chapter", () => {
    const text = navTextMarkdown().split("\n");
    // 11 Dec 2026 (the owner: "the README is far too busy"): folded, one line until opened.
    expect(text.slice(0, 4)).toEqual(['<details><summary><b>Contents</b></summary><div align="left">', "", "## Contents", ""]);
    expect(text.at(-1)).toBe("</div></details>");
    const items = text.filter((l) => /^\d+\. /.test(l));
    expect(items).toHaveLength(NAV_CHAPTERS.length);
    NAV_CHAPTERS.forEach((c, i) => {
      expect(items[i]!.startsWith(`${i + 1}. **[${c.title}](${navHome(c)})**: `)).toBe(true);
      expect(c.points.map((p) => p.href)).toContain(navHome(c));
      const named = [...items[i]!.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].slice(1);
      expect({ c: c.slug, n: named.length >= 3 && named.length <= 6 }).toEqual({ c: c.slug, n: true });
      for (const [, label, href] of named) expect(c.points.some((p) => p.short === label && p.href === href)).toBe(true);
      expect({ c: c.slug, short: items[i]!.replace(/\]\([^)]+\)/g, "]").length <= 110 }).toEqual({ c: c.slug, short: true }); // one line on a laptop
    });
    // The architecture map is in view under "How it works", with its line to docs/architecture.md, and the chapter that
    // names it points there.
    expect(NAV_CHAPTERS.find((c) => c.slug === "how")!.points[0]).toMatchObject({ label: "The architecture map, in this README", href: "#how-it-works" });
    const map = README.indexOf("docs/assets/anim/architecture-live-dark.svg");
    expect(map).toBeGreaterThan(README.indexOf("\n## How it works\n"));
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
});
