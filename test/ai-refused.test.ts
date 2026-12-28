// A Claude run the model service refused is told apart from one that began and broke, and neither is ever green
// (scripts/ai-refused.ts; the AI security review of 23 and 24 Dec 2026 were refused and showed as passed).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { refusedLine, wasRefused } from "../scripts/ai-refused.js";

const file = (r: object) => JSON.stringify([{ type: "system", subtype: "init" }, { type: "result", subtype: "success", is_error: true, total_cost_usd: 0, ...r }]);

describe("a refused Claude run", () => {
  it("is known from a run that ended in an error with no tokens used, and the line never says why: the log is public", () => {
    for (const result of ["Credit balance is too low", "You have reached your specified API usage limits", "Invalid API key", undefined]) expect(wasRefused(file({ result }))).toBe(true);
    expect(refusedLine("Not reviewed", true)).toBe("::error title=Not reviewed::the model service refused before any work was done (no tokens used). The owner finds the reason in that service's own console; then run this again.");
    for (const f of ["claude.yml", "claude-security-audit.yml", "claude-security-review.yml", "purser-security.yml"]) {
      const said = readFileSync(join(".github/workflows", f), "utf8").split("\n").filter((l) => /\becho "::(error|notice)/.test(l)).join("\n");
      expect(said, f).not.toMatch(/[A-Z0-9]+_[A-Z0-9_]*KEY|secret/);
    }
  });
  it("is not a refusal when tokens were used, when it did not end in an error, or when there is nothing to read", () => {
    expect(wasRefused(file({ total_cost_usd: 0.4 }))).toBe(false);
    expect(wasRefused(file({ modelUsage: { m: {} } }))).toBe(false);
    expect(wasRefused(file({ is_error: false }))).toBe(false);
    for (const x of [null, "", "[]", "not json"]) expect(wasRefused(x)).toBe(false);
  });
  it("always fails the step, and never prints the service's own words", () => {
    const f = join(mkdtempSync(join(tmpdir(), "refused-")), "e.json");
    writeFileSync(f, file({ result: "Credit balance is too low for org 1234" }));
    const r = spawnSync(process.execPath, ["scripts/ai-refused.ts", "Not reviewed"], { encoding: "utf8", env: { ...process.env, EXECUTION_FILE: f } });
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe(refusedLine("Not reviewed", true));
    expect(r.stdout).not.toMatch(/1234|credit/i);
    expect(spawnSync(process.execPath, ["scripts/ai-refused.ts", "Not reviewed"], { encoding: "utf8", env: { ...process.env, EXECUTION_FILE: "/none" } }).status).toBe(1);
  });
});
