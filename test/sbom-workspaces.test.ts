// The bills of materials for what the npm SBOM leaves out (P17-010, scripts/sbom-workspaces.ts): every Rust workspace
// from its Cargo.lock, and the Python SDK. Breaks if a committed SBOM is not what the lockfiles give now, if a new
// Cargo.lock has none, if a crate loses its registry hash or its place in the dependency graph, or if the Python SDK
// gains a runtime dependency its SBOM does not list.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCargoLock, pythonBom, RUST_LOCKFILES, rustBom, uncoveredLockfiles, workspaceBoms } from "../scripts/sbom-workspaces.js";

describe("the workspace SBOMs", () => {
  it("are committed as the lockfiles give them now, one for every Cargo.lock", () => {
    expect(uncoveredLockfiles()).toEqual([]);
    const boms = workspaceBoms();
    expect(boms.size).toBe(RUST_LOCKFILES.length + 1);
    for (const [path, text] of boms) expect(readFileSync(path, "utf8"), path).toBe(text);
  });

  it("names each crate by its package URL, with Cargo's registry hash and its dependencies", () => {
    const lock = readFileSync("stark/Cargo.lock", "utf8");
    const bom = JSON.parse(rustBom("stark", "stark/Cargo.lock", lock)) as { components: { purl: string; hashes?: { alg: string; content: string }[] }[]; dependencies: { ref: string; dependsOn: string[] }[]; serialNumber: string };
    const pkgs = parseCargoLock(lock);
    expect(bom.components).toHaveLength(pkgs.length);
    const blake = bom.components.find((c) => c.purl.startsWith("pkg:cargo/blake3@"))!;
    expect(blake.hashes).toEqual([{ alg: "SHA-256", content: pkgs.find((p) => p.name === "blake3")!.checksum }]);
    expect(bom.dependencies.find((d) => d.ref === blake.purl)!.dependsOn).toEqual(expect.arrayContaining([expect.stringMatching(/^pkg:cargo\/arrayvec@/)]));
    expect(bom.serialNumber).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // Deterministic: the same lockfile, the same bytes; one changed version, another serial.
    expect(rustBom("stark", "stark/Cargo.lock", lock)).toBe(rustBom("stark", "stark/Cargo.lock", lock));
    expect(JSON.parse(rustBom("stark", "stark/Cargo.lock", lock.replace('version = "0.7.9"', 'version = "0.7.10"'))).serialNumber).not.toBe(bom.serialNumber);
  });

  it("refuses a Python SDK with runtime dependencies its SBOM would leave out; its build tools are excluded, by hash", () => {
    const py = (f: string) => readFileSync(`sdk/python/${f}`, "utf8");
    expect(() => pythonBom(py("pyproject.toml").replace("dependencies = []", 'dependencies = ["requests"]'), py("build-requirements.txt"), py("purser_client/__init__.py"))).toThrow(/runtime dependencies/);
    const bom = JSON.parse(pythonBom(py("pyproject.toml"), py("build-requirements.txt"), py("purser_client/__init__.py"))) as { components: { name: string; scope: string; hashes?: unknown[] }[] };
    expect(bom.components.every((c) => c.scope === "excluded")).toBe(true);
    expect(bom.components.filter((c) => c.name !== "setuptools").every((c) => (c.hashes ?? []).length > 0)).toBe(true);
  });
});
