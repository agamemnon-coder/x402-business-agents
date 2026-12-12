// npm run assurance:trace [-- --check]: docs/assurance-trace.json, each money invariant of docs/assurance.md traced to
// its code, tests, CI job, the release that shipped the code and its runtime record (src/ops/assuranceTrace.ts,
// P01-015). --check exits 1 when the committed file is not what this checkout gives. Reads git only (tags too).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { buildTrace, type Git } from "../src/ops/assuranceTrace.js";

const OUT = "docs/assurance-trace.json";
const git = (args: string[]): string | null => { try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; } };
const releaseTag = /^v\d+\.\d+\.\d+$/;
const g: Git = {
  lastCommit: (file) => git(["log", "-1", "--format=%H", "--", file]),
  firstTagContaining: (c) => (git(["tag", "--contains", c, "--sort=version:refname"]) ?? "").split("\n").find((t) => releaseTag.test(t)) ?? null,
  latestTag: () => (git(["tag", "--sort=-version:refname"]) ?? "").split("\n").find((t) => releaseTag.test(t)) ?? null,
};
const text = `${JSON.stringify(buildTrace(readFileSync("docs/assurance.md", "utf8"), g), null, 2)}\n`;
if (process.argv.includes("--check")) {
  const same = (() => { try { return readFileSync(OUT, "utf8") === text; } catch { return false; } })();
  console.log(same ? `${OUT} is current` : `${OUT} is not current: npm run assurance:trace`);
  process.exit(same ? 0 : 1);
}
writeFileSync(OUT, text);
console.log(`wrote ${OUT}`);
