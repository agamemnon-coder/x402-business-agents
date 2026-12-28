// The logs and records Purser publishes (docs/runs, the live runs' logs; docs/evidence, the records the pages read)
// hold no credential (P04-018, src/ops/artifactSecrets.ts): every file is scanned as the release archive is. Breaks if a
// run log or a record committed from a live run carries a key, a token or a private key.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scanArtifact, type AllowRule } from "../src/ops/artifactSecrets.js";

function files(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("published run logs and records carry no secret", () => {
  for (const dir of ["docs/runs", "docs/evidence"]) {
    it(dir, () => {
      const all = files(dir);
      expect(all.length).toBeGreaterThan(5);
      const findings = all.flatMap((f) => scanArtifact(f, readFileSync(f)));
      expect(findings.map((f) => `${f.where}: ${f.kind}`)).toEqual([]);
    });
  }
});

describe("what a release would carry", () => {
  // v2.1.0 (27 Dec 2026) was tagged and its release stopped: nineteen made-up keys in new tests were not on the list yet,
  // and only the release itself looked. Every tracked file is scanned here, with the release's own list, on every pull request.
  it("holds no key that is not on the list, and the list names nothing that is gone", () => {
    const { rules } = JSON.parse(readFileSync("security/policies/artifact-secrets-allow.json", "utf8")) as { rules: AllowRule[] }, used = new Set<unknown>(), open: string[] = [];
    for (const f of execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\0").filter(Boolean)) {
      if (!existsSync(f) || !statSync(f).isFile()) continue;
      for (const x of scanArtifact(f, readFileSync(f))) { const r = rules.find((y) => y.kind === x.kind && new RegExp(y.path).test(f)); if (r) used.add(r); else open.push(`${f}: ${x.kind}`); }
    }
    expect(open).toEqual([]);
    expect(rules.filter((r) => !used.has(r)).map((r) => `${r.path}: ${r.kind}`)).toEqual([]);
  }, 120_000);
});

describe("the release archive is scanned before it is summed, signed and published", () => {
  it("release.yml runs the artifact scan with the allow list, before SHA256SUMS", () => {
    const y = readFileSync(".github/workflows/release.yml", "utf8");
    const scan = y.indexOf("scripts/secret-scan-artifacts.ts --allow security/policies/artifact-secrets-allow.json \"dist/x402-business-agents-$TAG.tar.gz\"");
    expect(scan).toBeGreaterThan(0);
    expect(scan).toBeLessThan(y.indexOf("- name: SHA256SUMS"));
  });
});
