// 30 Nov: ENGINE_TEST_DEFAULTS=on gives a company a test run's values instead of Purser Cloud's secure defaults (a
// 10-minute cancel window). Only tests that run the real Worker set it; no deployment may.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("ENGINE_TEST_DEFAULTS", () => {
  it("is set by no wrangler file of any deployment", () => {
    const files = [...readdirSync("cloud").filter((f) => /^wrangler.*\.jsonc?$/.test(f)).map((f) => `cloud/${f}`), ...readdirSync("worker").filter((f) => /^wrangler.*\.jsonc?$/.test(f)).map((f) => `worker/${f}`)];
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect({ f, set: readFileSync(f, "utf8").includes("ENGINE_TEST_DEFAULTS") }).toEqual({ f, set: false });
  });
  it("is honoured only when it says on", () => {
    const src = readFileSync("cloud/src/engine/hostWorker.ts", "utf8");
    expect(src).toContain('env.ENGINE_TEST_DEFAULTS === "on" ? TEST_RUN_DEFAULTS : CLOUD_COMPANY_DEFAULTS');
  });
});
