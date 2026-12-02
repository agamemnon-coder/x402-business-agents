// The test files that get a longer default timeout, found from their source (vitest.config.ts provides the map to every
// test file as `fileTimeouts`; test/support/fileTimeout.ts applies it). Two kinds, each slow for a reason a busy runner
// makes worse (1 December: CI shards timed out at vitest's 5 s in both kinds):
// - a file that starts tsx or node as a child process (a CLI run end to end, a second process on one ledger): each
//   start pays tsx's transform again; SPAWN_TIMEOUT_MS for its tests and hooks.
// - a file that runs fast-check properties (hundreds of runs per test): PROPERTY_TIMEOUT_MS.
// A test that sets its own, longer timeout keeps it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export const SPAWN_TIMEOUT_MS = 60_000;
export const PROPERTY_TIMEOUT_MS = 30_000;

const SPAWN_CALL = /\b(?:spawnSync|execFileSync|execSync|spawn|execFile|fork)\(/;
const NODE_CHILD = /\btsx\b|process\.execPath|["']node["']|["']npx["']|["']npm["']|\bnpm run\b/;

/** Starts tsx or node (directly, through npx or npm, or as process.execPath) as a child process. */
export const spawnsNode = (src: string): boolean => SPAWN_CALL.test(src) && NODE_CHILD.test(src);
/** Imports fast-check. */
export const usesFastCheck = (src: string): boolean => /\bfrom\s+["']fast-check["']/.test(src);

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "fixtures" ? [] : testFiles(join(dir, e.name))) : e.name.endsWith(".test.ts") ? [join(dir, e.name)] : []));
}

/** Every slow test file under test/, by its path from the root (forward slashes), with its timeout in milliseconds. */
export function fileTimeouts(root: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const abs of testFiles(join(root, "test")).sort()) {
    const src = readFileSync(abs, "utf8");
    const ms = spawnsNode(src) ? SPAWN_TIMEOUT_MS : usesFastCheck(src) ? PROPERTY_TIMEOUT_MS : 0;
    if (ms) out[relative(root, abs).split("\\").join("/")] = ms;
  }
  return out;
}
