// How the suite itself runs (vitest.config.ts, test/support/fastCheckSeed.ts, test/support/fileTimeout.ts): every
// fast-check property in a test file runs from one seed, fixed unless FC_SEED names another (the nightly run sets a new
// one each night and records it); and a test file that starts tsx or node as a child process, or runs fast-check
// properties, has a longer default timeout set once in the config, not test by test.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, inject, it } from "vitest";
import { FC_SEED_DEFAULT, fcSeed } from "./support/fastCheckSeed.js";
import { PROPERTY_TIMEOUT_MS, SPAWN_TIMEOUT_MS, fileTimeouts, spawnsNode, usesFastCheck } from "./support/slowFiles.js";

const ROOT = resolve(import.meta.dirname, "..");

describe("fast-check runs from a seed", () => {
  it("is fixed by default and taken from FC_SEED when set; anything that is not a whole number is refused", () => {
    expect(fcSeed(undefined)).toBe(FC_SEED_DEFAULT);
    expect(fcSeed("")).toBe(FC_SEED_DEFAULT);
    expect(fcSeed("20261202")).toBe(20261202);
    expect(fcSeed("-7")).toBe(-7);
    for (const bad of ["random", "1.5", "1e3", " 12", "99999999999"]) expect(() => fcSeed(bad), bad).toThrow(/FC_SEED/);
  });

  it("is the global seed of every property in this run, so two runs of a property see the same values", () => {
    expect(fc.readConfigureGlobal().seed).toBe(fcSeed(process.env.FC_SEED));
    const one = fc.sample(fc.integer(), 5), two = fc.sample(fc.integer(), 5);
    expect(one).toEqual(two);
    const d = fc.check(fc.property(fc.integer(), () => true));
    expect(d.seed).toBe(fcSeed(process.env.FC_SEED));
  });
});

describe("a longer timeout for the slow kinds of test file, set in the config", () => {
  it("knows a test that starts tsx or node, and one that runs fast-check", () => {
    expect(spawnsNode('spawnSync("npx", ["tsx", "src/cli/x.ts"])')).toBe(true);
    expect(spawnsNode("execFileSync(process.execPath, [script])")).toBe(true);
    expect(spawnsNode('spawn("node", ["a.js"])')).toBe(true);
    expect(spawnsNode('readFileSync("tsx")')).toBe(false);
    expect(spawnsNode('spawnSync("opa", ["eval"])')).toBe(false);
    expect(usesFastCheck('import fc from "fast-check";')).toBe(true);
    expect(usesFastCheck('import { a } from "./fast-check-notes.js";')).toBe(false);
  });

  it("gives each such file its timeout (the spawning one wins), and the config provides exactly that map", () => {
    const map = fileTimeouts(ROOT);
    for (const f of ["test/tokenize-cli.test.ts", "test/owners-cli.test.ts", "test/policy-rego.test.ts"]) expect(map[f], f).toBe(SPAWN_TIMEOUT_MS);
    for (const f of ["test/property-webhooks.test.ts", "test/property-policy-text.test.ts"]) expect(map[f], f).toBe(PROPERTY_TIMEOUT_MS);
    expect(map["test/home-story.test.ts"]).toBeUndefined();
    for (const [f, ms] of Object.entries(map)) {
      const src = readFileSync(resolve(ROOT, f), "utf8");
      expect(ms, f).toBe(spawnsNode(src) ? SPAWN_TIMEOUT_MS : PROPERTY_TIMEOUT_MS);
    }
    expect(Object.values(map).filter((ms) => ms === SPAWN_TIMEOUT_MS).length).toBeGreaterThanOrEqual(25);
    expect(inject("fileTimeouts")).toEqual(map);
  });
});
