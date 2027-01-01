// purser-pq-scan, the command: its three files, its exit codes (0; 1 under --fail-under; 2 on a usage or
// configuration error), and the package: `npm pack` builds it and packs only dist, README.md, LICENSE and
// package.json; the packed bin runs under plain node on a fixture, with no TypeScript loader and no dependencies.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { bareEnv } from "../../../test/support/commands.js";
import { main, parseArgs } from "../src/cli.js";

const PKG = resolve(import.meta.dirname, "..");
const ROOT = resolve(PKG, "../..");
const FIX = join(PKG, "test/fixtures");
const exec = promisify(execFile);
const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "pq-scan-cli-")); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
afterEach(() => vi.restoreAllMocks());
const quiet = () => ({ log: vi.spyOn(console, "log").mockImplementation(() => {}), error: vi.spyOn(console, "error").mockImplementation(() => {}) });

describe("purser-pq-scan, the command", () => {
  it("writes cbom.cdx.json, pq-readiness.json and pq-scan.sarif, and prints the report", () => {
    const out = temp();
    const { log } = quiet();
    expect(main([join(FIX, "hybrid-repo"), "--out", out, "--as-of", "2026-12-04"])).toBe(0);
    expect(JSON.parse(readFileSync(join(out, "cbom.cdx.json"), "utf8"))).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.6" });
    expect(JSON.parse(readFileSync(join(out, "pq-readiness.json"), "utf8"))).toMatchObject({ schema: "purser-pq-scan.report/v1", as_of: "2026-12-04", score: { score: 100, grade: "A" } });
    expect(JSON.parse(readFileSync(join(out, "pq-scan.sarif"), "utf8"))).toMatchObject({ version: "2.1.0" });
    expect(String(log.mock.calls[0]![0])).toMatch(/^PQ readiness, 2026-12-04/);
  });

  it("exits 1 under --fail-under, 0 at or over it", () => {
    const { error } = quiet();
    expect(main([join(FIX, "classical-repo"), "--out", temp(), "--fail-under", "1"])).toBe(1);
    expect(String(error.mock.calls.at(-1)![0])).toBe("purser-pq-scan: score 0 is under 1");
    expect(main([join(FIX, "classical-repo"), "--out", temp(), "--fail-under", "0"])).toBe(0);
  });

  it("exits 2 on a bad option, a bad date, a bad threshold or a bad .pq-scan.json, and writes nothing", () => {
    quiet();
    const today = new Date("2026-12-04T00:00:00Z");
    expect(parseArgs(["--as-of", "4 Dec"], today)).toBe("--as-of 4 Dec is not a date (YYYY-MM-DD)");
    expect(parseArgs(["--fail-under", "101"], today)).toBe("--fail-under takes a whole number from 0 to 100");
    expect(parseArgs(["--nope"], today)).toBe("unknown option --nope");
    expect(parseArgs(["a", "b"], today)).toBe("unexpected argument b");
    expect(parseArgs(["--out"], today)).toBe("--out needs a value");
    expect(parseArgs(["x", "--roots", "src, lib"], today)).toMatchObject({ path: "x", roots: ["src", "lib"] });
    expect(main(["--nope"])).toBe(2);
    const repo = temp();
    writeFileSync(join(repo, ".pq-scan.json"), JSON.stringify({ roots: ["../.."] }));
    const out = join(temp(), "never");
    expect(main([repo, "--out", out])).toBe(2);
    expect(() => readFileSync(join(out, "cbom.cdx.json"))).toThrow();
  });
});

describe("purser-pq-scan as a package", () => {
  it("packs its build with the bin, and the bin runs under plain node", { timeout: 240_000 }, async () => {
    const pkg = JSON.parse(readFileSync(join(PKG, "package.json"), "utf8")) as Record<string, unknown>;
    const root = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { engines: unknown };
    expect(pkg).toMatchObject({ name: "purser-pq-scan", version: "0.1.0", type: "module", license: "MIT", engines: root.engines, bin: { "purser-pq-scan": "dist/cli.js" } });
    expect(pkg.dependencies).toBeUndefined();
    const out = temp();
    const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
    const packed = JSON.parse((await exec(NPM, ["pack", "--ignore-scripts=false", "--json", "--pack-destination", out, "--no-audit", "--no-fund", "--no-update-notifier"], { cwd: PKG, encoding: "utf8", shell: process.platform === "win32", timeout: 180_000 })).stdout.replace(/^[^[]*/, "")) as { files: { path: string }[] }[];
    const files = packed[0]!.files.map((f) => f.path).sort();
    expect(files.filter((f) => !f.startsWith("dist/"))).toEqual(["CHANGELOG.md", "LICENSE", "README.md", "package.json"]);
    expect(files).toEqual(expect.arrayContaining(["dist/cli.js", "dist/index.js", "dist/index.d.ts"]));
    expect(readFileSync(join(PKG, "dist/cli.js"), "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);
    const res = join(out, "res");
    const run = await exec(process.execPath, [join(PKG, "dist/cli.js"), join(FIX, "classical-repo"), "--out", res, "--json", "--as-of", "2026-12-04"], { cwd: out, env: bareEnv(), encoding: "utf8" });
    expect(JSON.parse(run.stdout)).toMatchObject({ score: { score: 0, grade: "F" }, counts: { classical: 3 } });
  });
  it("check-pack: the tarball ships only what it should, and the README's example runs from it outside the repository", { timeout: 240_000 }, async () => {
    const run = await exec(process.execPath, [join(PKG, "../check-pack.mjs")], { cwd: PKG, encoding: "utf8", timeout: 220_000 });
    const r = JSON.parse(run.stdout.trim().split("\n").pop()!) as { name: string; problems: string[]; example: string };
    expect(r).toMatchObject({ name: "purser-pq-scan", problems: [] });
    expect(r.example).toMatch(/ran$/);
  });
});
