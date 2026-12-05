// ASVS V10.2.3 (Level 3): no undocumented binary blob. Every binary file git tracks is listed in
// docs/security/binary-blobs.json with what it is, the page that documents it and its SHA-256; a new or changed binary
// fails here until it is listed and reviewed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const BINARY = /\.(wasm|bin|so|dll|exe|dylib|jar|node)$/i;
const inventory = (JSON.parse(readFileSync("docs/security/binary-blobs.json", "utf8")) as { files: { path: string; sha256: string; what: string; documented_in: string }[] }).files;

describe("every binary blob is documented", () => {
  it("lists exactly the binaries git tracks, each with its SHA-256 and an existing page", () => {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => BINARY.test(f)).sort();
    expect(inventory.map((b) => b.path)).toEqual(tracked);
    for (const b of inventory) {
      expect({ path: b.path, sha256: createHash("sha256").update(readFileSync(b.path)).digest("hex") }).toEqual({ path: b.path, sha256: b.sha256 });
      expect(existsSync(b.documented_in), b.documented_in).toBe(true);
      expect(b.what.length).toBeGreaterThan(20);
    }
  });
});
