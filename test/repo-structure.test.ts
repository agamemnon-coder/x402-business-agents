// The top-level folders are the ones docs/repo-structure.md names (X-591-089). Breaks if a folder is added or removed
// without the page.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the repository's structure", () => {
  it("has exactly the top-level folders the structure page names", () => {
    const tracked = execFileSync("git", ["ls-tree", "-d", "--name-only", "HEAD"], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    const named = [...readFileSync("docs/repo-structure.md", "utf8").matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!).sort();
    expect(named).toEqual(tracked);
  });
});
