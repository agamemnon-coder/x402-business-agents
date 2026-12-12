// What an audit report was made with (P14-026, src/audit/provenance.ts): the commit, the runtime, each tool the report
// depends on as the lockfile pins it, the lockfile's and the ledger's SHA-256, and a manifest of every output's SHA-256.
// Breaks if a commit that is not one is taken from the environment, if a tool's version is not the lockfile's, or if a
// report with provenance does not print it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPORT_TOOLS, reportManifest, reportProvenance } from "../src/audit/provenance.js";
import { buildAuditReport, reportLines } from "../src/audit/report.js";
import { openDb } from "../src/db/open.js";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

describe("an audit report's provenance", () => {
  it("names the commit CI gives, the lockfile's tools and SHA-256, and the runtime", () => {
    const commit = "a".repeat(40);
    const p = reportProvenance({ root: ".", ledgerPath: "package.json", env: { PURSER_BUILD_COMMIT: commit } });
    expect(p.commit).toBe(commit);
    expect(p.lockfile_sha256).toBe(sha(readFileSync("package-lock.json")));
    expect(p.ledger_sha256).toBe(sha(readFileSync("package.json")));
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as { packages: Record<string, { version: string }> };
    for (const t of REPORT_TOOLS) expect(p.tools[t], t).toBe(lock.packages[`node_modules/${t}`]?.version ?? "not in the lockfile");
    expect(p.node).toBe(process.version);
    // A value that is not a commit id is not taken from the environment.
    const q = reportProvenance({ root: ".", env: { PURSER_BUILD_COMMIT: "main; rm -rf /", GITHUB_SHA: "x" } });
    expect(q.commit === null || /^[0-9a-f]{40}$/.test(q.commit)).toBe(true);
    expect(q.commit).not.toBe("main; rm -rf /");
  });

  it("is printed in the report, and the manifest hashes each output", () => {
    const p = reportProvenance({ root: ".", env: { GITHUB_SHA: "b".repeat(40) } });
    const r = { ...buildAuditReport(openDb(":memory:"), new Date("2026-12-12T09:00:00Z")), provenance: p };
    const lines = reportLines(r).map((l) => l.text);
    expect(lines.some((l) => l.startsWith(`Made with: commit ${"b".repeat(40)}`))).toBe(true);
    expect(lines).toContain(`Lockfile SHA-256 ${p.lockfile_sha256}`);
    const m = reportManifest(p, { "a.pdf": Buffer.from("pdf"), "a.json": "{}\n" });
    expect(m.outputs).toEqual([{ file: "a.pdf", sha256: sha("pdf"), bytes: 3 }, { file: "a.json", sha256: sha("{}\n"), bytes: 3 }]);
    // Without provenance (as before), nothing is printed for it.
    expect(reportLines(buildAuditReport(openDb(":memory:"), new Date("2026-12-12T09:00:00Z"))).some((l) => l.text.startsWith("Made with"))).toBe(false);
  });
});
