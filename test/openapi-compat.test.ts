// Semantic versioning, enforced (P17-031): every operation of the public API at the baseline release
// (openapi/compat-baseline.json, written by scripts/openapi-baseline.ts) is still there, with the same method, path and
// operationId, until package.json's major version goes up. Removing or renaming one is a breaking change: bump the major
// and rewrite the baseline, or keep the operation.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicOperations } from "../scripts/openapi-baseline.js";

const major = (v: string) => Number(v.split(".")[0]);
const baseline = JSON.parse(readFileSync("openapi/compat-baseline.json", "utf8")) as { version: string; operations: string[] };
const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
const current = new Set(publicOperations(readFileSync("openapi/purser.public.yaml", "utf8")));

describe("the public API keeps its operations within a major version", () => {
  it("the baseline is of this major version or an older one", () => {
    expect(baseline.operations.length).toBeGreaterThan(100);
    expect(major(baseline.version)).toBeLessThanOrEqual(major(version));
  });

  it("every baseline operation is still served, unless the major version went up", () => {
    const gone = baseline.operations.filter((o) => !current.has(o));
    if (major(version) > major(baseline.version)) return;
    expect(gone, "a breaking change: bump the major version in package.json and run scripts/openapi-baseline.ts").toEqual([]);
  });

  it("a removed operation is caught", () => {
    const without = new Set(current);
    without.delete(baseline.operations[0]!);
    expect(baseline.operations.filter((o) => !without.has(o))).toEqual([baseline.operations[0]]);
  });
});
