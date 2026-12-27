import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripFigures } from "../scripts/readme-proof-strip.js";
import { readmeDemoLine, readmeStepLines } from "../scripts/readme-demo-svg.js";
import { partnerTiles } from "../src/redesign/proofRuns.js";
import { longRun } from "../src/redesign/run.js";
import { README_WHAT } from "../src/config/brand.js";
import { BADGE_SLATE, BADGE_TEAL, restyleBadges } from "../src/ui/badgeLook.js";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { badgeNamed, badgesOn, centredTop, inOrder, lineOf, lineStarting, linkResolves, nextNonBlank, shieldsText } from "./support/docFacts.js";
import { heroLine } from "../scripts/readme-visuals.js";
import { shieldsForm } from "../src/ui/ownBadges.js";

// The README's badges. History: 14 Nov, two rows (the project, the partners); 17 Nov (owner: "one calm, branded set"),
// only CI and CodeQL with a proof strip; 17 Nov, later (owner: "keep all the badges, tidy and grouped"), three labelled
// rows under one style (flat-square, one label colour); 19 Nov 2026 (owner, OpenSSF gold), coverage, REUSE, signed
// releases, the TLA+ model and the Dafny proofs added; 30 Nov 2026, SLSA 3, the reproducible build and Mozilla
// Observatory's grade for the two public sites, each once it was run and passed.
// 21 Nov 2026, Max: "tags and logo on top, a small demo, the 3 steps; the second architecture animation can go; far
// fewer headings". One compact row of the key badges right under the title (CI, the tests, coverage, the partners as
// they ran, Claude, test money only); the rest, one "Quality & security" row under the quick start. Every figure on a
// badge is checked here against its record: "Claude: 24 decisions" (the main run of 3 Nov) became the 20 Nov long run's
// count, as the proof strip and /proof's Claude tile say it; "worst-case AI: 0 wrong payments" (the 50-case test of
// 15 Nov) became the newest held-out eval's figures.
// 4 Dec 2026 (owner, on GitHub: "fewer badge rows; group them, and drop the ones that duplicate a figure shown in the
// Security block"): both rows together under the title, then the pitch (the Purser Security block, under it until 4 Dec
// 2026, later still, owner: too high, is now under the contents, after the demo and the three steps). Gone, as the
// block says them with their docs: post-quantum families, post-quantum TLS, the TLA+ model and Dafny (its "Formal
// proofs" point); the MCP server badge (the contents and "Try it" link it). Sigstore, SLSA 3 and the reproducible build
// are one "releases" badge linking release-verification.md, where all three are checked.
// 13 Dec 2026 (Max, before sending Purser to judges, Visa and pilot companies: "the README is a mess"): the README is a
// two-minute front page with one row of six badges (the first test); the rows it had, the proof strip and "More" are
// docs/readme-in-full.md, read here with its links from the root (scripts/readme-in-full.ts), every figure still its record's.
/** A page with its badges as shields.io's addresses: the notation these rules are written in (src/ui/ownBadges.ts). */
const read = (p: string) => shieldsForm(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const front = read("README.md");
const readme = shieldsForm(readmeInFull());
const lines = readme.split("\n");
// Review, 21 Nov: the first screen keeps CI, OpenSSF, the partners' sandbox and testnet badges and test money first;
// the rest (the tests, coverage, Claude with its scope, CodeQL, the licence and the quality badges) under the one-line
// value, in one row.
const topLine = lines.find((l) => l.startsWith("[![CI](")) ?? "";
const qualityLine = lines.find((l) => l.startsWith("[![Tests: from docs/assets/test-summary.json]")) ?? "";
const names = (l: string) => [...l.matchAll(/\[!\[([^\]]+)\]/g)].map((m) => m[1]);
/** A static badge on the quality row, decoded: what it says (label, message) and what it links. Its colour is the
 * colour test's (one colour per group), not repeated in every figure check. */
const figure = (name: string) => {
  const b = badgeNamed(qualityLine, name), t = shieldsText(b.img);
  return { label: t.label, message: t.message, href: b.href };
};
/** A row's badges as { name: the page or record it links }: which badges, and where each one points, in any order. */
const linked = (row: string) => Object.fromEntries(badgesOn(row).map((b) => [b.name, b.href]));
// Mutation testing's record (docs/evidence/mutation-testing.json): every mutant that can change behaviour, caught. Those
// the run killed or timed out, plus the survivors a named test was proven to catch (class "uncovered"); the equivalent
// and unreachable survivors cannot change behaviour, and no other class may be left.
function mutationCaught(): string {
  const rec = JSON.parse(readFileSync(new URL("../docs/evidence/mutation-testing.json", import.meta.url), "utf8")) as { groups: Record<string, { after: Record<string, { killed: number; timeout: number }>; left_after: { class: string }[] }> };
  let caught = 0;
  for (const g of Object.values(rec.groups)) {
    for (const f of Object.values(g.after)) caught += f.killed + f.timeout;
    for (const l of g.left_after) {
      if (l.class === "uncovered") caught++;
      else if (l.class !== "equivalent" && l.class !== "unreachable") throw new Error(`a mutant left unclassified: ${l.class}`);
    }
  }
  return caught.toLocaleString("en-GB");
}

/** The newest held-out eval (docs/evals/adversarial-v<n>.json), its rerun after the fixes, and its badge's name. */
function heldOut() {
  const n = Math.max(...readdirSync(new URL("../docs/evals/", import.meta.url)).map((f) => /^adversarial-v(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number));
  const ev = JSON.parse(readFileSync(new URL(`../docs/evals/adversarial-v${n}.json`, import.meta.url), "utf8")) as { held_out: boolean; totals: Record<"purser_script" | "no_rules", { wrong_payments: number }> };
  const after = JSON.parse(readFileSync(new URL(`../docs/evals/adversarial-v${n}-after.json`, import.meta.url), "utf8")) as { held_out: boolean; totals: Record<"purser_script", { wrong_payments: number }> };
  return { n, ev, after, name: `Held-out eval v${n}, offline: ${ev.totals.purser_script.wrong_payments} → ${after.totals.purser_script.wrong_payments} wrong payments` };
}

// 2 Dec 2026 (the owner: doc tests check facts, not wording or positions; test/README-docs-tests.md): the two rows of the
// quality line as { badge name: what it links }, in any order. Every badge in a row must be listed here and every one
// listed must be in its row, linking this record or page; adding a badge is one line here, plus the check of its figure
// below. These replace three hand-kept lists (both rows' names in order, and the proof row's count) that every new badge
// had to edit.
const CLAUDE = longRun()!;
const CLAUDE_DAY = `${Number(CLAUDE.recordedAt.slice(8, 10))} Nov`;
const MUTATION_NAME = `Mutation tests: ${mutationCaught()} of ${mutationCaught()} caught`;
/** The proof row: what is measured and proven, each badge linking its record. */
const PROOF_ROW: Record<string, string> = {
  "Tests: from docs/assets/test-summary.json": "docs/assets/test-summary.json",
  "Coverage: from docs/badges/coverage.json": "docs/evidence/coverage.md",
  [`Claude: ${CLAUDE.byClaude} decisions, ${CLAUDE_DAY} long run`]: CLAUDE.log,
  [heldOut().name]: `docs/evals/adversarial-v${heldOut().n}.md`,
  [MUTATION_NAME]: "docs/evidence/mutation-testing.md",
  "Mozilla HTTP Observatory: A+ on both public sites": "docs/evidence/observatory.md",
};
/** The standards row: how it is built and released, each badge linking where that is shown or checked. */
const STANDARDS_ROW: Record<string, string> = {
  "CodeQL": "https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/github-code-scanning/codeql",
  "OpenSSF Scorecard": "https://scorecard.dev/viewer/?uri=github.com/agamemnon-coder/x402-business-agents",
  "License: MIT": "LICENSE",
  "REUSE 3.3: compliant": "REUSE.toml",
  "Releases: Sigstore-signed, SLSA 3, reproducible": "docs/security/release-verification.md",
  "Latest release": "https://github.com/agamemnon-coder/x402-business-agents/releases/latest",
};

describe("README badges", () => {
  // 22 Dec 2026 (the owner: the README in the site's look): one row of five under the hero and the buttons, ink and teal
  // (src/ui/badgeLook.ts); the CI badge is GitHub's own since 27 Dec 2026 (src/ui/ownBadges.ts), and says passing or failing in
  // words. What each partner ran on is under "Built with".
  it("is one row on the README's front page, under the hero and the buttons: CI, test money, releases, OpenSSF, the licence", () => {
    const fl = front.split("\n");
    const row = fl.find((l) => l.startsWith("[![CI]("))!;
    expect(fl.indexOf(row)).toBeGreaterThan(lineOf(fl, heroLine()));
    expect(fl.indexOf(row)).toBeLessThan(fl.indexOf("## Why"));
    expect(fl.filter((l) => /\[!\[[^\]]*\]\(https:\/\//.test(l))).toEqual([row]);
    expect(names(row)).toEqual(["CI", "Test money only", "Releases: signed and reproducible", "OpenSSF Best Practices: silver", "License: MIT"]);
    expect(restyleBadges(row)).toBe(row);
    for (const b of badgesOn(row).slice(1)) expect(b.img).toMatch(/-007f78\?style=flat-square&labelColor=0b1c2c$/);
    const ci = badgeNamed(row, "CI");
    expect(ci.img).toBe("https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main");
    expect(ci.href).toBe("https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain");
    expect(linked(row)["Test money only"]).toBe("#what-is-not-finished");
    expect(linked(row)["OpenSSF Best Practices: silver"]).toBe("https://www.bestpractices.dev/projects/16923");
    for (const b of badgesOn(row)) if (!/^https?:/.test(b.href)) expect({ href: b.href, resolves: linkResolves("README.md", b.href, read) }).toEqual({ href: b.href, resolves: true });
    // Sandbox or testnet for a partner: at least one live run of that partner in the run records.
    const live = Object.fromEntries(partnerTiles().map((t) => [t.name, t.runs]));
    for (const n of ["Airwallex", "Alta", "Visa via Airi"]) expect({ n, runs: (live[n] ?? 0) > 0 }).toEqual({ n, runs: true });
  });

  it("is one compact row under the title: CI, OpenSSF, the partners as they ran, test money only", () => {
    // In docs/readme-in-full.md since 13 Dec 2026: the row first in its centred top, the quality row under it.
    expect(lines.indexOf(topLine)).toBe(nextNonBlank(lines, lines.indexOf('<div align="center">', lines.findIndex((l) => l.startsWith("Moved from the [README]")))));
    const claude = CLAUDE;
    expect(claude.byClaude).toBe(stripFigures().decisions);
    expect(names(topLine)).toEqual(["CI", "OpenSSF Best Practices", "Airwallex: sandbox", "Alta (formerly Metal): testnet", "Visa via Airi: sandbox", "T:0: sandbox ledger", "Test money only"]);
    // Review, 21 Nov: the Claude badge says its scope (the long run of 20 Nov, not the main run's 24) and links its record.
    const day = CLAUDE_DAY;
    expect(names(qualityLine).slice(0, 3)).toEqual(["Tests: from docs/assets/test-summary.json", "Coverage: from docs/badges/coverage.json", `Claude: ${claude.byClaude} decisions, ${day} long run`]);
    expect(figure(`Claude: ${claude.byClaude} decisions, ${day} long run`)).toEqual({ label: "Claude", message: `${claude.byClaude} decisions, ${day} long run`, href: claude.log });
    expect(readme).not.toMatch(/Claude: 24 decisions|Claude-24_decisions/);
    // Sandbox or testnet for a partner: at least one live run of that partner in the run records (the tiles on /proof count them).
    const live = Object.fromEntries(partnerTiles().map((t) => [t.name, t.runs]));
    for (const n of ["Airwallex", "Alta", "Visa via Airi", "T:0"]) expect({ n, runs: (live[n] ?? 0) > 0 }).toEqual({ n, runs: true });
    // The tests and coverage (and Dafny below): static badges whose text is the committed record's, word for word (24 Nov:
    // shields.io could no longer fetch raw.githubusercontent.com, so badges read from the repository at view time showed
    // as broken images). The test count is the last full run's (test-summary.json); coverage names its own, separate run.
    const summary = JSON.parse(readFileSync(new URL("../docs/assets/test-summary.json", import.meta.url), "utf8")) as { passed: number };
    const covBadge = JSON.parse(readFileSync(new URL("../docs/badges/coverage.json", import.meta.url), "utf8")) as { label: string; message: string };
    // Each badge says its record's words and links its record; the colour is checked once, per group, below.
    expect(figure("Tests: from docs/assets/test-summary.json")).toEqual({ label: "tests, last full run", message: `${summary.passed} passing`, href: "docs/assets/test-summary.json" });
    expect(figure("Coverage: from docs/badges/coverage.json")).toEqual({ label: covBadge.label, message: covBadge.message, href: "docs/evidence/coverage.md" });
    // No badge asks shields.io to fetch a file from the repository at view time. The one kind of dynamic badge allowed
    // reads build.sha from a live Worker's health answer (the commit that is live, scripts/deploy.ts), nothing else.
    const LIVE_HEALTH = new Set(["https://purser-try.max-31b.workers.dev/v1/health", "https://purseragent.com/health"]);
    for (const m of readme.matchAll(/https:\/\/img\.shields\.io\/(?:endpoint|badge\/dynamic)[^)\s"]*/g)) {
      const u = new URL(m[0]);
      expect({ badge: m[0], live: u.pathname === "/badge/dynamic/json" && LIVE_HEALTH.has(u.searchParams.get("url") ?? "") && u.searchParams.get("query") === "$.build.sha" }).toEqual({ badge: m[0], live: true });
    }
    expect(existsSync(new URL("../docs/badges/coverage.json", import.meta.url))).toBe(true);
    const cov = JSON.parse(readFileSync(new URL("../docs/evidence/coverage.json", import.meta.url), "utf8")) as { run: { commit: string; result: { passed: number; failed: number; skipped: number } } };
    const r = cov.run.result;
    expect(readme).toContain(`The coverage badge is from a separate, earlier coverage run on commit \`${cov.run.commit}\` (${r.passed.toLocaleString("en-GB")} passed, ${r.failed} failed`);
    expect(readme).toContain(`, ${r.skipped} skipped: [coverage.md](docs/evidence/coverage.md))`);
    for (const l of [topLine, qualityLine]) for (const u of l.matchAll(/img\.shields\.io\/[^)]+/g)) expect(u[0]).toContain("style=flat-square");
    // 4 Dec 2026 (owner): the rest of the badges right under it, then the one-line value (Home's words, src/config/brand.ts).
    expect(nextNonBlank(lines, lines.indexOf(topLine))).toBe(lines.indexOf(qualityLine));
    expect(lines[nextNonBlank(lines, lines.indexOf(qualityLine))]).toBe(`**${README_WHAT}**`);
  });

  // 29 Nov (Max: "the colours tight and well ordered, it is a bit too much, only blue"): one colour per meaning, one
  // group per row. Since 22 Dec 2026 two colours: where it runs and test money, slate; what is measured, proven, built
  // and released, teal (src/ui/badgeLook.ts). The proof row and the standards row are one line, split by a <br>.
  it("gives each group one colour: the rails, OpenSSF and test money slate, the proof and the standards teal", () => {
    const colour = (l: string) => Object.fromEntries([...l.matchAll(/\[!\[([^\]]+)\]\(https:\/\/img\.shields\.io\/badge\/[^)]*-([0-9a-f]{6})\?style=flat-square&labelColor=0b1c2c\)/g)].map((m) => [m[1], m[2]]));
    expect(colour(topLine)).toEqual({ "OpenSSF Best Practices": BADGE_SLATE, "Airwallex: sandbox": BADGE_SLATE, "Alta (formerly Metal): testnet": BADGE_SLATE, "Visa via Airi: sandbox": BADGE_SLATE, "T:0: sandbox ledger": BADGE_SLATE, "Test money only": BADGE_SLATE });
    const [proof, standards] = qualityLine.split("<br>");
    expect(qualityLine.split("<br>")).toHaveLength(2);
    expect(new Set(Object.values(colour(proof!)))).toEqual(new Set([BADGE_TEAL]));
    // Every badge of the proof row is a static badge in that green (none escapes the colour check), and each row holds
    // exactly the badges listed above (PROOF_ROW, STANDARDS_ROW), each linking its record.
    expect(Object.keys(colour(proof!)).sort()).toEqual(badgesOn(proof!).map((b) => b.name).sort());
    expect(linked(proof!)).toEqual(PROOF_ROW);
    expect(linked(standards!)).toEqual(STANDARDS_ROW);
    expect(new Set(Object.values(colour(standards!)))).toEqual(new Set([BADGE_TEAL]));
    // 30 Nov (repo audit): JUDGES.md's badges in the same scheme, each badge the colour of its meaning here.
    const judges = read("JUDGES.md");
    const judgesColours = colour(judges);
    expect(Object.keys(judgesColours)).toHaveLength((judges.match(/img\.shields\.io\/badge\//g) ?? []).length);
    expect(judgesColours).toEqual({ "Airwallex: sandbox": BADGE_SLATE, "Alta (formerly Metal): testnet": BADGE_SLATE, "Visa via Airi: sandbox": BADGE_SLATE, "T:0: sandbox ledger": BADGE_SLATE, "Test money only": BADGE_SLATE, "Tests: from docs/assets/test-summary.json": BADGE_TEAL, "Verify: offline, no keys": BADGE_TEAL, "License: MIT": BADGE_TEAL });
  });

  // 21 Nov, later (Max): "make sure the rest of the badges is there too, underneath"; and the Claude badge without its date.
  it("keeps the rest in one row above the one-line value, each badge saying what its record says", () => {
    expect(qualityLine).not.toBe("");
    expect(nextNonBlank(lines, lines.indexOf(qualityLine))).toBe(lineOf(lines, `**${README_WHAT}**`));
    const { n, ev, after } = heldOut();
    expect([ev.held_out, after.held_out]).toEqual([true, false]);
    // 22 Nov (the owner: "14 → 0"): the blind run → the same cases after the fixes, each from its record: the badge's
    // name (heldOut().name) is a key of PROOF_ROW, and the rows' badges and links are checked in the colour test above.
    const mutationName = MUTATION_NAME;
    // Every record and page a badge of the row links is there (the file, and its heading for a #anchor).
    for (const href of [...Object.values(PROOF_ROW), ...Object.values(STANDARDS_ROW)]) expect({ href, resolves: linkResolves("README.md", href, read) }).toEqual({ href, resolves: true });
    expect(qualityLine).toContain(`-${ev.totals.purser_script.wrong_payments}_%E2%86%92_${after.totals.purser_script.wrong_payments}_wrong_payments-`);
    expect(qualityLine).toContain(`](docs/evals/adversarial-v${n}.md)`);
    expect(readme).not.toMatch(/worst-case AI[^\n]*0 wrong payments|worst--case_AI/);
    // 4 Dec 2026 (coordinator: bestpractices.dev's own image, /projects/16923/badge, showed as a broken image on GitHub,
    // the site not serving GitHub's image proxy reliably): a static shields.io badge in the row's flat-square style, grey
    // and silver as before, still linking the project's entry; its "silver" is the level docs/security/openssf-gold.md
    // records ("at the *silver* level since 19 November 2026").
    expect(topLine).toContain("[![OpenSSF Best Practices](https://img.shields.io/badge/openssf_best_practices-silver-46596a?style=flat-square&labelColor=0b1c2c)](https://www.bestpractices.dev/projects/16923)");
    expect(topLine).not.toContain("bestpractices.dev/projects/16923/badge");
    expect(read("docs/security/openssf-gold.md")).toContain("at the *silver* level");
    expect(qualityLine).toContain("actions/workflows/github-code-scanning/codeql/badge.svg");
    // 30 Nov 2026: SLSA Build Level 3, once slsa-verifier passed with the tag pinned on the releases since v1.5.0 (and
    // v1.4.0), checked again nightly by release-verify.yml with slsa-verifier pinned by version and SHA-256; and the
    // reproducible build, the source tarball rebuilt from the tag byte for byte by the same workflow
    // (docs/security/release-verification.md). 4 Dec 2026: with Sigstore, one "releases" badge in the standards row.
    const verify = read(".github/workflows/release-verify.yml");
    expect(verify).toMatch(/SLSA_VERIFIER_SHA256: [0-9a-f]{64}\n/);
    // 3 Dec: the tag pinned through scripts/release-provenance.ts, which pins it for every release but v1.6.1 and v1.7.0.
    expect(verify).toContain('--source-uri "github.com/$REPO" "$source_flag"');
    expect(read("scripts/release-provenance.ts")).toContain("`--source-tag=${tag}`");
    expect(verify).toContain("release-reproduce.sh");
    expect(verify).toMatch(/schedule:\n {4}- cron: /);
    expect(qualityLine).toContain("[![Releases: Sigstore-signed, SLSA 3, reproducible](https://img.shields.io/badge/releases-Sigstore_%C2%B7_SLSA_3_%C2%B7_reproducible-007f78?style=flat-square&labelColor=0b1c2c)](docs/security/release-verification.md)");
    for (const h of ["#slsa-build-level-3", "#reproducible-build"]) expect(linkResolves("README.md", `docs/security/release-verification.md${h}`, read)).toBe(true);
    const rv = read("docs/security/release-verification.md");
    expect(rv).toContain("PASSED: SLSA verification passed");
    // 30 Nov 2026 to 4 Dec 2026, a TLS badge and a post-quantum families badge: gone (owner, 4 Dec: they repeated the
    // Purser Security block, whose figures are checked in test/page-heroes-security.test.ts).
    expect(qualityLine).not.toMatch(/post--quantum|X25519MLKEM768/);
    expect(rv).toContain("REPRODUCED: x402-business-agents-v1.5.4.tar.gz rebuilt from the tag is the published file, byte for byte");
    // Mozilla HTTP Observatory: one static badge for both public sites, in the proof row's green, linked to the record
    // (docs/evidence/observatory.md) that holds both grades. 30 Nov, evening (the owner saw a broken image): shields.io's
    // live reading waited on Mozilla's scan and GitHub's image proxy gave up; the nightly observatory.yml keeps it true.
    const obs = read("docs/evidence/observatory.md");
    for (const h of ["kit11", "purser-try"]) expect(obs).toMatch(new RegExp(`\\| https://${h.replace("-", "\\-")}\\.max-31b\\.workers\\.dev [^|]*\\| \\*\\*A\\+\\*\\* \\|`));
    expect(qualityLine).toContain("[![Mozilla HTTP Observatory: A+ on both public sites](https://img.shields.io/badge/Mozilla_Observatory-A%2B_%C2%B7_A%2B-007f78?style=flat-square&labelColor=0b1c2c)](docs/evidence/observatory.md)");
    expect(read(".github/workflows/observatory.yml")).toContain('if (!["A+", "A"].includes(r.grade) || r.tests_failed !== 0)');
    // No accessibility badge until axe-core's nightly run has no serious or critical violation (docs/evidence/accessibility-axe.md).
    expect(readme).not.toMatch(/\[!\[axe/i);
    // 30 Nov: two live badges, neither read from a file in the repository: OpenSSF Scorecard's own badge (scorecard.yml
    // publishes its results), and the latest release, which shields.io reads from GitHub's releases API in the brand's
    // blue. Coverage stays a static badge from docs/badges/coverage.json (no endpoint badge, above).
    expect(read(".github/workflows/scorecard.yml")).toMatch(/publish_results: true/);
    expect(qualityLine).toContain("[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/agamemnon-coder/x402-business-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/agamemnon-coder/x402-business-agents)");
    expect(qualityLine).toContain("[![Latest release](https://img.shields.io/github/v/release/agamemnon-coder/x402-business-agents?style=flat-square&labelColor=0b1c2c&color=007f78&label=latest%20release)](https://github.com/agamemnon-coder/x402-business-agents/releases/latest)");
    // "More": the Releases line leads with the latest release and the changelog; the roadmap, Discussions and the
    // security advisories are linked.
    const releases = lines.find((l) => l.startsWith("- **Releases:**"))!;
    expect(releases.startsWith("- **Releases:** [the latest release](https://github.com/agamemnon-coder/x402-business-agents/releases/latest) ")).toBe(true);
    expect(releases).toContain("[CHANGELOG.md](CHANGELOG.md)");
    const more = readme.slice(readme.indexOf("\n## More\n"));
    for (const href of ["(ROADMAP.md)", "(https://github.com/agamemnon-coder/x402-business-agents/discussions)", "(https://github.com/agamemnon-coder/x402-business-agents/security/advisories)"]) expect(more).toContain(href);
    // 30 Nov (repo audit): mutation testing, every mutant that can change behaviour caught, from its record.
    const caught = mutationCaught().replaceAll(",", "%2C");
    expect(qualityLine).toContain(`[![${mutationName}](https://img.shields.io/badge/mutation_tests-${caught}_of_${caught}_caught-007f78?style=flat-square&labelColor=0b1c2c)](docs/evidence/mutation-testing.md)`);
    expect(readFileSync(new URL("../docs/evidence/mutation-testing.md", import.meta.url), "utf8")).toContain(`Every mutant that can change what the code does is caught: ${mutationCaught()} of\n${mutationCaught()}.`);
    // REUSE: reuse lint runs in CI (job reuse) over REUSE.toml.
    expect(qualityLine).toContain("(REUSE.toml)");
    expect(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")).toMatch(/\n {2}reuse:\n[\s\S]*?uses: fsfe\/reuse-action@[0-9a-f]{40}/);
    // Sigstore-signed releases (the "releases" badge): the release workflow attests every file it publishes (actions/attest, id-token).
    const release = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
    expect(release).toMatch(/uses: actions\/attest@[0-9a-f]{40}/);
    expect(release).toContain("id-token: write");
    // The TLA+ and Dafny badges: gone 4 Dec 2026 (owner), the block's "Formal proofs" point links both records.
    expect(qualityLine).not.toContain("(docs/evidence/formal-model.md)");
    // The proof strip heads "The proof", under the centred top.
    const stripAt = lines.findIndex((l) => l.startsWith('<a href="https://purseragent.com/proof"><picture>'));
    expect(stripAt).toBe(lines.indexOf("## The proof") + 2);
    expect(lines[stripAt]!.startsWith('<a href="https://purseragent.com/proof"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/proof-strip-dark.svg"><img src="docs/assets/readme/proof-strip-light.svg" alt="')).toBe(true);
    expect(front).toMatch(/\*\*\d+ tests passing\*\*/); // the count's line is on the front page's Proof (npm run test-count)
  });

  // 20 Nov (owner): the demo, /try and /proof on the first screen. 21 Nov 2026 (Max, above): a small demo, then the three
  // steps with it (the video is the first step); "Verify a payment (3 commands)" lower, as its own section.
  it("puts the small demo under the pitch, then the three steps: the video, /try, /proof", () => {
    // 2 Dec 2026: by what each block is, not its line number (the contents moved twice on 1 Dec, each move shifting
    // every line below it). The demo under the pitch and the badges, the three steps right under the demo, the sponsor
    // tracks after them, all in the centred top (the first screen, above every section).
    // 13 Dec 2026: the small demo is the README's front page's one picture, right under its centred top; the three steps
    // stay under the pitch in docs/readme-in-full.md.
    const fl = front.split("\n");
    expect(lineOf(fl, readmeDemoLine())).toBeGreaterThan(fl.indexOf("## How it works")); // under the architecture, since the hero banner
    const from = lines.findIndex((l) => l.startsWith("Moved from the [README]")), t = centredTop(lines.slice(from)); // its own header first
    const top = { start: t.start + from, end: t.end + from };
    const [pictures, links] = readmeStepLines();
    expect(inOrder([lines.indexOf(qualityLine), lineOf(lines, `**${README_WHAT}**`), lineOf(lines, pictures), top.end])).toBe(true);
    expect(nextNonBlank(lines, lineOf(lines, `**${README_WHAT}**`))).toBe(lineOf(lines, pictures));
    expect(nextNonBlank(lines, lineOf(lines, pictures))).toBe(lineOf(lines, links));
    expect([...links.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1])).toEqual(["https://youtu.be/gEUm8RlhZac", "https://purseragent.com/try", "https://purseragent.com/proof"]);
    expect([...pictures.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])).toEqual(["https://youtu.be/gEUm8RlhZac", "https://purseragent.com/try", "https://purseragent.com/proof"]);
    expect(pictures).toContain('<img src="docs/assets/readme/demo-thumb.jpg" alt="1 · Watch the demo: Purser on YouTube (3:15)" width="32%">');
    const tracks = lineStarting(lines, "| Sponsor track |");
    expect(inOrder([lineOf(lines, links), tracks, top.end])).toBe(true);
    expect(lines[tracks]).toContain("(test money)"); // the honesty label on the table of what ran live
    expect(readme).not.toContain("4. [Verify a payment (3 commands)]");
    expect(front).toContain("\n## Verify it yourself in 3 commands\n");
    expect(readme.split("youtu.be/RXZt1NoXEG4").length - 1).toBe(1); // 29 Nov (owner): the 1.5 film, in the one quiet line under the demo
    expect(readme).not.toContain("youtu.be/n3HLVGROJc4");
    expect(readme).toContain("(https://purseragent.com/proof)");
    expect(readme).not.toContain("kCUsFHrxE-o");
  });

  // 30 Nov, the owner asked for the awesome-github-badges and shieldcn badges. The first screen stays as it was (a badge
  // wall beside no customers reads badly): the full set is docs/badges.md, and the README gains one row, under "More",
  // of the live ones that say most about the project's health. Every badge in it is read live from GitHub by shields.io
  // (the workflows' state in their own green or red, never recoloured; the counts in the brand's blue), except Node's,
  // a static badge whose text is package.json's engines field, word for word. Still no shields.io endpoint or dynamic
  // badge (the rule above): shields.io could not fetch raw.githubusercontent.com on 24 Nov. shieldcn can, so its badges
  // that read a file are on docs/badges.md (test/badges-page.test.ts).
  it("has one project-health row under More, live from GitHub, linked to docs/badges.md", () => {
    // The row's own line right under "## More", saying live and linking the full set; the row right under it.
    const at = lineStarting(lines, "**Project health**");
    expect(nextNonBlank(lines, lineOf(lines, "## More"))).toBe(at);
    expect(lines[at]).toMatch(/\blive\b/);
    expect(lines[at]).toContain("](docs/badges.md)");
    const row = lines[nextNonBlank(lines, at)]!;
    expect(names(row)).toEqual(["OSV-Scanner: live", "Nightly evidence: live", "Dependabot updates: live", "Last commit: live", "Commit activity: live", "Open issues: live", "Open pull requests: live", "Top language: live", "Node.js: package.json engines"]);
    const all = [...row.matchAll(/!\[[^\]]*\]\((https:\/\/[^)]+)\)/g)].map((m) => m[1]!), imgs = all.filter((u) => u.startsWith("https://img.shields.io/"));
    expect(all).toHaveLength(9);
    // A workflow's state is GitHub's own badge since 27 Dec 2026 (src/ui/ownBadges.ts); the counts are still read by shields.io.
    for (const u of all.filter((x) => !imgs.includes(x))) expect(u).toMatch(/^https:\/\/github\.com\/agamemnon-coder\/x402-business-agents\/actions\/workflows\/[\w.-]+\.yml\/badge\.svg/);
    for (const u of imgs) {
      expect(u).toContain("style=flat-square&labelColor=0b1c2c");
      if (u.includes("/actions/workflow/status/")) expect({ u, recoloured: /[?&]color=/.test(u) }).toEqual({ u, recoloured: false });
      else expect({ u, teal: /[?&]color=007f78|-007f78\?/.test(u) }).toEqual({ u, teal: true });
      if (u.includes("/github/")) expect(u).toContain("/agamemnon-coder/x402-business-agents");
    }
    for (const w of [...row.matchAll(/x402-business-agents\/actions\/workflows\/([\w.-]+\.yml)\/badge\.svg/g)].map((m) => m[1]!)) expect(existsSync(new URL(`../.github/workflows/${w}`, import.meta.url))).toBe(true);
    const engines = (JSON.parse(read("package.json")) as { engines: { node: string } }).engines.node;
    const enc = (t: string) => encodeURIComponent(t.replace(/-/g, "--").replace(/_/g, "__").replace(/ /g, "_"));
    expect(row).toContain(`[![Node.js: package.json engines](https://img.shields.io/badge/node-${enc(engines)}-007f78?style=flat-square&labelColor=0b1c2c)](package.json)`);
    // Below the first screen: after the demo, the steps, the proof and How it works.
    expect(at).toBeGreaterThan(lines.indexOf("## Try it in 2 minutes"));
  });

  // Since 13 Nov (the enterprise README): three proofs, each with its record, and "test money only". 21 Nov 2026: the
  // live demo's line went (the three steps on top link /try, the demo and /proof).
  it("opens How it works with three proofs with their records, and says test money only", () => {
    expect(lines.some((l) => l.startsWith("**Live demo: "))).toBe(false);
    // 19 Nov 2026 (README tightened for the judges): one "How it works" (the 3 steps, the three proofs, the sequence
    // diagram), the passkey named, as the 3 steps above it name it (Face ID on iPhone).
    expect(lines).not.toContain("## How it works in 3 steps");
    const proofs = lines.slice(lines.indexOf("## How it works")).filter((l) => l.startsWith("- **")).slice(0, 3);
    expect(proofs.map((l) => /^- \*\*([^.:]+)/.exec(l)![1])).toEqual(["A passkey signs the exact terms", "Limits are enforced in 3 layers", "The audit chain is anchored on chain"]);
    for (const l of proofs) expect({ l: l.slice(0, 40), record: /\[record\]\(docs\/runs\/[^)]+\)/.test(l) }).toEqual({ l: l.slice(0, 40), record: true });
    for (const r of proofs.flatMap((l) => [...l.matchAll(/\(docs\/runs\/([^)]+)\)/g)].map((m) => m[1]!))) expect({ r, there: existsSync(new URL(`../docs/runs/${r}`, import.meta.url)) }).toEqual({ r, there: true });
    expect(proofs[1]).toContain("(https://purseragent.com/api/metal/mandates)");
    expect(proofs[1]).toContain("or the recorded 12 Nov snapshot when the chain does not answer");
    expect(readme).toContain("**Run live on test money** (Alta testnet, Airwallex sandbox, Visa via Airwallex Airi (sandbox), Claude): ");
  });
});
