// The agent projects page's pins are the repository's (docs/agent-projects.md, X-591-006). Breaks if the lockfile or a
// workflow moves a pin without the page.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/agent-projects.md", "utf8");
const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as { packages: Record<string, { version: string }> };

describe("adopted agent projects are pinned as the page says", () => {
  it("npm packages", () => {
    for (const n of ["@anthropic-ai/sdk", "@modelcontextprotocol/sdk"]) {
      const v = lock.packages[`node_modules/${n}`]!.version;
      expect(page, n).toContain(`(\`${n}\`) | ${v} (package-lock.json`);
    }
  });
  it("the Claude Code Action commit", () => {
    const sha = /\| commit `([0-9a-f]{40})`/.exec(page)![1]!;
    for (const f of [".github/workflows/claude-security-review.yml", ".github/workflows/claude-security-audit.yml"]) expect(readFileSync(f, "utf8"), f).toContain(`anthropics/claude-code-action@${sha}`);
  });
});
