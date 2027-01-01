// P17-005: installs come from the public npm registry only; no other registry or scope is configured.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the npm registry is pinned", () => {
  it(".npmrc names only registry.npmjs.org and no scoped registry", () => {
    const rc = readFileSync(".npmrc", "utf8");
    expect(rc).toMatch(/^registry=https:\/\/registry\.npmjs\.org\/$/m);
    expect(rc).not.toMatch(/^@[^:]+:registry=/m);
    for (const f of ["package-lock.json", "worker/package-lock.json"]) if (existsSync(f)) {
      const hosts = new Set([...readFileSync(f, "utf8").matchAll(/"resolved": "https:\/\/([^/]+)\//g)].map((m) => m[1]));
      expect([...hosts]).toEqual(["registry.npmjs.org"]);
    }
  });

  // An entry may say that it came inside another package and so needs no address and no hash; npm fetches one that turns
  // out not to be there. So each that says so lies under a package that does bring others, in every lockfile.
  it("every package in a lockfile has an address and a hash, or came inside one that brings it", () => {
    type Entry = { inBundle?: boolean; link?: boolean; resolved?: string; integrity?: string; bundleDependencies?: string[] | boolean };
    const open = (packages: Record<string, Entry>) => {
      const bundles = Object.entries(packages).filter(([at, p]) => at && (Array.isArray(p.bundleDependencies) ? p.bundleDependencies.length > 0 : p.bundleDependencies === true)).map(([at]) => `${at}/`);
      return Object.entries(packages).filter(([at, p]) => at.includes("node_modules/") && !p.link && !(p.resolved && p.integrity) && !(p.inBundle && bundles.some((b) => at.startsWith(b)))).map(([at]) => at);
    };
    expect(open({ "": {}, "node_modules/a": { inBundle: true } })).toEqual(["node_modules/a"]);
    expect(open({ "": {}, "node_modules/a": { resolved: "r", integrity: "i", bundleDependencies: ["b"] }, "node_modules/a/node_modules/b": { inBundle: true } })).toEqual([]);
    const locks = execFileSync("git", ["ls-files", "-z", "*package-lock.json"], { encoding: "utf8" }).split("\0").filter(Boolean);
    expect(locks.length).toBeGreaterThan(8);
    for (const f of locks) expect({ f, open: open((JSON.parse(readFileSync(f, "utf8")) as { packages: Record<string, Entry> }).packages) }).toEqual({ f, open: [] });
  });

  // 1 Jan 2027: nothing that is installed runs at install. On a clone by .npmrc; where a folder has its own (worker/,
  // notary/), and where somebody reads the command and not the file, by the flag.
  it("no install script runs: .npmrc says so, and so does every npm ci in a workflow, a script, an image or the dev container", () => {
    expect(readFileSync(".npmrc", "utf8")).toMatch(/^ignore-scripts=true$/m);
    const files = execFileSync("git", ["ls-files", "-z", ".github/workflows", ".devcontainer", "*.sh", "*Dockerfile*"], { encoding: "utf8" }).split("\0").filter(Boolean);
    const without = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(?:#|\/\/)/.test(l)).flatMap((l) => [...l.matchAll(/\bnpm (?:--prefix \S+ )?(?:ci|install|rebuild)\b[^&|;)]*/g)]).filter((m) => !/--ignore-scripts\b|["'`]$/.test(m[0]) && !/npm ci in the repo/.test(m[0])).map((m) => `${f}: ${m[0]}`));
    expect(files.length).toBeGreaterThan(60);
    expect(without).toEqual([]);
  });
});
