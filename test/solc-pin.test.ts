// The Solidity compiler is pinned in one place (src/lib/solc.ts) and every compile goes through it: the contracts'
// committed bytecode (contracts/*.json) is part of the proof and the tests compile again byte for byte, so another solc
// (25 Nov: 0.8.39 arrived in a lockfile update and three tests failed with "Source file requires different compiler
// version") must stop with a message that says which one and what to do, not with a parser error from the compiler.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pinnedSolc, SOLC_VERSION } from "../src/lib/solc.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("solc, pinned once", () => {
  it("is the exact version in package.json, the lockfile, every contract's pragma and every committed artifact", () => {
    const pkg = JSON.parse(read("package.json")) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies.solc).toBe(SOLC_VERSION);
    const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { version: string }> };
    expect(lock.packages["node_modules/solc"]!.version).toBe(SOLC_VERSION);
    const files = readdirSync(new URL("../contracts/", import.meta.url));
    for (const f of files.filter((x) => x.endsWith(".sol"))) expect({ f, pragma: /pragma solidity ([^;]+);/.exec(read(`contracts/${f}`))?.[1] }).toEqual({ f, pragma: SOLC_VERSION });
    for (const f of files.filter((x) => x.endsWith(".json"))) expect({ f, compiler: (JSON.parse(read(`contracts/${f}`)) as { compiler: string }).compiler.split("+")[0] }).toEqual({ f, compiler: `solc ${SOLC_VERSION}` });
  });

  it("loads the installed compiler only when it is that version, and says what to do otherwise", () => {
    expect(pinnedSolc().version()).toMatch(new RegExp(`^${SOLC_VERSION.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\+commit\\.`));
    const other = { version: () => "0.8.39+commit.ce47f2c8.Emscripten.clang", compile: () => "{}" };
    expect(() => pinnedSolc(() => other)).toThrow(`solc 0.8.39+commit.ce47f2c8.Emscripten.clang is installed, but the contracts are pinned to solc ${SOLC_VERSION}`);
    expect(() => pinnedSolc(() => other)).toThrow(/npm ci/);
  });

  it("is the only way the compile scripts load solc", () => {
    for (const f of ["src/tokenize/compile.ts", "src/compliance/compile.ts", "src/metal/verifierCompile.ts"]) {
      const src = read(f);
      expect({ f, direct: /require\)?\(\s*["']solc["']\s*\)|createRequire\([^)]*\)\(\s*["']solc["']\s*\)/.test(src) }).toEqual({ f, direct: false });
      expect({ f, pinned: src.includes("pinnedSolc(") }).toEqual({ f, pinned: true });
    }
  });
});
