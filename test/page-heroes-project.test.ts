// The "project" group's page headers and pictures (2 December 2026, owner: AGENTS.md, CLAUDE.md, CHANGELOG.md,
// CODE_OF_CONDUCT.md, SUPPORT.md and CONTRIBUTING.md with the look GOVERNANCE.md and SECURITY.md have).
// scripts/page-heroes/project.ts draws them (CHANGELOG.md's header is scripts/changelog.ts's); this holds that the files
// are what it draws, that each page opens with its header and, right under it, its picture, that CLAUDE.md and
// AGENTS.md only gained a compact top above their first heading, that the pictures keep the kit's rules, that every
// figure and name drawn is the code's or a record's, and that every badge and jump link lands.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { AFTER, FACTS, INVARIANTS, PAGES, RELEASES, pageTop, projectSvgs, releaseName, withTop } from "../scripts/page-heroes/project.js";
import { chipDate } from "../scripts/page-heroes/root.js";
import { header, titled } from "../scripts/changelog.js";
import { pagePicture, stripTags, svgRules } from "../scripts/page-kit.js";
import { READ_TOOLS } from "../cloud/src/claude/mcp.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

/** A page with its badges as shields.io's addresses: the notation these rules are written in (src/ui/ownBadges.ts). */
const read = (p: string) => shieldsForm(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));
const flat = (s: string) => s.replace(/\s+/g, " ");

/** GitHub's heading anchors in a Markdown file (as test/docs-look.test.ts computes them). */
function anchors(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const plain = stripTags(h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")).replace(/[<>*`]/g, "");
    const base = plain.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    out.add(k ? `${base}-${k}` : base);
  }
  return out;
}

/** Whether a link from a page lands: the repository on GitHub or the Covenant's own page, or a file here (and, for a
 *  #anchor into Markdown, a heading there). */
function lands(page: string, href: string): boolean {
  if (/^https:\/\//.test(href)) return /^https:\/\/(github\.com\/agamemnon-coder\/x402-business-agents\/|www\.contributor-covenant\.org\/version\/3\/0\/$)/.test(href);
  const [raw, anchor] = href.split("#", 2) as [string, string | undefined];
  const dest = raw ? posix.join(posix.dirname(page), raw) : page;
  if (!exists(dest)) return false;
  return !anchor || !dest.endsWith(".md") || anchors(read(dest)).has(anchor);
}

const head = (md: string) => md.slice(0, md.indexOf(`\n${AFTER}\n`));
const badges = (h: string) => [...h.matchAll(/\[!\[([^\]]+)\]\((https:\/\/[^)]+)\)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1]!, href: m[3]! }));
const jumps = (h: string) => [...h.trim().split("\n").at(-1)!.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ text: m[1]!, href: m[2]! }));
/** A section's numbered items, each with its continuation lines joined. */
function items(md: string, heading: string): string[] {
  const sec = md.slice(md.indexOf(heading)).split("\n## ")[0]!;
  return sec.split(/\n(?=\d\. )/).filter((s) => /^\d\. /.test(s)).map((s) => flat(s.split("\n\n")[0]!));
}

describe("the project group's page pictures and headers", () => {
  it("the pictures are what the script draws", () => {
    const all = projectSvgs();
    expect(Object.keys(all)).toHaveLength(PAGES.length * 2);
    for (const [f, svg] of Object.entries(all)) expect({ f, same: exists(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("every picture keeps the kit's rules: no script, nothing outside, reduced motion, an animation, under 16 KB", () => {
    for (const [f, svg] of Object.entries(projectSvgs())) {
      expect({ f, broken: svgRules(svg) }).toEqual({ f, broken: [] });
      expect({ f, animated: /@keyframes/.test(svg) && /class="(rail|pkt)"/.test(svg) }).toEqual({ f, animated: true });
    }
  });

  for (const p of PAGES) it(`${p.page}: opens with its header and, right under it, its picture, whose paths resolve`, () => {
    const md = read(p.page), lines = md.split("\n"), pic = pagePicture(p.slug, ".", p.alt);
    expect(md.startsWith('<div align="center">\n\n')).toBe(true);
    if (p.page === "CHANGELOG.md") expect(header([], "v1.6.0", "https://github.com/o/r", []).join("\n")).toContain(`</div>\n\n${pic}\n`);
    else {
      expect({ page: p.page, top: md.startsWith(`${shieldsForm(pageTop(p))}\n\n`) }).toEqual({ page: p.page, top: true });
      expect({ page: p.page, same: shieldsForm(withTop(md, p)) === md }).toEqual({ page: p.page, same: true });
    }
    expect(lines[lines.indexOf(AFTER) + 1]).toBe("");
    expect(lines[lines.indexOf(AFTER) + 2]).toBe(pic);
    for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: exists(src) }).toEqual({ src, there: true });
    // A Mermaid block on the page comes after the picture (the GitHub app shows Mermaid as code).
    expect(md.indexOf("```mermaid") === -1 || md.indexOf(pic) < md.indexOf("```mermaid")).toBe(true);
  });

  for (const p of PAGES) it(`${p.page}: 3 to 6 badges, each true and landing, and jump links that land`, () => {
    const h = head(read(p.page)), b = badges(h), j = jumps(h);
    expect({ page: p.page, n: b.length, ok: b.length >= 3 && b.length <= 6 }).toEqual({ page: p.page, n: b.length, ok: true });
    for (const x of b) expect({ badge: x.alt, href: x.href, lands: lands(p.page, x.href) }).toEqual({ badge: x.alt, href: x.href, lands: true });
    // CHANGELOG.md's row names each group of the changelog, as many as there are; the others keep 3 to 6.
    if (p.page !== "CHANGELOG.md") expect({ page: p.page, n: j.length, ok: j.length >= 3 && j.length <= 6 }).toEqual({ page: p.page, n: j.length, ok: true });
    for (const x of j) expect({ jump: x.text, to: x.href, lands: lands(p.page, x.href) }).toEqual({ jump: x.text, to: x.href, lands: true });
  });

  for (const f of ["CLAUDE.md", "AGENTS.md"] as const) it(`${f}: only a compact top above its first heading, which stays the only title`, () => {
    const md = read(f), pic = pagePicture(PAGES.find((p) => p.page === f)!.slug, ".", PAGES.find((p) => p.page === f)!.alt);
    const top = md.slice(0, md.indexOf(pic) + pic.length);
    const rest = md.slice(top.length + 2);
    expect(rest.startsWith(f === "CLAUDE.md" ? "# Working on Purser\n" : "# AGENTS.md\n")).toBe(true);
    expect(top).not.toMatch(/^#/m);
    expect(md.replace(/^```[\s\S]*?^```/gm, "").match(/^# /gm)).toEqual(["# "]);
    // These files load into every agent's context: the top stays a dozen lines and a few kilobytes.
    expect(top.split("\n").length).toBeLessThanOrEqual(12);
    expect(Buffer.byteLength(top)).toBeLessThan(2600);
  });
});

describe("what the pictures and badges state is the code's and the records'", () => {
  it("CLAUDE.md and AGENTS.md: the seven invariants drawn are each page's own list, in order", () => {
    for (const [f, heading] of [["CLAUDE.md", "## Never weaken these (the money path)"], ["AGENTS.md", "## Never weaken the money path"]] as const) {
      const list = items(read(f), heading);
      expect({ f, n: list.length }).toEqual({ f, n: INVARIANTS[f].length });
      expect(list).toHaveLength(7);
      INVARIANTS[f].forEach((v, i) => expect({ f, i: i + 1, key: v.key, there: list[i]!.includes(v.key) }).toEqual({ f, i: i + 1, key: v.key, there: true }));
      expect(read(f)).toContain("a test of the refusal, not only of the success");
    }
  });

  it("where Claude runs: @claude for owners, members and collaborators; the audit on Mondays 05:23 UTC; the review on own branches, not Dependabot's; the reviewer agent", () => {
    const mention = read(".github/workflows/claude.yml");
    expect(mention).toContain(`fromJSON('${JSON.stringify(FACTS.mention)}')`);
    expect(read(".github/workflows/claude-security-audit.yml")).toMatch(/cron: "23 5 \* \* 1"/);
    expect(FACTS.audit).toBe("Mondays 05:23 UTC");
    expect(read(".github/workflows/claude-security-review.yml")).toContain("if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'");
    expect(read(".github/workflows/claude-security-review.yml")).toContain("HAS_KEY: ${{ secrets.KIT11_ANTHROPIC_API_KEY != '' }}");
    // Since 4 Dec through claude-code-action with claude-opus-5-5 alone (the old action pinged a retired model).
    expect(read(".github/workflows/claude-security-review.yml")).toMatch(/uses: anthropics\/claude-code-action@[0-9a-f]{40} /);
    expect(read(".github/workflows/claude-security-review.yml")).toContain("--model claude-opus-5-5\n");
    expect(read(".claude/agents/money-path-reviewer.md")).toMatch(/refuses to approve anything that weakens them/);
    for (const s of ["`@claude` in issues and pull requests", "weekly AI security audit", "AI security review"]) expect(flat(read("CLAUDE.md"))).toContain(s);
    expect(read("AGENTS.md")).toContain(".claude/agents/money-path-reviewer.md");
  });

  it("the checks before a push, never main, and a person merges", () => {
    const claude = read("CLAUDE.md"), agents = read("AGENTS.md");
    for (const s of ["npm ci", "npx tsc --noEmit -p .", "npm run lint", "npx vitest run <the test files your change touches>"]) {
      expect({ s, claude: claude.includes(s), agents: agents.includes(s) }).toEqual({ s, claude: true, agents: true });
    }
    expect(claude).toContain("never push to `main`");
    expect(flat(claude)).toContain("people review and merge");
    for (const s of ["npm run proof:index", "npm run cloud:ask-pack", "scripts/page-heroes/<group>.ts"]) expect(agents).toContain(s);
    const owners = new Set(read(".github/CODEOWNERS").split("\n").filter((l) => l.trim() && !l.startsWith("#")).flatMap((l) => l.trim().split(/\s+/).slice(1)));
    expect([...owners]).toEqual([FACTS.owner]);
  });

  it("AGENTS.md: the MCP server's read tools and the slash commands are the repository's", () => {
    expect(READ_TOOLS).toHaveLength(FACTS.mcpReadTools);
    expect(read("AGENTS.md")).toContain(`${FACTS.mcpReadTools} read tools`);
    const commands = readdirSync(new URL("../.claude/commands", import.meta.url)).filter((f) => f.endsWith(".md"));
    expect(commands).toHaveLength(FACTS.commands);
    expect(commands).toContain("verify-money-path.md");
  });

  it("CHANGELOG.md: a merge without a title gets its pull request's, and no line is a branch's name", () => {
    const at = { date: "2026-12-27", pr: 7 };
    expect(titled([{ ...at, branch: "claude/x-1", title: "claude/x-1" }, { ...at, branch: "claude/x-2", title: "Kept as merged" }, { ...at, branch: "claude/x-3", title: "claude/x-3" }], (pr) => (pr === 7 ? " The real\n title " : "")).map((m) => m.title)).toEqual(["The real title", "Kept as merged", "The real title"]);
    expect(titled([{ ...at, branch: "claude/x-1", title: "claude/x-1" }], () => "")[0]!.title).toBe("claude/x-1");
    expect(read("CHANGELOG.md").split("\n").filter((l) => /\/pull\/\d+\) [\w.-]+\/[\w.-]+$/.test(l))).toEqual([]);
  });
  it("CHANGELOG.md: each release is a row of ROADMAP.md with that date, and its pull requests are the count its notes give", () => {
    const roadmap = read("ROADMAP.md").split("\n").filter((l) => /^\| [^|]*`v[^|]*\| /.test(l)).map((l) => l.split("|").map((c) => c.trim()));
    for (const r of RELEASES) {
      for (const v of r.versions) expect({ v, date: roadmap.find((c) => c[1]!.includes(`\`${v}\``))?.[2] }).toEqual({ v, date: r.date });
      expect(chipDate(r.date).length).toBeLessThanOrEqual(9);
      if (r.prs === undefined) {
        expect(flat(read("docs/releases/v1.6.0.md"))).toContain(`(${r.versions[0]} to ${r.versions.at(-1)} included`);
        continue;
      }
      const notes = flat(read(`docs/releases/${r.versions[0]}.md`));
      expect({ v: r.versions[0], line: notes.includes(`**Full changelog:** ${r.prs} pull request${r.prs === 1 ? "" : "s"} merged into main since ${r.since}`) }).toEqual({ v: r.versions[0], line: true });
    }
    // Every release with notes from v1.2.0 on is drawn (the patches v1.5.1 to v1.5.4 as one row), in order.
    const noted = readdirSync(new URL("../docs/releases", import.meta.url)).map((f) => f.replace(/\.md$/, "")).filter((v) => /^v\d+\.\d+\.\d+$/.test(v) && v >= "v1.2.0"); // 13 Dec 2026: v2.0.0 counts too
    const drawn = RELEASES.flatMap((r) => r.versions.length === 2 ? noted.filter((v) => v >= r.versions[0]! && v <= r.versions[1]!) : r.versions);
    expect(drawn).toEqual(noted.sort((a, b) => a.localeCompare(b, "en", { numeric: true })));
    expect(releaseName(RELEASES.at(-1)!.versions)).toBe("v2.2.0");
    // The latest release counts what this changelog lists, since the same tag.
    const md = read("CHANGELOG.md"), since = /since `(v[^`]+)`/.exec(md)![1];
    if (since === RELEASES.at(-1)!.since) expect(Number(/, (\d+) in all/.exec(md)![1])).toBe(RELEASES.at(-1)!.prs);
  });

  it("CONTRIBUTING.md: the flow, the required checks, integer cents, the refusal test; its record badges read their records", () => {
    const md = flat(read("CONTRIBUTING.md"));
    for (const s of ["npm run typecheck", "npm run lint", "npm test", "One topic per pull request", "the template", "signed off", "squash or merge commit", "Money as integer cents in code and a two-decimal string in terms and logs, never a float", "also tests the refusal (the wrong amount, the wrong payee, the changed cent)", "A bug fix comes with a regression test", "Tests never use the network"])
      expect({ s, there: md.includes(s) }).toEqual({ s, there: true });
    expect(exists("src/lib/money.ts")).toBe(true);
    expect(flat(read("GOVERNANCE.md"))).toContain(`takes changes only through a pull request, and requires ${FACTS.requiredChecks.length} checks`);
    expect(read(".github/workflows/dco.yml")).toMatch(/BLOCKING: "false"/);
    const t = JSON.parse(read(FACTS.tests)) as { passed: number }, cov = JSON.parse(read(FACTS.coverage)) as { label: string; message: string };
    expect(md).toContain(`${t.passed}_passing`);
    expect(md).toContain(encodeURIComponent(cov.message.replace(/ /g, "_")));
  });

  it("SUPPORT.md: where to ask, best effort, and the private reports acknowledged within 3 working days", () => {
    const md = flat(read("SUPPORT.md"));
    for (const s of ["with the bug template", "An issue with the feature template", "before any code", "[GitHub Discussions]", "**Never in public.** Privately, as [SECURITY.md](SECURITY.md) says", `acknowledged within ${FACTS.ackDays} working days`, "no response time is promised", "out of scope", "no service-level agreement"])
      expect({ s, there: md.includes(s) }).toEqual({ s, there: true });
    expect(flat(read("SECURITY.md"))).toContain(`| Within ${FACTS.ackDays} working days of the report | We acknowledge it`);
  });

  it("CODE_OF_CONDUCT.md: the five steps, 3 working days, 14 days to appeal, the ladder's 4 rungs, one moderator", () => {
    const md = read("CODE_OF_CONDUCT.md"), f = flat(md);
    expect(f).toContain(`| **2 · Acknowledged** | The maintainer confirms the report arrived and that they are looking at it. | Within ${FACTS.ackDays} working days |`);
    expect(f).toContain(`| Within ${FACTS.appealDays} days of the decision |`);
    expect(f).toContain("The reporter's name is not shared with the person reported without the reporter's consent");
    expect((md.match(/^\| \*\*\d · /gm) ?? []).length).toBe(5);
    const rungs = md.match(/^\d\) .+$/gm) ?? [];
    expect(rungs).toHaveLength(FACTS.rungs);
    expect([rungs[0], rungs.at(-1)]).toEqual(["1) Warning", "4) Permanent Ban"]);
    expect(f).toContain("*Report abuse to GitHub Support*");
    expect(f).toContain("There is no second moderator yet");
    expect(f).toContain("licensed under CC BY-SA 4.0");
  });
});
