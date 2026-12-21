// Every lockfile is scanned and every manifest is updated (v1.7.0 security review). OSV-Scanner's header said "every
// lockfile" while fuzz/package-lock.json, integrations/n8n/package-lock.json and sdk/python/build-requirements.txt
// were not scanned; Dependabot did not look at fuzz/ or sdk/python/. This test finds the repository's lockfiles on
// disk and holds osv-scanner.yml to all of them, and dependabot.yml to each directory with a manifest it can update,
// with a cooldown before a new release is proposed.
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const SKIP = new Set(["node_modules", ".git", "dist", "build", ".stryker-tmp", "coverage", ".venv", "corpus"]);
function lockfiles(dir = ".", out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = dir === "." ? name : join(dir, name);
    // lstat: a symbolic link is not followed (the appliance image's font links resolve only inside the image).
    if (lstatSync(p).isDirectory()) lockfiles(p, out);
    else if (/(^|[-.])package-lock\.json$|requirements\.txt$|^Cargo\.lock$/.test(name)) out.push(p);
  }
  return out.sort();
}
/**
 * The repository's lockfiles: those on disk that git does not ignore (21 Dec 2026, as scripts/sbom-workspaces.ts does).
 * An ignored one is a local build's, absent from a checkout and so from CI: the Cardputer target ignores its own Cargo.lock,
 * and a git worktree an agent made under .claude/worktrees/ (ignored in .git/info/exclude) holds its branch's. Without
 * git, nothing counts as ignored. A stray lockfile that is not ignored is still held to the scan.
 */
function repoLockfiles(): string[] {
  const found = lockfiles();
  const r = found.length ? spawnSync("git", ["check-ignore", "--stdin"], { input: found.join("\n"), encoding: "utf8" }) : null;
  const ignored = new Set(r && r.status === 0 ? r.stdout.split("\n").filter(Boolean) : []);
  return found.filter((f) => !ignored.has(f));
}
const osv = readFileSync(".github/workflows/osv-scanner.yml", "utf8");
const scanned = [...osv.matchAll(/--lockfile=(?:[a-z-]+\.(?:json|txt):)?(\S+)/g)].map((m) => m[1]!);

describe("OSV-Scanner scans every lockfile", () => {
  it("finds the lockfiles this test knows of", () => {
    const found = repoLockfiles();
    for (const f of ["package-lock.json", "worker/package-lock.json", "fuzz/package-lock.json", "integrations/n8n/package-lock.json", "sdk/python/build-requirements.txt", ".semgrep/requirements.txt"]) expect(found).toContain(f);
  });

  it("each one is a --lockfile of a scan, and the header's 'every lockfile' is true", () => {
    for (const f of repoLockfiles()) expect({ f, scanned: scanned.includes(f) }).toEqual({ f, scanned: true });
    expect(osv).toMatch(/^# OSV-Scanner \(19 November\): every lockfile in the repository/);
  });

  it("a pull request that changes any of them starts the scan", () => {
    const on = (parse(osv) as { on: { pull_request: { paths: string[] } } }).on.pull_request.paths;
    for (const f of repoLockfiles().filter((x) => x.endsWith(".txt"))) expect({ f, on: on.includes(f) }).toEqual({ f, on: true });
    expect(on).toContain("**/package-lock.json");
    if (repoLockfiles().some((x) => x.endsWith("Cargo.lock"))) expect(on).toContain("**/Cargo.lock");
  });
});

describe("Dependabot", () => {
  const cfg = parse(readFileSync(".github/dependabot.yml", "utf8")) as { updates: { "package-ecosystem": string; directory: string; cooldown?: { "default-days"?: number } }[] };
  it("updates fuzz/ (npm) and sdk/python/ (pip) too", () => {
    const has = (eco: string, dir: string) => cfg.updates.some((u) => u["package-ecosystem"] === eco && u.directory === dir);
    expect(has("npm", "/fuzz")).toBe(true);
    expect(has("pip", "/sdk/python")).toBe(true);
  });

  it("waits 3 to 7 days after a release before proposing it, in every ecosystem (a cooldown)", () => {
    for (const u of cfg.updates) {
      const d = u.cooldown?.["default-days"];
      expect({ eco: u["package-ecosystem"], dir: u.directory, ok: typeof d === "number" && d >= 3 && d <= 7 }).toEqual({ eco: u["package-ecosystem"], dir: u.directory, ok: true });
    }
  });
});
