// Whether a pull request changes documentation only (.github/workflows/ci.yml, job changes): then the browser jobs
// (judge, try-walk, webkit, firefox), which take most of CI's time and test only what the pages render, are skipped;
// the test job and every other check still run. A skipped job reports itself as passed, so the required checks still
// report; when this job fails or is cancelled the browser jobs run anyway (ci.yml's `if:`), so it can never let a
// code change through untested.
//
// Documentation only means every changed file is Markdown outside the places the pages and the judge's replay read
// from: no source (src/, cloud/, worker/, sdk/, integrations/), no tests or fixtures, no recorded runs, demo, evidence or
// release notes (docs/runs/, docs/demo/, docs/evidence/, docs/releases/), and not README.md or docs/claims.md, which
// pages read and render. Anything else (code, config, images, JSON, a workflow) is not documentation only.
//
// Plain TypeScript with node: built-ins only (Node strips the types itself, 22.18 and later):
//   node scripts/ci-changes.ts < changed-files.txt    prints docs-only=true or docs-only=false
import { readFileSync } from "node:fs";
import process from "node:process";

/** Markdown the pages, the replay or the tests' records read: a change to one of these runs the browser jobs. */
export const READ_BY_PAGES = ["README.md", "docs/claims.md"];
/** Folders whose Markdown is input to the pages or the judge's replay, or is code's neighbour. */
export const NOT_DOCS = ["src/", "cloud/", "worker/", "sdk/", "integrations/", "test/", "fixtures/", "docs/runs/", "docs/demo/", "docs/evidence/", "docs/releases/", ".github/"];

/** Whether one changed file is documentation only. */
export const isDocsOnly = (f: string): boolean => f.endsWith(".md") && !READ_BY_PAGES.includes(f) && !NOT_DOCS.some((p) => f.startsWith(p));

/** Whether a change (its file list, one path each) is documentation only; an empty list is not. */
export const docsOnly = (files: string[]): boolean => files.length > 0 && files.every(isDocsOnly);

if (process.argv[1]?.endsWith("ci-changes.ts")) {
  const files = readFileSync(0, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  const only = docsOnly(files);
  console.log(`docs-only=${only}`);
  console.error(`${files.length} changed files: ${only ? "documentation only, the browser jobs are skipped" : "not documentation only, every job runs"}`);
}
