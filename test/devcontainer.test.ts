// The dev container installs the tools CI installs, at CI's pins (.devcontainer/tools.sh, 2 December): Playwright's
// Chromium, OPA by version and SHA-256, xmllint; Dafny and TLC come from their own pinned scripts on first use.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the dev container's tools", () => {
  const tools = read(".devcontainer/tools.sh");
  const container = JSON.parse(read(".devcontainer/devcontainer.json").replace(/^\s*\/\/.*$/gm, "")) as { postCreateCommand: string };

  it("are installed once after npm ci", () => {
    expect(container.postCreateCommand).toBe("npm ci --ignore-scripts --no-audit --no-fund && bash .devcontainer/tools.sh");
  });

  it("use CI's OPA version and checksum, check it before installing, and Chromium from the lockfile's Playwright", () => {
    const ci = parseYaml(read(".github/workflows/ci.yml")) as { jobs: Record<string, { steps: { name?: string; env?: Record<string, string> }[] }> };
    const opa = ci.jobs["test-shard"]!.steps.find((s) => s.name === "OPA (pinned)")!.env!;
    expect(tools).toContain(`OPA_VERSION=${opa.OPA_VERSION}\n`);
    expect(tools).toContain(`OPA_SHA256=${opa.OPA_SHA256}\n`);
    expect(tools.indexOf("sha256sum -c -")).toBeLessThan(tools.indexOf("install -m 0755"));
    expect(tools).toContain("npx playwright install --with-deps chromium");
    expect(tools).toContain("libxml2-utils");
    expect(tools).toMatch(/^set -euo pipefail$/m);
  });
});
