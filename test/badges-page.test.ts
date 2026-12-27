// The badges and charts (30 Nov 2026, the owner asked for the awesome-github-badges and shieldcn badges): the full set
// is docs/badges.md ("Project health"), the README keeps one row of them. Offline, every badge and chart image on the
// two pages comes from an allowed host, points at this repository (its files, its workflows, its own sites, its OpenSSF
// project or its maintainer's account), names a workflow that exists, and has an alt text. Whether each one renders a
// value today is scripts/badges-check.ts's job (the network; nightly in .github/workflows/badges.yml).
import { existsSync, readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { allBadges, badgesIn, fails, fromGitHubStats, NO_VALUE, PAGES, REPO_SLUG, shieldcnJson, svgText, type Badge, type Result } from "../scripts/badges-check.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

/** A page with its badges as shields.io's addresses: the notation these rules are written in (src/ui/ownBadges.ts). */
const read = (p: string) => shieldsForm(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const badges = allBadges(read);
const OWNER = REPO_SLUG.split("/")[0]!;

/** The hosts a badge or chart may come from. github.com only for GitHub's own workflow badges. */
const HOSTS = new Set(["img.shields.io", "shieldcn.dev", "api.scorecard.dev", "www.bestpractices.dev", "slsa.dev", "github.com"]);
/** The project's own public test sites (Mozilla Observatory's grade is of them). */
const OWN_SITES = ["purseragent.com", "kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"];

/** Does the badge point at this repository? Its URL names the repository (also inside an encoded query: a file on main,
 * the GitHub API), or it is the project's OpenSSF Best Practices entry, a grade of its own sites, the maintainer
 * account's commit chart, the official SLSA level image linked to the release verification, or a static badge whose
 * link is a file in this repository or one of its own sites. */
function pointsHere(b: Badge): boolean {
  const u = new URL(b.url), decoded = decodeURIComponent(b.url);
  if (decoded.includes(REPO_SLUG)) return true;
  if (u.hostname === "www.bestpractices.dev") return u.pathname === "/projects/16923/badge";
  // 4 Dec 2026: the OpenSSF Best Practices badge as a static shields.io badge (bestpractices.dev's own image showed
  // broken on GitHub), still linking the project's entry.
  if (u.hostname === "img.shields.io" && /^\/badge\/openssf_best_practices-silver-[0-9a-f]{6}$/i.test(u.pathname)) return b.link === "https://www.bestpractices.dev/projects/16923";
  if (u.hostname === "img.shields.io" && u.pathname.startsWith("/mozilla-observatory/grade/")) return OWN_SITES.includes(u.pathname.split("/").pop()!);
  if (u.hostname === "shieldcn.dev" && u.pathname === `/chart/github/commits/${OWNER}.svg`) return true;
  if (u.hostname === "slsa.dev") return u.pathname === "/images/gh-badge-level3.svg" && /release-verification\.md#slsa-build-level-3$/.test(b.link ?? "");
  if (u.hostname === "img.shields.io" && u.pathname.startsWith("/badge/") && !u.pathname.startsWith("/badge/dynamic")) {
    const link = b.link ?? "";
    if (/^https:\/\//.test(link)) return OWN_SITES.includes(new URL(link).hostname);
    const path = link.split("#")[0]!;
    return link.startsWith("#") || (path !== "" && exists(b.page.includes("/") ? `${b.page.slice(0, b.page.lastIndexOf("/") + 1)}${path}` : path));
  }
  return false;
}

/** The workflow file a status badge names (shields.io's or GitHub's own), if it names one in .github/workflows. */
function workflowOf(url: string): string | null {
  return /\/actions\/workflow\/status\/[^/]+\/[^/]+\/([^/?]+\.ya?ml)/.exec(url)?.[1] ?? /\/actions\/workflows\/([^/?]+\.ya?ml)\/badge\.svg/.exec(url)?.[1] ?? null;
}

describe("the badges and charts on the README and docs/badges.md", () => {
  it("finds them: the README's rows and the whole page, charts included", () => {
    expect(PAGES).toEqual(["README.md", "docs/readme-in-full.md", "docs/badges.md"]);
    const on = (p: string) => badges.filter((b) => b.page === p);
    // 20 since 4 Dec 2026 (owner: fewer badges on the README: 28 as built, the full set stays on docs/badges.md); 30 before.
    // 13 Dec 2026 (the README a two-minute front page): one row of six on the README; the rows it had are in
    // docs/readme-in-full.md, checked here and every night as before.
    expect(on("README.md").length).toBeGreaterThanOrEqual(5);
    expect(on("docs/readme-in-full.md").length).toBeGreaterThanOrEqual(20);
    expect(on("docs/badges.md").length).toBeGreaterThanOrEqual(60);
    expect(on("docs/badges.md").filter((b) => b.url.includes("shieldcn.dev/chart/")).length).toBe(10); // five charts, light and dark
  });

  it("each from an allowed host, over https, with an alt text", () => {
    for (const b of badges) {
      const u = new URL(b.url);
      expect({ url: b.url, https: u.protocol === "https:", host: HOSTS.has(u.hostname) }).toEqual({ url: b.url, https: true, host: true });
      expect({ url: b.url, alt: b.alt.trim().length >= 2 }).toEqual({ url: b.url, alt: true });
      // github.com serves badges only for this repository's own workflows.
      if (u.hostname === "github.com") expect(u.pathname).toMatch(new RegExp(`^/${REPO_SLUG}/actions/workflows/(?:[\\w.-]+\\.ya?ml|github-code-scanning/codeql)/badge\\.svg$`));
    }
  });

  it("each points at this repository, its own sites, its OpenSSF entry or its maintainer", () => {
    for (const b of badges) expect({ page: b.page, url: b.url, here: pointsHere(b) }).toEqual({ page: b.page, url: b.url, here: true });
  });

  it("each workflow badge names a workflow that exists", () => {
    const named = badges.map((b) => workflowOf(b.url)).filter((w): w is string => w !== null);
    expect(named.length).toBeGreaterThanOrEqual(8);
    for (const w of named) expect({ w, there: exists(`.github/workflows/${w}`) }).toEqual({ w, there: true });
  });

  it("asks shields.io for no file from the repository (it could not reach raw.githubusercontent.com on 24 Nov); shieldcn may, and does", () => {
    // Every address inside a badge's address, compared by its parsed host (not as a substring of the text).
    const inner = (url: string) => [...decodeURIComponent(url).matchAll(/https?:\/\/[^\s"'<>&?]+/g)].slice(1).map((m) => new URL(m[0]));
    for (const b of badges.filter((x) => new URL(x.url).hostname === "img.shields.io")) expect({ url: b.url, raw: inner(b.url).some((u) => u.hostname === "raw.githubusercontent.com") }).toEqual({ url: b.url, raw: false });
    const raw = badges.filter((b) => new URL(b.url).hostname === "shieldcn.dev" && inner(b.url).some((u) => u.hostname === "raw.githubusercontent.com" && u.pathname.startsWith(`/${REPO_SLUG}/main/`)));
    // Each file shieldcn reads is in the repository, and the field it reads is there.
    for (const b of raw) {
      const u = new URL(b.url), file = u.searchParams.get("url")!.split(`/${REPO_SLUG}/main/`)[1]!, query = u.searchParams.get("query")!;
      expect({ file, there: exists(file) }).toEqual({ file, there: true });
      const key = /^\$\.([\w.]+)$/.exec(query)?.[1] ?? /^\$\.(runs)\[\*\]\.\w+$/.exec(query)?.[1];
      expect({ query, known: key !== undefined }).toEqual({ query, known: true });
      let v: unknown = JSON.parse(read(file));
      for (const k of key!.split(".")) v = (v as Record<string, unknown>)[k];
      expect({ file, query, value: v !== undefined && v !== "" }).toEqual({ file, query, value: true });
    }
    expect(new Set(raw.map((b) => new URL(b.url).searchParams.get("url"))).size).toBe(9);
  });

  it("has every shieldcn picture in a light and a dark version, the same badge", () => {
    const sc = badges.filter((b) => b.url.startsWith("https://shieldcn.dev/"));
    const key = (url: string) => { const u = new URL(url); const mode = u.searchParams.get("mode"); u.searchParams.delete("mode"); return [u.href, mode] as const; };
    const modes = new Map<string, string[]>();
    for (const b of sc) { const [k, m] = key(b.url); modes.set(k, [...(modes.get(k) ?? []), m ?? ""]); }
    for (const [k, m] of modes) expect({ k, modes: m.sort() }).toEqual({ k, modes: ["dark", "light"] });
  });
});

describe("docs/badges.md", () => {
  const md = read("docs/badges.md");
  it("groups the wall, and says what each badge read on the day it was added", () => {
    const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(["Build and tests", "Security and supply chain", "Code and activity", "Packages (later)", "Community", "Can be enabled by the owner", "Not used, and why", "How this page is checked"]);
    for (const t of md.split(/^## /m).slice(1, 6).filter((s) => s.includes("| Badge | Reads | 30 Nov 2026 |"))) {
      for (const row of t.split("\n").filter((l) => /^\| (\[!\[|<a )/.test(l))) expect({ row: row.slice(0, 80), cells: row.split(/(?<!\\)\|/).length }).toEqual({ row: row.slice(0, 80), cells: 5 });
    }
  });

  it("shows the tests badge's value as the record has it (docs/assets/test-summary.json), never an older count", () => {
    // 4 Dec: the row still said 10239 after the test-badge merge recorded 15,663; the record is the only source.
    const passed = (JSON.parse(read("docs/assets/test-summary.json")) as { passed: number }).passed;
    const row = md.split("\n").find((l) => l.includes("`$.passed` in [assets/test-summary.json]"))!;
    expect(row.split("|").at(-2)!.trim()).toMatch(new RegExp(`^${passed}\\b`));
  });

  it("puts no package badge or download chart up while no package is published", () => {
    expect(md).not.toMatch(/!\[[^\]]*\]\(https:\/\/img\.shields\.io\/(npm|pypi)\//);
    expect(md).not.toMatch(/srcset="https:\/\/shieldcn\.dev\/chart\/npm\//);
    for (const p of ["sdk/typescript/package.json", "integrations/n8n/package.json"]) expect(JSON.parse(read(p)).name).toMatch(/^(purser-client|n8n-nodes-purser)$/);
  });

  it("lists each service the owner can enable with its step, and badges none of them", () => {
    const enable = md.slice(md.indexOf("## Can be enabled by the owner"), md.indexOf("## Not used, and why"));
    for (const s of ["Codecov", "Coveralls", "SonarQube Cloud", "Snyk", "DeepSource", "Code Climate", "CodeTriage", "REUSE API", "Gitter", "GitHub Sponsors, Buy Me a Coffee", "npm, PyPI"]) expect(enable).toContain(`| ${s} |`);
    for (const host of ["codecov.io", "coveralls.io", "sonarcloud.io", "snyk.io", "deepsource", "codeclimate", "codetriage", "gitter.im", "buymeacoffee"]) {
      for (const b of badges) expect({ host, url: b.url, used: b.url.includes(host) }).toEqual({ host, url: b.url, used: false });
    }
  });

  it("names each workflow not on GitHub's main yet, and every workflow it names exists", () => {
    for (const w of [...md.matchAll(/\]\(\.\.\/\.github\/workflows\/([\w.-]+\.yml)\)/g)].map((m) => m[1]!)) expect({ w, there: exists(`.github/workflows/${w}`) }).toEqual({ w, there: true });
    expect(md).toContain("[badges.yml](../.github/workflows/badges.yml)");
  });
});

describe("scripts/badges-check.ts, offline", () => {
  it("reads Markdown and <picture> badges with their alt text and link", () => {
    const got = badgesIn("x.md", '[![A b](https://img.shields.io/x?a=1)](y.md) ![C](https://slsa.dev/i.svg)\n<a href="z"><picture><source media="(prefers-color-scheme: dark)" srcset="https://shieldcn.dev/a.svg?q=1&amp;mode=dark"><img alt="D e" src="https://shieldcn.dev/a.svg?q=1&amp;mode=light"></picture></a> <img src="local.svg" alt="L">');
    expect(got).toEqual([
      { page: "x.md", alt: "A b", url: "https://img.shields.io/x?a=1", link: "y.md" },
      { page: "x.md", alt: "C", url: "https://slsa.dev/i.svg", link: null },
      { page: "x.md", alt: "D e", url: "https://shieldcn.dev/a.svg?q=1&mode=dark", link: "z" },
      { page: "x.md", alt: "D e", url: "https://shieldcn.dev/a.svg?q=1&mode=light", link: "z" },
    ]);
  });

  it("reads an SVG's text, finds shieldcn's JSON twin, and knows a badge with no value", () => {
    expect(svgText('<svg><title>CI: passing</title><text x="1">CI</text><text>passing</text></svg>')).toBe("CI: passing / CI / passing");
    expect(shieldcnJson("https://shieldcn.dev/github/stars/a/b.svg?mode=dark&theme=blue")).toBe("https://shieldcn.dev/github/stars/a/b.json?theme=blue");
    expect(shieldcnJson("https://img.shields.io/github/stars/a/b")).toBeNull();
    for (const t of ["build: repo or workflow not found", "coverage: unknown", "build: no status", "REUSE / unregistered", "chart / no numeric data points", "invalid query"]) expect({ t, none: NO_VALUE.test(t) }).toEqual({ t, none: true });
    for (const t of ["CI: failing", "Dafny: 172 verified, 0 errors", "issues: 0 open", "stars / 1"]) expect({ t, none: NO_VALUE.test(t) }).toEqual({ t, none: false });
  });

  // 3 Dec (badges run 47008501220): GitHub computes /stats/commit_activity on request and answers 202 with no data
  // until it has; that one chart then warns, and everything else wrong still fails.
  it("only a chart of GitHub's statistics with no data points yet warns instead of failing", () => {
    const stats = allBadges().filter((b) => fromGitHubStats(b.url));
    expect(stats.length).toBeGreaterThan(0);
    for (const b of stats) expect(b.url).toMatch(/^https:\/\/shieldcn\.dev\/chart\/json\.svg\?url=https%3A%2F%2Fapi\.github\.com%2Frepos%2Fagamemnon-coder%2Fx402-business-agents%2Fstats%2Fcommit_activity&/);
    const chart = stats[0]!.url;
    const result = (url: string, o: Partial<Result>): Result => ({ url, where: ["docs/badges.md: x"], ok: false, shows: "", problem: null, ...o });
    expect(fails(result(chart, { problem: "shieldcn: no numeric data points" }))).toBe(false);
    expect(fails(result(chart, { problem: "shows no value", shows: "chart / No numeric data points" }))).toBe(false);
    expect(fails(result(chart, { problem: "HTTP 500" }))).toBe(true);
    expect(fails(result(chart, { problem: "not an SVG (text/html)" }))).toBe(true);
    expect(fails(result(chart, { ok: true, problem: null }))).toBe(false);
    // The same words from any other badge or chart, a stats URL on another host, or GitHub's API outside /stats/, fail.
    const other = "https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fapi.github.com%2Frepos%2Fa%2Fb%2Freleases&query=%24%5B*%5D.x";
    for (const url of [other, "https://shieldcn.dev/chart/github/commits/agamemnon-coder.svg", "https://img.shields.io/x?url=https%3A%2F%2Fapi.github.com%2Frepos%2Fa%2Fb%2Fstats%2Fcommit_activity", "https://shieldcn.dev/chart/json.svg?url=https%3A%2F%2Fevil.example%2Frepos%2Fa%2Fb%2Fstats%2Fx", "https://shieldcn.dev/chart/json.svg?url=not-a-url"]) {
      expect({ url, stats: fromGitHubStats(url) }).toEqual({ url, stats: false });
      expect(fails(result(url, { problem: "shieldcn: no numeric data points" }))).toBe(true);
    }
  });
});

describe(".github/workflows/badges.yml", () => {
  const text = read(".github/workflows/badges.yml");
  type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
  const wf = parseYaml(text) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { permissions: unknown; steps: Step[] }> };
  it("runs the check every night and on demand, read-only, Harden-Runner first, every action pinned by SHA", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(wf.permissions).toEqual({});
    const jobs = Object.values(wf.jobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.permissions).toEqual({ contents: "read" });
    const steps = jobs[0]!.steps;
    expect(steps[0]!.uses).toMatch(/^step-security\/harden-runner@[0-9a-f]{40}$/);
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(steps.find((s) => s.uses?.startsWith("actions/checkout@"))!.with).toEqual({ "persist-credentials": false });
    expect(steps.some((s) => s.run?.includes("node scripts/badges-check.ts"))).toBe(true);
    expect(text).not.toMatch(/npm (ci|install)/);
  });
});
