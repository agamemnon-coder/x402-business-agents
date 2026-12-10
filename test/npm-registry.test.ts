// P17-005: installs come from the public npm registry only; no other registry or scope is configured.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the npm registry is pinned", () => {
  it(".npmrc names only registry.npmjs.org and no scoped registry", () => {
    const rc = readFileSync(".npmrc", "utf8");
    expect(rc).toMatch(/^registry=https:\/\/registry\.npmjs\.org\/$/m);
    expect(rc).not.toMatch(/^@[^:]+:registry=/m);
    for (const f of ["package-lock.json", "worker/package-lock.json"]) if (existsSync(f)) {
      const hosts = new Set([...readFileSync(f, "utf8").matchAll(/"resolved": "https:\/\/([^/]+)\//g)].map((m) => m[1]));
      expect([...hosts]).toEqual(["registry.npmjs.org"]);
    }
  });
});
