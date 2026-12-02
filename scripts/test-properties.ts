// npm run test:properties [-- <vitest options>]: every test file that runs fast-check properties (test/support/slowFiles.ts
// finds them), with the seed FC_SEED names (test/support/fastCheckSeed.ts; the fixed default when unset). The nightly run
// (.github/workflows/nightly-evidence.yml, suite properties) sets a new seed each night and records it, so a
// counterexample a pull request's fixed seed never reaches is found there and replays with FC_SEED=<that seed>.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileTimeouts, usesFastCheck } from "../test/support/slowFiles.js";

const ROOT = resolve(import.meta.dirname, "..");
export const propertyTestFiles = (): string[] => Object.keys(fileTimeouts(ROOT)).filter((f) => usesFastCheck(readFileSync(resolve(ROOT, f), "utf8")));

if (process.argv[1]?.endsWith("test-properties.ts")) {
  const files = propertyTestFiles();
  console.log(`${files.length} test files with fast-check properties, FC_SEED=${process.env.FC_SEED || "unset (the fixed default)"}`);
  const r = spawnSync("npx", ["vitest", "run", ...files, ...process.argv.slice(2)], { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" });
  process.exit(r.status ?? 1);
}
