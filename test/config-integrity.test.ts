// ASVS V14.1.5 (Level 3): an administrator can verify the integrity of every security-relevant configuration
// (scripts/config-integrity.ts): the manifest docs/security/config-integrity.json holds each file's SHA-256, and any
// change, addition or removal is named. Dependabot's pin bumps in a workflow are not a change; anything else is.
import { cpSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG_PATHS, configFiles, integrityProblems, manifestOf, MANIFEST, withoutPins } from "../scripts/config-integrity.js";

describe("the security configuration's integrity", () => {
  it("every file matches the committed manifest", () => {
    const want = (JSON.parse(readFileSync(MANIFEST, "utf8")) as { files: Record<string, string> }).files;
    expect(integrityProblems(want, manifestOf())).toEqual([]);
    expect(configFiles().length).toBeGreaterThan(40);
  });

  it("names a changed, an added and a removed file", () => {
    const root = mkdtempSync(join(tmpdir(), "cfg-"));
    for (const p of CONFIG_PATHS) { try { cpSync(p, join(root, p), { recursive: true }); } catch { /* absent */ } }
    const want = manifestOf(root);
    writeFileSync(join(root, "cloud/wrangler.jsonc"), readFileSync("cloud/wrangler.jsonc", "utf8").replace('"DEPLOYMENT": "production"', '"DEPLOYMENT": "demo"'));
    writeFileSync(join(root, ".github/workflows/evil.yml"), "on: push\n");
    rmSync(join(root, ".github/CODEOWNERS"));
    expect(integrityProblems(want, manifestOf(root))).toEqual([
      ".github/CODEOWNERS: missing",
      ".github/workflows/evil.yml: not in the manifest",
      expect.stringMatching(/^cloud\/wrangler\.jsonc: changed \(sha256 [0-9a-f]{12}, the manifest says [0-9a-f]{12}\)$/),
    ]);
  });

  it("a Dependabot pin bump in a workflow is not a change; a changed step is", () => {
    const a = "      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n";
    expect(withoutPins(a)).toBe(withoutPins(a.replace("3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1", "0123456789abcdef0123456789abcdef01234567 # v7.0.2")));
    expect(withoutPins(a)).not.toBe(withoutPins(a.replace("persist-credentials: false", "persist-credentials: true")));
    expect(withoutPins(a)).not.toBe(withoutPins(a.replace("actions/checkout", "evil/checkout")));
  });
});
