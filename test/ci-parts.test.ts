// CI spreads the suite over its runners (test/support/ciParts.ts). Whatever the split, every test file must run exactly
// once: a file no part takes would be a check that silently stopped running.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deal, partOf, PURE_CRYPTO } from "./support/ciParts.js";

const seconds = JSON.parse(readFileSync("test/support/file-seconds.json", "utf8")) as { suite: Record<string, number>; d1: Record<string, number> };

describe("the suite's parts", () => {
  it("the signature files exist, and are left out of the rest exactly as they are taken by their own part", () => {
    expect(PURE_CRYPTO.filter((f) => !existsSync(f))).toEqual([]);
    expect(new Set(PURE_CRYPTO).size).toBe(PURE_CRYPTO.length);
    expect(partOf("crypto")).toEqual({ include: PURE_CRYPTO, exclude: [] });
    expect(partOf("rest")).toEqual({ exclude: PURE_CRYPTO });
    expect(partOf(undefined)).toEqual({ exclude: [] });
    expect(() => partOf("typo")).toThrow(/PURSER_TEST_PART/);
  });

  it("deals every file to exactly one shard, listed or not, whatever the count", () => {
    const files = [...Object.keys(seconds.suite), ...Array.from({ length: 300 }, (_, i) => `test/new-${i}.test.ts`)];
    for (const count of [1, 3, 4, 7]) {
      const shards = deal(files, seconds.suite, count);
      expect(shards).toHaveLength(count);
      expect(shards.flat().sort()).toEqual([...files].sort());
    }
  });

  it("deals the same way whatever order the files are found in, so the runners agree", () => {
    const files = Object.keys(seconds.d1);
    expect(deal([...files].reverse(), seconds.d1, 3)).toEqual(deal(files, seconds.d1, 3));
  });

  it("no shard carries much more than another, by the measured seconds", () => {
    for (const [table, count] of [[seconds.suite, 4], [seconds.d1, 3]] as const) {
      const files = Object.keys(table).filter((f) => !PURE_CRYPTO.includes(f));
      const work = deal(files, table, count).map((s) => s.reduce((n, f) => n + table[f]!, 0));
      expect(Math.max(...work) - Math.min(...work)).toBeLessThanOrEqual(15);
    }
  });
});
