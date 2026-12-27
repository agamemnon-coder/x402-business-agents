// The evidence pages' headers and pictures (2 December 2026, owner: tighter pages with badges and an animated picture
// the GitHub app shows): scripts/page-heroes/evidence.ts draws them. Each file is what the script draws, each page opens
// with its header and its picture right under it, the pictures keep the kit's rules, every number is its record's or
// the code's, and every badge and jump link lands on a file or a heading that exists.
import { existsSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FACTS, PAGES, pageSvgs, pictureOf, topOf } from "../scripts/page-heroes/evidence.js";
import { svgRules } from "../scripts/page-kit.js";
import { formalModel, mutation } from "../src/redesign/securityEvidence.js";
import { readCorpus, SURFACES } from "../src/redteam/corpus.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const json = <T>(p: string) => JSON.parse(read(p)) as T;

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to hyphens. */
const slug = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
const anchors = (md: string) => new Set(md.split("\n").filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, ""))));
/** Does a link from a page land: a heading on the page, a file or folder, or a heading in another Markdown file. */
function lands(page: string, href: string): boolean {
  if (href.startsWith("https://github.com/agamemnon-coder/x402-business-agents/actions/")) return true;
  if (/^https?:/.test(href)) return false;
  const [path, frag] = href.split("#") as [string, string | undefined];
  const target = path ? posix.normalize(posix.join(posix.dirname(page), path)) : page;
  if (!existsSync(new URL(`../${target}`, import.meta.url))) return false;
  if (!frag) return true;
  return !statSync(new URL(`../${target}`, import.meta.url)).isDirectory() && anchors(read(target)).has(frag);
}

describe("the evidence pages' headers and pictures", () => {
  it("are what the script draws", () => {
    for (const [f, svg] of Object.entries(pageSvgs())) expect({ f, same: read(f) === svg }).toEqual({ f, same: true });
  });

  it("each page opens with its header, its picture right under it, and the paths resolve", () => {
    for (const p of PAGES) {
      const text = read(p.page), lines = text.split("\n");
      expect(text.startsWith(`${topOf(p)}\n`), p.page).toBe(true);
      expect(lines[lines.indexOf(p.after) + 2]).toBe(pictureOf(p));
      const dir = posix.dirname(p.page);
      for (const src of [...topOf(p).matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) {
        expect({ src, there: existsSync(new URL(`../${posix.join(dir, src)}`, import.meta.url)) }).toEqual({ src, there: true });
      }
    }
  });

  it("keep the kit's rules: no script, nothing outside, reduced motion, no duplicate attribute, under 16 KB", () => {
    for (const [f, svg] of Object.entries(pageSvgs())) expect({ f, bad: svgRules(svg) }).toEqual({ f, bad: [] });
  });

  it("every badge and every jump link lands on a file or a heading that exists", () => {
    for (const p of PAGES) {
      const badges = p.header.split("\n").find((l) => l.startsWith("[!["))!;
      const jumps = p.header.split("\n").find((l) => /^\[[^!]/.test(l))!;
      expect(badges.split("&nbsp;").length, p.page).toBeGreaterThanOrEqual(3);
      expect(badges.split("&nbsp;").length, p.page).toBeLessThanOrEqual(6);
      expect(jumps.split(" · ").length, p.page).toBeGreaterThanOrEqual(3);
      for (const href of [...badges.matchAll(/\]\(([^)]+)\)(?:&nbsp;|$)/g)].map((m) => m[1]!)) expect({ page: p.page, href, lands: lands(p.page, href) }).toEqual({ page: p.page, href, lands: true });
      for (const href of [...jumps.matchAll(/\]\((#[^)]+)\)/g)].map((m) => m[1]!)) expect({ page: p.page, href, lands: lands(p.page, href) }).toEqual({ page: p.page, href, lands: true });
    }
  });

  it("coverage: the record's run and product figure, the floor in vitest.config.ts, the areas in test/coverage-areas.ts", () => {
    const cov = json<{ run: { commit: string }; scopes: { product: { after: { files: number; statements: { covered: number; total: number }; branches: { covered: number; total: number } } } } }>("docs/evidence/coverage.json");
    const after = cov.scopes.product.after, k = FACTS.coverage;
    expect({ run: k.run, files: k.files, statements: k.statements, branches: k.branches }).toEqual({
      run: cov.run.commit, files: after.files,
      statements: { covered: after.statements.covered, total: after.statements.total },
      branches: { covered: after.branches.covered, total: after.branches.total },
    });
    const t = /thresholds: \{ statements: (\d+), branches: (\d+) \}/.exec(read("vitest.config.ts"))!;
    expect(k.floor).toEqual({ statements: Number(t[1]), branches: Number(t[2]) });
    const areas = [...read("test/coverage-areas.ts").matchAll(/^\s+(?:"[^"]+"|\w+): \{ prefixes: \[[^\]]*\], floor: (\d+) \}/gm)].map((m) => Number(m[1]));
    expect(areas.length).toBe(k.areas);
    expect(new Set(areas)).toEqual(new Set([k.areaFloor]));
    // The page's own headline says the same.
    expect(read("docs/evidence/coverage.md")).toContain(`**The product now: 93.3% of statements (108,969 of 116,846) and 84.4% of branches (79,760 of 94,552), in 1,367 files.**`);
  });

  it("formal model: the page's result, the spec's bound and properties, the planted bugs scripts/formal.sh checks", () => {
    const k = FACTS.formal, page = read("docs/evidence/formal-model.md");
    expect(formalModel()).toEqual({ states: k.states, caught: k.bugs.length, planted: k.bugs.length });
    expect(page).toContain(`| States | **${k.states} distinct states**, 47,634,375 generated, graph depth ${k.depth}, 0 left on the queue`);
    expect(page).toContain(`TLC2 Version ${k.tlc} of`);
    const cfg = read("formal/PurserPayment.cfg");
    const constant = (name: string) => Number(new RegExp(`^\\s+${name} = (\\d+)$`, "m").exec(cfg)![1]);
    expect(k.bound).toEqual({ proposals: /P = \{([^}]*)\}/.exec(cfg)![1]!.split(",").length, crashes: constant("MaxCrashes"), edits: constant("MaxEdits"), losses: constant("MaxLosses"), runs: constant("MaxRuns") });
    // The names indented under a heading of the config (INVARIANTS, PROPERTIES), up to the next line that is not.
    const block = (head: string) => {
      const lines = cfg.split("\n"), at = lines.indexOf(head), out: string[] = [];
      for (const l of lines.slice(at + 1)) { if (!/^\s+\S/.test(l)) break; out.push(l.trim()); }
      return out;
    };
    expect([...k.invariants].sort()).toEqual(block("INVARIANTS").sort());
    expect([...k.properties]).toEqual(block("PROPERTIES"));
    const sh = read("scripts/formal.sh");
    expect(k.bugs.map(([bug, prop]) => `"${bug}:${k.invariants.includes(prop as never) ? "Invariant" : "Action property"} ${prop} is violated"`).every((pair) => sh.includes(pair))).toBe(true);
    expect(sh).toContain(`TLA_VERSION="${k.release}"`);
    for (const [bug] of k.bugs) expect(existsSync(new URL(`../formal/Bug_${bug}.cfg`, import.meta.url))).toBe(true);
  });

  it("approval model: the picture's figures are the record's (TLC's runs) and the vectors file's", () => {
    const a = FACTS.formal.approval;
    type Run = { config: string; kind: string; holds: boolean; result: string; distinct_states: number | null; constants: Record<string, string> };
    const rec = json<{ runs: Run[] }>("docs/evidence/formal-approval-model.json");
    const bound = rec.runs.find((r) => r.config === "Approval")!;
    expect(bound.holds).toBe(true);
    expect(a.states).toBe(bound.distinct_states!.toLocaleString("en-US"));
    expect(String(a.attackerSteps)).toBe(bound.constants.MaxAttack);
    for (const r of rec.runs.filter((x) => x.kind === "bound")) expect({ c: r.config, holds: r.holds }).toEqual({ c: r.config, holds: true });
    const muts = rec.runs.filter((r) => r.kind === "mutation"), exps = rec.runs.filter((r) => r.kind === "assumption");
    expect(muts.length).toBe(a.mutations);
    expect(exps.length).toBe(a.assumptions);
    for (const r of [...muts, ...exps]) expect({ c: r.config, caught: /violated/.test(r.result) }).toEqual({ c: r.config, caught: true });
    const sh = read("scripts/formal.sh");
    for (const r of [...muts, ...exps]) expect(sh).toContain(`"${r.config}:${r.result}"`);
    const spec = read("formal/PurserApproval.tla");
    expect((spec.match(/^(S\d_\w+|LedgerKnowsEverySend|Completes) ==/gm) ?? []).length).toBe(a.properties);
    const vec = json<{ vectors: { group: string }[] }>("formal/vectors/approval-guard.json");
    expect(vec.vectors.length).toBe(a.vectors);
    // Replayed on the real guard: every group's vectors, each bound by test/formal-approval-conformance.test.ts (all five since 4 Dec).
    const conformance = read("test/formal-approval-conformance.test.ts");
    const groups = [...new Set(vec.vectors.map((v) => v.group))];
    for (const g of groups) expect({ g, bound: new RegExp(`\\b${g}: \\{ code: \\[[^\\]]*\\], bound: true`).test(conformance) }).toEqual({ g, bound: true });
    expect(vec.vectors.length).toBe(a.replayed);
  });

  it("mutation testing: the record, as src/redesign/securityEvidence.ts reads it", () => {
    const m = mutation(), k = FACTS.mutation;
    expect({ caught: k.caught, killable: k.killable, byRun: k.byRun, byHand: k.byHand, equivalent: k.equivalent, unreachable: k.unreachable, groups: k.groups, scoreBefore: k.scoreBefore, scoreAfter: k.scoreAfter })
      .toEqual({ caught: m.caught, killable: m.killable, byRun: m.byRun, byHand: m.byHand, equivalent: m.equivalent, unreachable: m.unreachable, groups: m.groups, scoreBefore: m.scoreBefore, scoreAfter: m.scoreAfter });
    const page = read("docs/evidence/mutation-testing.md");
    expect(page).toContain(`**One real defect found**, fixed in #${k.defectPr}.`);
    expect(page).toContain(`(\`src/policy/fraudCore.ts\`, fixed in #${k.defectPr})`);
    expect(existsSync(new URL("../scripts/mutation-survivors.json", import.meta.url))).toBe(true);
  });

  it("learning loop: the corpus, the surfaces, the spend cap and the weekly run", () => {
    const k = FACTS.loop, cases = readCorpus(ROOT);
    const by = (s: string) => cases.filter((c) => c.surface === s).length;
    expect({ cases: k.cases, bySurface: k.bySurface, gotThrough: k.gotThrough }).toEqual({
      cases: cases.length, bySurface: { agent: by("agent"), try: by("try"), tap: by("tap"), passkey: by("passkey"), other: by("relay") + by("bill") + by("mcp") + by("a2a") }, gotThrough: cases.filter((c) => c.first_outcome === "not_blocked").length,
    });
    // The words for a screen reader too: a name that is no surface would read "undefined".
    for (const theme of ["light", "dark"]) expect(read(`docs/assets/pages/redteam-learning-loop-${theme}.svg`)).not.toContain("undefined");
    expect(k.surfaces).toBe(SURFACES.length);
    expect(Number(/const BLOCK_STOP_USD = (\d+);/.exec(read("src/cli/redteamNight.ts"))![1])).toBe(k.capUsd);
    const wf = read(".github/workflows/redteam-weekly.yml");
    expect(wf).toContain(`- cron: "41 3 * * 6"`);
    expect(k.weekly).toBe("Sat 03:41 UTC");
    expect(wf).toContain(`BUDGET: \${{ inputs.budget_usd || '${k.weeklyUsd}' }}`);
  });
});
