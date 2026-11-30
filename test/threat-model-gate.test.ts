// ASVS 4.0.3 V1.1.2 and V1.1.3 (docs/security/asvs-l2.md): every pull request carries a threat model, and one that
// touches the security-sensitive code cannot say "none" (scripts/pr-threat-model.ts, run by
// .github/workflows/threat-model.yml); every feature request states its security constraints (a required field of the
// issue form .github/ISSUE_TEMPLATE/feature_request.yml; blank issues are off).
import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SENSITIVE_PATHS, codeownersSensitivePaths, isSensitive, threatModelProblems } from "../scripts/pr-threat-model.js";

const filled = "## What changed\n\nx\n\n## Threat model\n\nSpoofing: the new route takes a session only; Tampering: the body is checked by zod; nothing new is logged.\n\n## Why\n";

describe("the pull request threat-model gate (V1.1.2)", () => {
  it("passes a filled threat model, whatever the files", () => {
    expect(threatModelProblems(filled, ["cloud/src/auth.ts", "README.md"])).toEqual([]);
  });

  it("fails a body without the section, or with the template's prompt left as it is", () => {
    expect(threatModelProblems("## What changed\n\nx\n", ["README.md"])).toEqual([expect.stringMatching(/no "## Threat model" section/)]);
    const template = readFileSync(".github/pull_request_template.md", "utf8");
    expect(threatModelProblems(template, ["README.md"])).toEqual([expect.stringMatching(/empty/)]);
  });

  it("takes \"None\" only when no security-sensitive file changed", () => {
    const none = "## Threat model\n\nNone: documentation only.\n\n## Why\n";
    expect(threatModelProblems(none, ["docs/cloud.md"])).toEqual([]);
    for (const f of ["cloud/src/auth.ts", "worker/src/webauthn.ts", "src/policy/limits.ts", "cloud/src/stepUp.ts", "cloud/wrangler.jsonc"]) {
      expect(threatModelProblems(none, [f]), f).toEqual([expect.stringMatching(/security-sensitive/)]);
    }
  });

  // 30 Nov: one list. The gate's own list had missed the payment core that CODEOWNERS names (src/executors/,
  // src/payouts/, src/airwallex/, src/ap/, src/engine/, src/approve/, cloud/src/engine/, ...); it now reads CODEOWNERS.
  it("covers every path in CODEOWNERS' security-sensitive block: a change to any of them cannot say \"None\"", () => {
    const owners = readFileSync(".github/CODEOWNERS", "utf8");
    expect(SENSITIVE_PATHS).toEqual(codeownersSensitivePaths(owners));
    const block = owners.slice(owners.indexOf("# BEGIN security-sensitive"), owners.indexOf("# END security-sensitive"));
    const lines = block.split("\n").filter((l) => l.startsWith("/"));
    expect(lines.length).toBe(SENSITIVE_PATHS.length);
    expect(SENSITIVE_PATHS.length).toBeGreaterThan(60);
    const none = "## Threat model\n\nNone: a small change.\n\n## Why\n";
    for (const p of SENSITIVE_PATHS) {
      expect({ p, exists: existsSync(p.replace(/\/$/, "")) }).toEqual({ p, exists: true });
      const file = p.endsWith("/") ? `${p}any/file.ts` : p;
      expect(threatModelProblems(none, ["README.md", file]), file).toEqual([expect.stringMatching(/security-sensitive/)]);
    }
  });

  it("names the payment core, the policy, Purser Cloud's outbound paths, what others run and the scanners' exceptions", () => {
    for (const p of ["src/executors/", "src/payouts/", "src/airwallex/", "src/ap/", "src/engine/", "src/approve/", "cloud/src/engine/",
      "cloud/src/claude/", "cloud/src/oidc.ts", "cloud/src/egress.ts", "cloud/src/sealedFields.ts", "policy/", "server.json", "openapi/",
      "sdk/", "integrations/", ".semgrep/", ".gitleaksignore", ".audit-allow.json", ".github/workflows/", ".github/CODEOWNERS"]) {
      expect({ p, listed: SENSITIVE_PATHS.includes(p) }).toEqual({ p, listed: true });
    }
    // Everything the gate's own list held before it read CODEOWNERS is still covered.
    for (const f of ["cloud/src/auth.ts", "cloud/src/adminKeys.ts", "cloud/src/stepUp.ts", "cloud/src/crypto.ts", "cloud/src/sealed.ts",
      "cloud/src/securityAudit.ts", "cloud/src/securityLog.ts", "cloud/src/baseHeaders.ts", "cloud/src/claude/tools.ts", "cloud/src/tenant.ts",
      "cloud/src/sync.ts", "cloud/src/exports.ts", "cloud/migrations/0001.sql", "cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc",
      "worker/src/index.ts", "worker/wrangler.jsonc", "src/policy/limits.ts", "src/passkey/verify.ts", "src/lib/securityEvents.ts", ".github/workflows/ci.yml"]) {
      expect({ f, sensitive: isSensitive(f) }).toEqual({ f, sensitive: true });
    }
    // Licensing and the security documents are owned too, outside the block: a pull request changing only them may say "None".
    for (const f of ["REUSE.toml", "docs/security/README.md", "SECURITY.md", "docs/controls.md", "README.md"]) expect({ f, sensitive: isSensitive(f) }).toEqual({ f, sensitive: false });
    expect(readFileSync(".github/CODEOWNERS", "utf8")).toMatch(/^\/REUSE\.toml @agamemnon-coder$/m);
    // A directory covers what is under it, a file only itself.
    expect(isSensitive("src/executorsX.ts")).toBe(false);
    expect(isSensitive("server.json.bak")).toBe(false);
  });

  it("refuses a block it cannot read exactly, rather than skip a line", () => {
    expect(() => codeownersSensitivePaths("* @a\n")).toThrow(/no "# BEGIN security-sensitive"/);
    expect(() => codeownersSensitivePaths("# BEGIN security-sensitive\n# END security-sensitive\n")).toThrow(/lists no path/);
    for (const bad of ["src/x/ @a", "/src/**/*.ts @a", "/src/x/", "!/src/x/ @a"]) {
      expect(() => codeownersSensitivePaths(`# BEGIN security-sensitive\n${bad}\n# END security-sensitive\n`), bad).toThrow(/cannot read/);
    }
    expect(codeownersSensitivePaths("# BEGIN security-sensitive\r\n# a comment\r\n\r\n/a/ @o\r\n/b.ts @o\r\n# END security-sensitive\r\n/c @o\r\n")).toEqual(["a/", "b.ts"]);
  });

  it("runs on every pull request, reading the body and the file list only through the environment and a file", () => {
    const wf = readFileSync(".github/workflows/threat-model.yml", "utf8");
    expect(wf).toMatch(/on:\n {2}pull_request:\n {4}types: \[opened, edited, synchronize, reopened\]/);
    expect(wf).toContain("PR_BODY: ${{ github.event.pull_request.body }}");
    expect(wf).toContain("tsx@4.23.15 scripts/pr-threat-model.ts");
    expect(wf).not.toMatch(/run: [^\n]*\$\{\{ github\.event/);
    expect(wf).toMatch(/permissions: \{\}/);
  });

  it("the pull request template asks for it", () => {
    expect(readFileSync(".github/pull_request_template.md", "utf8")).toMatch(/^## Threat model$/m);
  });
});

describe("security constraints in every feature (V1.1.3)", () => {
  it("the feature request form requires them, and blank issues are off", () => {
    expect(existsSync(".github/ISSUE_TEMPLATE/feature_request.md")).toBe(false);
    const form = readFileSync(".github/ISSUE_TEMPLATE/feature_request.yml", "utf8");
    expect(form).toMatch(/id: security_constraints\n\s+attributes:\n\s+label: Security constraints[^\n]*\n[\s\S]*?validations:\n\s+required: true/);
    expect(readFileSync(".github/ISSUE_TEMPLATE/config.yml", "utf8")).toMatch(/^blank_issues_enabled: false$/m);
  });
});
