// Every fuzz target's bundle (fuzz/build.mjs) loads and gives the fuzzer its fuzz(). A bundle that throws while it loads
// tests nothing: on 24 December the nightly webauthn-runner stopped at once, because a module it had come to reach reads
// import.meta.dirname, which a CommonJS bundle does not have. The nightly run is too late to learn that, so this is in CI.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const targets = readdirSync(resolve(root, "fuzz/targets")).filter((f) => f.endsWith(".ts") && f !== "util.ts").map((f) => f.slice(0, -3));

describe("the fuzz targets' bundles", () => {
  beforeAll(() => { execFileSync(process.execPath, ["fuzz/build.mjs"], { cwd: root }); }, 120_000);

  it("holds the targets the nightly run fuzzes", () => {
    expect(targets).toEqual(expect.arrayContaining(["approval-terms", "invoice-text", "pdf-budget", "webauthn-runner", "webauthn-worker"]));
  });

  it.each(targets)("%s loads and exports fuzz()", (name) => {
    const load = `process.stdout.write(typeof require(${JSON.stringify(resolve(root, "fuzz/.out", `${name}.cjs`))}).fuzz); process.exit(0)`;
    expect(execFileSync(process.execPath, ["-e", load], { cwd: root, encoding: "utf8", stdio: "pipe" })).toBe("function");
  }, 60_000);
});
