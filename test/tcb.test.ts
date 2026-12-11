// The money path's trusted computing base (docs/security/tcb.md, P01-009): every file it names exists and the whole
// stays within its budget. Breaks if a TCB file is moved without the page, or the TCB grows past the budget unreviewed.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/tcb.md", "utf8");
const table = page.split("**Measured")[0]!;
const files = [...new Set([...table.matchAll(/`((?:src|cloud\/src|worker\/src)\/[A-Za-z0-9/._-]+\.ts)`/g)].map((m) => m[1]!))];
const BUDGET = Number(/budget is ([\d,]+) lines/.exec(page)![1]!.replace(/,/g, ""));

describe("the money path's TCB", () => {
  it("names files that exist", () => {
    expect(files.length).toBe(17);
    expect(files.filter((f) => !existsSync(f))).toEqual([]);
  });
  it("stays within its budget", () => {
    const lines = files.reduce((n, f) => n + readFileSync(f, "utf8").split("\n").length, 0);
    expect(lines).toBeGreaterThan(3000);
    expect(lines).toBeLessThanOrEqual(BUDGET);
  });
});
