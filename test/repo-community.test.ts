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
    // The whole /v1/health route and nothing after it: its summary grows, so no number of characters is counted here.
    const health = read("cloud/src/app.ts").split('path: "/v1/health",')[1]!.split(/\n {2}\{ method: "/)[0]!;
    expect(health).toMatch(/build: \{ sha: c\.env\.build\?\.sha/);
    expect(read("worker/src/core.ts")).toMatch(/route\("GET", "\/health"\)[\s\S]{0,1500}const build = \{ sha: this\.opts\.build\?\.sha/);
  });
});

// 3 December: a rail problem has its own form, the rail and where Purser ran as required dropdowns, the proposal or
// payout id, and a required promise that no key, token or real account number is pasted.
describe("the rail problem form", () => {
  const form = read(".github/ISSUE_TEMPLATE/rail_issue.yml");
  const fields = [...form.matchAll(/^ {2}- type: (\w+)\n {4}id: ([\w-]+)\n([\s\S]*?)(?=^ {2}- type: |(?![\s\S]))/gm)].map((m) => ({ type: m[1], id: m[2], required: /required: true/.test(m[3]!) }));
  /** A dropdown's options, in order. */
  const options = (id: string) => {
    const block = form.slice(form.indexOf(`    id: ${id}\n`)).split(/\n {2}- type: /)[0]!;
    return [...block.matchAll(/^ {8}- (.+)$/gm)].map((m) => m[1]);
  };

  it("requires the rail, the environment, what happened, what was expected, the id and the redaction promise", () => {
    expect(form).toMatch(/^name: Rail problem$/m);
    expect(fields).toEqual([
      { type: "dropdown", id: "rail", required: true },
      { type: "dropdown", id: "environment", required: true },
      { type: "textarea", id: "happened", required: true },
      { type: "textarea", id: "expected", required: true },
      { type: "input", id: "reference", required: true },
      { type: "checkboxes", id: "redacted", required: true },
    ]);
  });

  it("offers every rail and every environment, and sends a vulnerability to the private route", () => {
    expect(options("rail")).toEqual(["Airwallex sandbox", "Alta testnet", "Visa via Airi sandbox", "T:0 sandbox ledger", "SEPA bank file", "Other"]);
    expect(options("environment")).toEqual(["Purser Cloud", "runner", "offline"]);
    expect(form).toContain("SECURITY.md");
    expect(form).toMatch(/- label: I pasted no key, token, webhook secret, password or real account number[^\n]*\n {10}required: true/);
  });

  it("applies only a label the repository has (bug, as the bug report does)", () => {
    expect(form).toMatch(/^labels: \[bug\]$/m);
  });
});

// 24 December: a concern about the AI (ISO/IEC 42001 A.3.3) had no form: only a bug, a feature or a vulnerability.
describe("the form for a concern about the AI", () => {
  const form = read(".github/ISSUE_TEMPLATE/ai_concern.yml");
  const required = (id: string) => /required: true/.test(form.split(`    id: ${id}\n`)[1]?.split(/\n {2}- type: /)[0] ?? "");

  it("asks what, where and what happened, and promises nothing real is in it", () => {
    for (const id of ["kind", "where", "what", "redacted"]) expect(required(id), id).toBe(true);
    expect(required("harm")).toBe(false);
    for (const k of ["wrong or misleading", "could not tell it was AI", "outside its task", "unfairly", "data was used"]) expect(form, k).toContain(k);
  });

  it("says it is public, sends what must be private elsewhere, and says to stop the agents first when money is at risk", () => {
    expect(form).toContain("**This form is public.**");
    expect(form).toContain("/SECURITY.md");
    expect(form).toContain("stop the agents first");
  });

  it("is where the instructions for use, the quality system and the statement of applicability send people", () => {
    const url = "https://github.com/agamemnon-coder/x402-business-agents/issues/new?template=ai_concern.yml";
    for (const f of ["docs/compliance/instructions-for-use.md", "docs/compliance/qms.md"]) expect(read(f), f).toContain(url);
    expect(read("docs/compliance/iso42001-soa.md")).toContain("ISSUE_TEMPLATE/ai_concern.yml");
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
      "https://purseragent.com/try",
    ]);
    expect(config).toContain("SECURITY.md");
  });
});

describe("the Sponsor button and generated files", () => {
  it("FUNDING.yml points to /business only", () => {
    expect(read(".github/FUNDING.yml").split("\n").filter((l) => l && !l.startsWith("#"))).toEqual(['custom: ["https://purseragent.com/business"]']);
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
