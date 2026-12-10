// The runtime and build pins docs/security/policies/runtime-support.md states (P18-002). Breaks if a Rust crate drifts
// from its pinned toolchain, if the money core allows unsafe code or unwinds on panic, or if Node's pin changes without
// the policy page.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const POLICY = read("docs/security/policies/runtime-support.md");

/** The tracked rust-toolchain files (git ls-files: build output and local clones are not the repo's). */
const toolchains = (): string[] => execFileSync("git", ["ls-files", "*rust-toolchain.toml"], { encoding: "utf8" }).split("\n").filter(Boolean);

describe("runtime support policy", () => {
  it("pins every Rust crate to 1.97.0, with mpctls the one listed exception", () => {
    const found = toolchains();
    expect(found.length).toBeGreaterThan(5);
    for (const f of found) {
      const ch = /channel = "([^"]+)"/.exec(read(f))?.[1];
      expect(ch, f).toBe(f.startsWith("mpctls") ? "1.95.0" : "1.97.0");
    }
    expect(POLICY).toContain("1.97.0");
    expect(POLICY).toContain("`mpctls` on 1.95.0");
  });

  it("keeps the money core free of unsafe code and aborting on panic", () => {
    for (const c of ["verified/guard-core", "verified/guard-io"]) expect(read(`${c}/src/lib.rs`), c).toContain("#![forbid(unsafe_code)]");
    expect(read("verified/guard-core/Cargo.toml")).toMatch(/\[profile\.release\][^[]*panic = "abort"/);
  });

  it("names the Node pin the repo uses", () => {
    expect(POLICY).toContain(`\`.nvmrc\` ${read(".nvmrc").trim()}`);
    expect(POLICY).toContain(JSON.parse(read("package.json")).engines.node.replace("||", "\\|\\|"));
  });
});
