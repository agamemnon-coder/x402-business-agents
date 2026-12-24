// Coverage (hardening plan item 1): measured on every CI run (npm run test:coverage); test/coverage-areas.ts reports it
// per area (money, policy, passkey, executors, relay, clearing and the others) and holds each area to its floor.
// Since 19 November the measured scope is the whole product, not src/ alone; the numbers, before and after, are in
// docs/evidence/coverage.md.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { partOf, WeighedSequencer } from "./test/support/ciParts.js";
import { fileTimeouts } from "./test/support/slowFiles.js";

// The relay Worker's pages are baked in by npm run relay:pages (worker/src/pages.gen.ts, git-ignored). Without a build,
// the Worker's entry point (worker/src/index.ts) imports an empty set of pages here, which a test fills with only what it
// routes (test/relay-worker-entry.test.ts); with a build, the built file is used as it is.
const ROOT = import.meta.dirname;
const PAGES_GEN = resolve(ROOT, "worker/src/pages.gen.ts");
const NO_PAGES = "\0kit11:no-pages-gen";
const pagesGen = {
  name: "kit11-pages-gen",
  resolveId(id: string, importer?: string) {
    if (!/\/pages\.gen(\.js|\.ts)?$/.test(id) || existsSync(PAGES_GEN)) return null;
    // Relative to the importer, or (a dynamic import of a computed path) relative to the root.
    const abs = id.startsWith(".") && importer ? resolve(importer, "..", id) : id.startsWith(ROOT) ? id : resolve(ROOT, `.${id}`);
    return abs.replace(/\.js$/, ".ts") === PAGES_GEN ? NO_PAGES : null;
  },
  load(id: string) {
    return id === NO_PAGES ? "export const PAGES = { csp: {} };" : null;
  },
};

// The engine's schema files are text modules in the Worker's bundle (cloud/wrangler.jsonc rules: "Text" for **/*.sql),
// so the Durable Object's host (cloud/src/engine/hostWorker.ts) imports them as strings; here they are read the same way.
const sqlText = {
  name: "kit11-sql-text",
  transform(code: string, id: string) {
    return id.endsWith(".sql") ? { code: `export default ${JSON.stringify(code)};`, map: null } : null;
  },
};

// CI runs the suite in parts (test/support/ciParts.ts); unset, as on any other machine, it is the whole suite.
const part = partOf(process.env.PURSER_TEST_PART);

export default defineConfig({
  plugins: [pagesGen, sqlText],
  test: {
    // Agent worktrees live under .claude/worktrees inside the checkout; their copies of the tests are not this tree's.
    exclude: [...configDefaults.exclude, ".claude/**", ...part.exclude],
    ...(part.include ? { include: part.include } : {}),
    sequence: { sequencer: WeighedSequencer },
    // 0 external calls and no live key, whatever this machine holds (test/support/noNetwork.ts).
    // With an enrolment seal key, as the runner has one (test/support/sealKey.ts); with PURSER_CHECKPOINT_FIXTURE=on,
    // signed audit checkpoints are on for the whole suite (test/support/checkpointFixture.ts). With Purser Cloud's
    // sealing key, as a deployed Worker has it (test/support/fieldSealKey.ts).
    // Every fast-check property runs from one seed, fixed unless FC_SEED names another (test/support/fastCheckSeed.ts);
    // the slow kinds of test file get their longer timeout (test/support/fileTimeout.ts, from fileTimeouts below).
    setupFiles: ["test/support/noNetwork.ts", "test/support/runnerGate.ts", "test/support/sealKey.ts", "test/support/checkpointFixture.ts", "test/support/fieldSealKey.ts", "test/support/fastCheckSeed.ts", "test/support/fileTimeout.ts"],
    // A test file that starts tsx or node as a child process (60 s), or runs fast-check properties (30 s), found from its
    // source (test/support/slowFiles.ts): its default timeout is set here once, not test by test (1 Dec: CI shards timed
    // out at 5 s in both kinds on a busy runner).
    provide: { fileTimeouts: fileTimeouts(ROOT) },
    // Windows laptops start child processes and read files slower than CI's Linux runners: 30 s per test there
    // (16 Nov, the owner's laptop: six page builds took over 5 s). CI's runners differ by a factor of two from one run to
    // the next (23 Dec: the same shard took 11, then 20 minutes, and two tests of 3 s went over 5 s): 15 s there. The limit
    // only ends a test that hangs. Linux elsewhere keeps the default 5 s.
    ...(process.platform === "win32" ? { testTimeout: 30_000, hookTimeout: 60_000 } : process.env.CI ? { testTimeout: 15_000, hookTimeout: 30_000 } : {}),
    // CI's test job sets VITEST_JSON_REPORT: vitest's JSON report is written there as well, for the job's summary
    // (scripts/ci-test-summary.ts). The usual output and, on GitHub, its annotations stay as they are.
    ...(process.env.VITEST_JSON_REPORT
      ? { reporters: ["default", ...(process.env.GITHUB_ACTIONS ? ["github-actions"] : []), "json"], outputFile: { json: process.env.VITEST_JSON_REPORT } }
      : {}),
    coverage: {
      provider: "v8",
      // The product: the runner, its agents and pages (src/), Purser Cloud (cloud/src/) and the relay Worker
      // (worker/src/), uncovered files included.
      include: ["src/**/*.ts", "cloud/src/**/*.ts", "worker/src/**/*.ts"],
      // Left out of the figure (still type-checked and linted; the figure with them is in docs/evidence/coverage.md):
      exclude: [
        // The command-line entry points: argument parsing and printing around the library functions they call, which
        // are measured, and the recorders of the dated live runs, which need sandbox keys and the partners. The npm
        // scripts start them as processes, which coverage in this process does not see.
        "src/cli/**",
        // Generated files (fonts, logos) and type declarations.
        "**/*.gen.ts", "**/*.d.ts",
      ],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      // A floor under the product's figure (20 November: 92.0% of statements, 81.9% of branches, measured again that day on
      // f667d16c6 before the fourth round's tests, with 10 tests timing out on a loaded machine; 91.7% and 81.4% late on
      // 19 November, 91.1% and 80.6% earlier that evening, 88.5% and 77.7% that morning), one point below it, rounded
      // down. The fourth round's tests only add to it.
      thresholds: { statements: 91, branches: 80 },
    },
  },
});
