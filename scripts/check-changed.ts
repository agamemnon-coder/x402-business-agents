// npm run check:changed [-- <base>]: the quick check before a push, on what changed since <base> (HEAD by default: the
// working tree's changes, untracked files included). The whole project's type check (a change can break a file it does
// not touch), eslint on the changed files npm run lint covers, then the tests the changed files reach (vitest --changed).
// Each step stops the run when it fails. CI still runs everything (.github/workflows/ci.yml).
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";

/** The folders npm run lint covers (package.json), as path prefixes. */
const LINTED = ["src/", "test/", "examples/", "cloud/src/", "cloud/node-host/", "cloud/scripts/", "cloud/types/", "infra/", "scripts/", "worker/src/"];

/** The changed files eslint should read: TypeScript inside the lint script's folders. */
export const lintable = (files: string[]): string[] => files.filter((f) => /\.ts$/.test(f) && LINTED.some((p) => f.startsWith(p)));

/** The commands, in order, for these changed files since `base`. */
export function plan(files: string[], base: string): [string, string[]][] {
  const lint = lintable(files);
  return [
    ["npx", ["tsc", "--noEmit", "-p", "."]],
    ...(lint.length ? [["npx", ["eslint", ...lint]] as [string, string[]]] : []),
    ["npx", ["vitest", "run", "--changed", base]],
  ];
}

if (process.argv[1]?.endsWith("check-changed.ts")) {
  const ROOT = resolve(import.meta.dirname, "..");
  const base = process.argv[2] ?? "HEAD";
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  const files = [...new Set([...git("diff", "--name-only", "--diff-filter=d", base), ...git("ls-files", "--others", "--exclude-standard")])];
  console.log(`${files.length} files changed since ${base}`);
  // The type check of the whole project needs more than Node's default heap on a large tree (CLAUDE.md).
  const env = { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--max-old-space-size=8192" };
  for (const [cmd, args] of plan(files, base)) {
    console.log(`\n> ${cmd} ${args.join(" ")}`);
    const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", env, shell: process.platform === "win32" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
