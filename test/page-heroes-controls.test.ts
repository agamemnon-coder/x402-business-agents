// The "controls" pages' headers and pictures (2 December 2026, owner: tighter pages with true badges and an animated
// picture the GitHub app shows): scripts/page-heroes/controls.ts draws one picture per page; each file is what it draws,
// each page shows its picture right under its header, every figure in a picture is counted again here from the page or
// workflow it comes from, and every badge and jump link in the headers lands on a file or heading that exists.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { stripTags, svgRules } from "../scripts/page-kit.js";
import { FACTS, PAGES, REUSED, ZONES, pageSvgs, pictureFor } from "../scripts/page-heroes/controls.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

/** A page with its badges as shields.io's addresses: the notation these rules are written in (src/ui/ownBadges.ts). */
const read = (p: string) => shieldsForm(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const ALL = [...PAGES.map((p) => p.page), ...REUSED.map((r) => r.page)];

/** GitHub's heading anchors in a Markdown file (as test/docs-look.test.ts computes them). */
function anchors(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    let plain = h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"), before: string;
    do { before = plain; plain = stripTags(plain); } while (plain !== before);
    const base = plain.replace(/[<>*`]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    out.add(k ? `${base}-${k}` : base);
  }
  return out;
}

/** A header's badges (alt, image, link) and its jump links, from the centred block. */
function header(md: string) {
  const head = md.slice(0, md.indexOf("</div>"));
  const badges = [...head.matchAll(/\[!\[([^\]]+)\]\(([^)]+)\)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1]!, img: m[2]!, href: m[3]! }));
  const jumpLine = head.trim().split("\n").filter(Boolean).at(-1)!;
  const jumps = [...jumpLine.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ text: m[1]!, href: m[2]! }));
  return { head, badges, jumps };
}

/** Does a relative link from a page land on a file, and on a heading when it names one? */
function lands(page: string, href: string): boolean {
  if (/^https?:/.test(href)) return true;
  const [raw, anchor] = href.split("#", 2) as [string, string | undefined];
  const dest = raw ? posix.join(posix.dirname(page), raw) : page;
  if (!exists(dest)) return false;
  return !anchor || !dest.endsWith(".md") || anchors(read(dest)).has(anchor);
}

const mermaid = (md: string) => [...md.matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

describe("the controls pages' pictures and headers", () => {
  it("the files are what the script draws", () => {
    for (const [f, svg] of Object.entries(pageSvgs())) expect({ f, same: exists(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("each page shows its picture right under its header, and the paths resolve", () => {
    for (const p of PAGES) {
      const lines = read(p.page).split("\n"), pic = pictureFor(p);
      expect({ page: p.page, line: lines[lines.indexOf(p.after) + 2] }).toEqual({ page: p.page, line: pic });
      for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: exists(posix.join(posix.dirname(p.page), src)) }).toEqual({ src, there: true });
    }
    // docs/how-it-works.md shows the system map scripts/docs-anim.ts draws (test/docs-anim.test.ts holds its alt text).
    for (const r of REUSED) {
      const lines = read(r.page).split("\n"), rel = (t: string) => posix.relative(posix.dirname(r.page), `${r.file}-${t}.svg`);
      expect(lines[lines.indexOf(r.after) + 2]).toMatch(new RegExp(`^<picture><source media="\\(prefers-color-scheme: dark\\)" srcset="${rel("dark")}"><img src="${rel("light")}" alt="`));
      for (const t of ["dark", "light"]) expect(exists(`${r.file}-${t}.svg`)).toBe(true);
    }
  });

  it("every picture keeps the kit's rules and animates", () => {
    for (const [f, svg] of Object.entries(pageSvgs())) {
      expect({ f, broken: svgRules(svg) }).toEqual({ f, broken: [] });
      expect(svg).toMatch(/@keyframes/);
    }
  });

  it("every Mermaid block on these pages comes after a picture, so the GitHub app shows a picture, not only code", () => {
    for (const page of ALL) {
      const md = read(page);
      for (const m of mermaid(md)) expect({ page, picFirst: md.indexOf("<picture>", md.indexOf("</div>")) < md.indexOf(m) }).toEqual({ page, picFirst: true });
    }
  });

  it("docs/security.md: the zones are its Mermaid subgraphs, the attacks its STRIDE rows", () => {
    const md = read("docs/security.md");
    const subgraphs = mermaid(md).flatMap((m) => [...m.matchAll(/^\s*subgraph \w+\["([^"]+)"\]/gm)].map((x) => x[1]!));
    expect(subgraphs.length).toBe(FACTS.security.zones);
    expect(ZONES.map((z) => z.mermaid).sort()).toEqual([...subgraphs].sort());
    const rows = md.split("\n").filter((l) => /^\| \d+[a-z]? \| .* \| [STRIDE](, [STRIDE])* \| /.test(l)).length;
    expect(rows).toBe(FACTS.security.attacks);
    expect(header(md).head).toContain(`/badge/threat_model-STRIDE_%C2%B7_${rows}_attacks-`);
  });

  it("docs/controls.md: the bars and the areas are its tables' own counts", () => {
    const md = read("docs/controls.md"), areas: [string, number][] = [];
    const yes = { Implemented: 0, Tested: 0, Deployed: 0, "Independently verified": 0 } as Record<string, number>;
    let section = "", cols: string[] | null = null;
    for (const line of md.split("\n")) {
      if (line.startsWith("## ")) { section = line.slice(3); cols = null; continue; }
      if (line.startsWith("| # | Control | How it works | Implemented")) { cols = line.slice(1, -1).split("|").map((c) => c.trim()); areas.push([section, 0]); continue; }
      if (!cols || line.startsWith("|---")) continue;
      if (!line.startsWith("|")) { cols = null; continue; }
      const cells = line.trim().slice(1, -1).split(" | ").map((c) => c.trim());
      areas.at(-1)![1]++;
      for (const k of Object.keys(yes)) if (cells[cols.indexOf(k)]!.startsWith("✅")) yes[k]!++;
    }
    const f = FACTS.controls;
    expect({ controls: areas.reduce((a, [, n]) => a + n, 0), ...yes }).toEqual({ controls: f.controls, Implemented: f.implemented, Tested: f.tested, Deployed: f.deployed, "Independently verified": f.verified });
    expect(areas.map(([, n]) => n)).toEqual(f.areas.map(([, , n]) => n));
    for (const [i, [id, name]] of f.areas.entries()) {
      const heading = areas[i]![0].toLowerCase();
      expect({ heading, ok: (id ? heading.startsWith(id.toLowerCase() + " ") : true) && heading.includes(name.split(" ")[0]!.replace(/s$/, "").slice(0, 6)) }).toEqual({ heading, ok: true });
    }
  });

  it("docs/security/asvs-l2.md: the columns are its summary table", () => {
    const md = read("docs/security/asvs-l2.md");
    const rows = md.split("\n").filter((l) => /^\| V\d+ /.test(l)).map((l) => l.trim().slice(1, -1).split(" | ").map((c) => c.trim()));
    expect(rows.map((r) => [r[0]!.split(" ")[0]!, Number(r[1]), Number(r[2])])).toEqual(FACTS.asvs.chapters);
    const sum = (i: number) => rows.reduce((a, r) => a + Number(r[i]), 0);
    expect({ pass: sum(1), fail: sum(2), na: sum(3), total: sum(4) }).toEqual({ pass: FACTS.asvs.pass, fail: FACTS.asvs.fail, na: FACTS.asvs.na, total: FACTS.asvs.total });
  });

  it("docs/security/openssf-gold.md: the tiles are its criteria headings, in order, and the ladder its own words", () => {
    const md = read("docs/security/openssf-gold.md"), f = FACTS.gold;
    const crit = [...md.matchAll(/^#### `([a-zA-Z0-9_]+)` \((?:MUST|SHOULD|SUGGESTED)\): \*\*(Met|Unmet|N\/A)\*\*/gm)].map((m) => ({ id: m[1]!, status: m[2]! }));
    expect(crit.map((c) => c.id)).toEqual(f.order);
    expect(crit.filter((c) => c.status === "Unmet").map((c) => c.id)).toEqual(f.unmetIds);
    expect({ criteria: crit.length, met: crit.filter((c) => c.status === "Met").length, na: crit.filter((c) => c.status === "N/A").length }).toEqual({ criteria: f.criteria, met: f.met, na: f.na });
    expect(f.unmet).toBe(f.unmetIds.length);
    expect(md).toContain(`[${f.project}](https://www.bestpractices.dev/projects/${f.project})`);
    expect(md).toContain("at the *silver* level\nsince 19 November 2026");
    expect(crit[0]).toEqual({ id: "achieve_silver", status: "Met" });
  });

  it("docs/security/release-verification.md: the jobs, the generator and the nightly time are the workflows'", () => {
    const rel = read(".github/workflows/release.yml"), ver = read(".github/workflows/release-verify.yml"), f = FACTS.release;
    const jobs = (y: string) => [...y.slice(y.indexOf("\njobs:\n")).matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((m) => m[1]!);
    expect(jobs(rel).filter((j) => (f.jobs as readonly string[]).includes(j))).toEqual(f.jobs);
    expect(jobs(ver)).toEqual(f.verifyJobs);
    expect(rel).toContain(`/.github/workflows/${f.generator}@`);
    expect(rel).toContain("git archive --format=tar.gz");
    expect(rel).toContain("npm sbom --sbom-format cyclonedx");
    expect(ver).toContain(`- cron: "${f.cron}"`);
    const [min, hour] = f.cron.split(" ");
    expect(f.nightly).toBe(`${hour!.padStart(2, "0")}:${min!.padStart(2, "0")} UTC`);
    expect(ver).toContain("--source-tag");
    for (const s of ["scripts/release-gate.ts", "scripts/release-reproduce.sh"]) expect(exists(s)).toBe(true);
  });

  for (const page of ALL) it(`${page}: the header has 3 to 12 badges and 3 to 6 jump links, each landing on a file or heading`, () => {
    const { badges, jumps } = header(read(page));
    expect(badges.length).toBeGreaterThanOrEqual(3);
    // 2 Dec (owner: "voeg badges toe"): a second row may hold CI, CodeQL, fuzzing and the like.
    expect(badges.length).toBeLessThanOrEqual(12);
    expect(jumps.length).toBeGreaterThanOrEqual(3);
    expect(jumps.length).toBeLessThanOrEqual(6);
    for (const b of badges) expect({ page, badge: b.alt, lands: lands(page, b.href) }).toEqual({ page, badge: b.alt, lands: true });
    for (const j of jumps) expect({ page, jump: j.text, lands: lands(page, j.href) }).toEqual({ page, jump: j.text, lands: true });
    for (const w of badges.map((b) => /actions\/workflows\/([^/]+\.yml)\/badge\.svg/.exec(b.img)?.[1]).filter(Boolean)) expect({ w, there: exists(`.github/workflows/${w}`) }).toEqual({ w, there: true });
  });

  it("the badges that state a fact name what the repository holds", () => {
    expect(read(".github/workflows/release.yml")).toContain("cyclonedx");
    expect(header(read("docs/security/release-verification.md")).head).toContain("/badge/SBOM-CycloneDX_%C2%B7_in_the_release-");
    expect(exists(".github/workflows/scorecard.yml")).toBe(true);
    // openssf-gold's SLSA badge says verified: the release page records slsa-verifier passing, and the nightly job exists.
    expect(read("docs/security/release-verification.md")).toContain("PASSED: SLSA verification passed");
    expect(header(read("docs/security/openssf-gold.md")).head).not.toContain("from_the_next_release_on");
    // how-it-works' rails badge: the sandbox and the testnet, as the page says.
    const how = read("docs/how-it-works.md");
    expect(header(how).head).toContain("/badge/rails-Airwallex_sandbox_%C2%B7_Alta_testnet-");
    expect(how).toMatch(/Airwallex[\s\S]*sandbox/);
  });
});
