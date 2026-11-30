// The repository's own files for people who report, ask or sponsor (30 November): the bug report is a form with its
// required fields and a required promise that nothing real or secret is in it; the issue chooser offers the private
// security route, Discussions and /try; the Sponsor button points to /business; generated files are marked so GitHub
// folds their diffs.
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the bug report form", () => {
  const form = read(".github/ISSUE_TEMPLATE/bug_report.yml");
  /** Each field of the form: its id, its type and whether it is required. */
  const fields = [...form.matchAll(/^ {2}- type: (\w+)\n {4}id: ([\w-]+)\n([\s\S]*?)(?=^ {2}- type: |(?![\s\S]))/gm)].map((m) => ({ type: m[1], id: m[2], required: /required: true/.test(m[3]!) }));

  it("replaces the old Markdown template", () => {
    expect(existsSync(".github/ISSUE_TEMPLATE/bug_report.md")).toBe(false);
    expect(form).toMatch(/^name: Bug report$/m);
    expect(form).toMatch(/^labels: \[bug\]$/m);
  });

  it("requires the surface, the build, the steps, what happened, and the redaction promise", () => {
    expect(fields).toEqual([
      { type: "dropdown", id: "surface", required: true },
      { type: "input", id: "build", required: true },
      { type: "textarea", id: "steps", required: true },
      { type: "textarea", id: "expected", required: true },
      { type: "checkboxes", id: "redacted", required: true },
    ]);
    for (const s of ["A page", "The CLI", "The SDK", "The MCP server", "The n8n node", "The API"]) expect(form).toContain(`        - ${s}`);
    expect(form).toContain("`build.sha` from /v1/health");
    expect(form).toContain("from /health");
    expect(form).toContain("- label: I removed secrets, real invoices, names, IBANs and e-mail addresses; examples are synthetic or redacted.\n          required: true");
  });

  it("names the build where the health endpoints really give it", () => {
    expect(read("cloud/src/app.ts")).toMatch(/path: "\/v1\/health"[\s\S]{0,2000}build: \{ sha: c\.env\.build\?\.sha/);
    expect(read("worker/src/core.ts")).toMatch(/route\("GET", "\/health"\)[\s\S]{0,1500}const build = \{ sha: this\.opts\.build\?\.sha/);
  });
});

describe("the issue chooser", () => {
  const config = read(".github/ISSUE_TEMPLATE/config.yml");

  it("has no blank issue, and links the private security route, Discussions and /try", () => {
    expect(config).toMatch(/^blank_issues_enabled: false$/m);
    const urls = [...config.matchAll(/^ {4}url: (\S+)$/gm)].map((m) => m[1]);
    expect(urls).toEqual([
      "https://github.com/agamemnon-coder/x402-business-agents/security/advisories/new",
      "https://github.com/agamemnon-coder/x402-business-agents/discussions",
      "https://kit11.max-31b.workers.dev/try",
    ]);
    expect(config).toContain("SECURITY.md");
  });
});

describe("the Sponsor button and generated files", () => {
  it("FUNDING.yml points to /business only", () => {
    expect(read(".github/FUNDING.yml").split("\n").filter((l) => l && !l.startsWith("#"))).toEqual(['custom: ["https://kit11.max-31b.workers.dev/business"]']);
  });

  it("marks every generated module, and the other generated files, linguist-generated", () => {
    const files = execFileSync("git", ["ls-files", "*.gen.ts", "openapi/purser.yaml", "docs/security/sbom.cdx.json", ".semgrep/requirements.txt", "formal/dafny/out/reference.js"], { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(files.length).toBeGreaterThan(15);
    const attrs = execFileSync("git", ["check-attr", "linguist-generated", "--", ...files], { encoding: "utf8" }).trim().split("\n");
    for (const a of attrs) expect(a).toMatch(/: linguist-generated: true$/);
    // Hand-written code is not.
    expect(execFileSync("git", ["check-attr", "linguist-generated", "--", "cloud/src/app.ts"], { encoding: "utf8" })).toMatch(/: unspecified\n$/);
  });
});
