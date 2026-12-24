// A Claude run the model service refused is told apart from one that began and broke, and neither is ever green
// (scripts/ai-refused.ts; the AI security review of 23 and 24 Dec 2026 were refused and showed as passed).
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { refusalOf, refusedLine } from "../scripts/ai-refused.js";

const file = (r: object) => JSON.stringify([{ type: "system", subtype: "init" }, { type: "result", subtype: "success", is_error: true, total_cost_usd: 0, ...r }]);

describe("a refused Claude run", () => {
  it("names the kind of refusal", () => {
    expect(refusalOf(file({ result: "Credit balance is too low" }))).toBe("credit");
    expect(refusalOf(file({ result: "You have reached your specified API usage limits" }))).toBe("limit");
    expect(refusalOf(file({ result: "Invalid API key" }))).toBe("key");
    expect(refusalOf(file({}))).toBe("unnamed");
  });
  it("is not a refusal when tokens were used, when it did not end in an error, or when there is nothing to read", () => {
    expect(refusalOf(file({ total_cost_usd: 0.4 }))).toBeNull();
    expect(refusalOf(file({ modelUsage: { m: {} } }))).toBeNull();
    expect(refusalOf(file({ is_error: false }))).toBeNull();
    for (const x of [null, "", "[]", "not json"]) expect(refusalOf(x)).toBeNull();
  });
  it("always fails the step, and never prints the service's own words", () => {
    const f = join(mkdtempSync(join(tmpdir(), "refused-")), "e.json");
    writeFileSync(f, file({ result: "Credit balance is too low for org 1234" }));
    const r = spawnSync(process.execPath, ["scripts/ai-refused.ts", "Not reviewed"], { encoding: "utf8", env: { ...process.env, EXECUTION_FILE: f } });
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe(refusedLine("Not reviewed", "credit"));
    expect(r.stdout).not.toContain("1234");
    expect(spawnSync(process.execPath, ["scripts/ai-refused.ts", "Not reviewed"], { encoding: "utf8", env: { ...process.env, EXECUTION_FILE: "/none" } }).status).toBe(1);
  });
});
