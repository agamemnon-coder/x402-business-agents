// How CI spreads the suite over its runners (24 December 2026). Every file still runs, exactly once.
//
// 1. PURE_CRYPTO: test files whose time is post-quantum signature mathematics in plain JavaScript. V8's coverage
//    counters slow that mathematics several times over (test/appliance-pq-sign.test.ts: 17 s without, more than 115 s
//    with, on one machine), and most of these files test code the coverage figure leaves out. CI runs them once, without
//    coverage, in the job test-extra; the shards run everything else with it. The coverage floors are unchanged, so
//    whatever these files covered must be covered by the others.
// 2. WeighedSequencer: vitest deals the files over the shards by a hash of their path, so one shard took twice as long as
//    another (30 min of work against 15). This deals them by their measured seconds (test/support/file-seconds.json, read
//    from CI's own reports of 24 December): longest first, each to the shard with the least so far. A file not listed
//    there counts as a short one. Stale seconds only make the shards uneven; they never leave a file out.
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

export const PURE_CRYPTO = [
  "test/anchor-root-seal.test.ts", "test/appliance-pq-sign.test.ts", "test/falcon.test.ts", "test/frodokem.test.ts",
  "test/hqc.test.ts", "test/lms-state.test.ts", "test/pq-differential.test.ts", "test/pq-release-sign.test.ts",
  "test/pq-robustness.test.ts", "test/pq-vectors-slh.test.ts", "test/pq-vectors.test.ts", "test/pq-zoo.test.ts",
  "test/purser-os-hardening.test.ts", "test/purser-os.test.ts", "test/release-attest.test.ts", "test/release-sign.test.ts",
];

/** What this run takes: "crypto" only PURE_CRYPTO, "rest" everything else, unset the whole suite. */
export function partOf(value: string | undefined): { include?: string[]; exclude: string[] } {
  if (value === undefined || value === "") return { exclude: [] };
  if (value === "crypto") return { include: PURE_CRYPTO, exclude: [] };
  if (value === "rest") return { exclude: PURE_CRYPTO };
  throw new Error(`PURSER_TEST_PART is "${value}": crypto, rest or unset`);
}

const SHORT_FILE_SECONDS = 2.5;

/** The files of each of `count` shards: longest first, each to the shard with the least work so far. */
export function deal(files: readonly string[], seconds: Readonly<Record<string, number>>, count: number): string[][] {
  const weight = (f: string): number => seconds[f] ?? SHORT_FILE_SECONDS;
  const shards = Array.from({ length: count }, () => ({ files: [] as string[], work: 0 }));
  for (const f of [...files].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const least = shards.reduce((x, y) => (y.work < x.work ? y : x));
    least.files.push(f);
    least.work += weight(f);
  }
  return shards.map((s) => s.files);
}

export class WeighedSequencer extends BaseSequencer {
  override async shard(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config;
    if (!shard) return specs;
    const all = JSON.parse(readFileSync(new URL("./file-seconds.json", import.meta.url), "utf8")) as { suite: Record<string, number>; d1: Record<string, number> };
    const path = (s: TestSpecification): string => relative(root, s.moduleId).split("\\").join("/");
    const mine = new Set(deal(specs.map(path), process.env.CLOUD_DB === "d1" ? all.d1 : all.suite, shard.count)[shard.index - 1]);
    return specs.filter((s) => mine.has(path(s)));
  }
}
