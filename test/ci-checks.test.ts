// "Checked on every change" (15 Nov, Max: "add the CI"): one line per CI job on /proof and /security, each job one that
// the workflows really run, the test count from the last full run's summary, text links only.
import { withoutAccent } from "../src/ui/siteFlow.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CI_NOTE, CI_RUNS_URL, CI_TITLE, CODEQL_URL, DOCS_SKIP, ciChecksHtml, ciJobs, otherChecks } from "../src/redesign/ciChecks.js";
import { proofPage } from "../src/redesign/proof.js";
import { securityPage } from "../src/redesign/security.js";

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const tap = readFileSync(new URL("../.github/workflows/tap-interop.yml", import.meta.url), "utf8");
const summary = JSON.parse(readFileSync(new URL("../docs/assets/test-summary.json", import.meta.url), "utf8")) as { passed: number; date: string };

describe("Checked on every change", () => {
  // Outside audit, 22 November: the list said 8 jobs and named two that do not run on every change (interop, CodeQL)
  // while leaving out formal, formal-dafny and reuse. It is now every job of ci.yml, in its order, read from ci.yml here.
  it("lists every job of ci.yml, in its order, and the checks outside it apart, each saying when it runs", () => {
    // 30 Nov: the test job runs in parts side by side (static, four shards, test-extra) and the job named test merges
    // them; changes decides whether a pull request is documentation only. Those helper jobs report under the test
    // check (or decide), so the page lists the checks a person reads: every other job, in ci.yml's order.
    // 2 Dec: judge's browser checks run in parts too (judge-browser, a matrix just before it), and the job named judge
    // fails unless every part passed: judge-browser reports under the judge check.
    const HELPERS = ["changes", "static", "test-shard", "test-extra", "judge-browser"];
    const all = [...ci.slice(ci.indexOf("\njobs:\n")).matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((m) => m[1]!);
    expect(all.slice(0, 4)).toEqual(HELPERS.slice(0, 4));
    expect(all.indexOf("judge-browser")).toBe(all.indexOf("judge") - 1);
    const top = all.filter((j) => !HELPERS.includes(j));
    expect(top.length).toBe(10);
    expect(ciJobs().map((j) => j.job)).toEqual(top);
    // ci.yml runs on every push to main and every pull request, with no paths filter. The only job conditions: test
    // merges its parts unless the run was cancelled, and the four browser jobs are skipped on a pull request that
    // changes documentation only (scripts/ci-changes.ts), and run whenever changes did not succeed.
    expect(ci).toMatch(/^on:\n(?:.*\n)*? {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/m);
    const conditions = [...ci.matchAll(/^ {2}([a-z][a-z0-9-]*):\n(?: {4}[^\n]*\n)*? {4}if: ([^\n]+)$/gm)].map((m) => [m[1], m[2]]);
    const skip = "${{ !cancelled() && (needs.changes.result != 'success' || needs.changes.outputs.docs-only != 'true') }}";
    expect(conditions).toEqual([["test", "${{ !cancelled() }}"], ["judge-browser", skip], ["judge", "${{ !cancelled() }}"], ["try-walk", skip], ["webkit", skip], ["firefox", skip]]);
    // 30 Nov (buyer review): the page says which jobs a documentation-only pull request skips: exactly those of ci.yml
    // (judge's browser checks are its parts in judge-browser).
    expect(ciJobs().filter((j) => j.docsSkip).map((j) => j.job)).toEqual(conditions.filter(([, c]) => c === skip).map(([j]) => (j === "judge-browser" ? "judge" : j)));
    for (const j of ciJobs()) expect(ciChecksHtml().includes(`<code>${j.job}</code> <span>${j.what} <small>${DOCS_SKIP}</small>`)).toBe(!!j.docsSkip);
    expect(ciChecksHtml()).toContain(`<p class="cinote">${CI_NOTE}</p>`);
    expect(CI_NOTE).toContain("documentation only skips the four browser jobs (judge, try-walk, webkit, firefox)");
    expect(ciChecksHtml()).not.toMatch(/every one (of them )?runs? on every change/i);
    expect(ci.slice(0, ci.indexOf("\njobs:\n"))).not.toMatch(/paths/);
    expect(otherChecks().map((j) => j.job)).toEqual(["interop", "CodeQL"]);
    expect(tap).toMatch(/^ {2}interop:$/m);
    expect(tap).toMatch(/^ {2}push:\n {4}paths:/m);
    expect(otherChecks()[0]!.what).toContain("only when that code changes");
    expect(otherChecks()[1]!.what).toContain("GitHub's default setup, beside ci.yml");
    expect(ciChecksHtml()).toContain("Also, not on every change:");
    expect(ci).toContain("npm run judge -- --check");
    expect(ci).toContain("gitleaks");
    expect(ci).toContain("semgrep");
    expect(ci).toContain("bash scripts/formal.sh");
    expect(ci).toContain("bash scripts/formal-dafny.sh");
    expect(ci).toContain("reuse lint");
  });

  it("takes the test count from docs/assets/test-summary.json, on a line that names it", () => {
    expect(ciChecksHtml()).toContain(`<li data-rec="docs/assets/test-summary.json" title="${summary.passed.toLocaleString("en-GB")} tests passed`);
    // With the run's day beside it (outside audit, 22 November): the summary's date, its commit's. 4 Dec: the test-badge
    // merge recorded a new full run (docs/assets/test-summary.json: 15,663 passed at 76f857b9, 2026-12-04).
    expect(summary.date).toBe("2026-12-04");
    expect(ciChecksHtml()).toContain(`${summary.passed.toLocaleString("en-GB")} tests (4 Dec), plus typecheck`);
    expect(ciChecksHtml()).not.toMatch(/\d+\/\d+/);
  });

  it("links the runs on main, code scanning and /verify as text, no badge images", () => {
    const h = ciChecksHtml();
    expect(h).toContain(`href="${CI_RUNS_URL.replace(/&/g, "&amp;")}"`);
    expect(h).toContain(`href="${CODEQL_URL}"`);
    expect(h).toContain('And you can check a payment yourself on <a href="/verify">/verify</a>.');
    expect(h).not.toMatch(/<img|shields\.io/);
  });

  it("is on /proof (under the fold, above the utility links) and on /security", () => {
    const proof = withoutAccent(proofPage()); // the accent words are the site's (src/ui/siteFlow.ts)
    expect(proof).toContain(`<h2 id="cichk-h">${CI_TITLE}</h2>`);
    expect(proof.indexOf('class="cichk"')).toBeGreaterThan(proof.indexOf('id="details"'));
    expect(proof.indexOf('class="cichk"')).toBeLessThan(proof.indexOf('<nav class="util"'));
    expect(withoutAccent(securityPage())).toContain(`<h2 id="cichk-h">${CI_TITLE}</h2>`);
  });
});
