// P17-030: after a publish, what npm and PyPI hand out is the file built here, with provenance, and it loads
// (scripts/registry-check.ts, publish.yml's job installed). Refusals: another file, no provenance, a file nobody built, a
// withdrawn one, a signature that does not hold, a registry that never shows the version. No network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { npmProblems, pypiProblems, signatureProblems, SLSA, waited } from "../scripts/registry-check.js";

const built = new Uint8Array(Buffer.from("the package")), other = new Uint8Array(Buffer.from("another"));
const integrity = (b: Uint8Array) => `sha512-${createHash("sha512").update(b).digest("base64")}`, sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const provenance = { provenance: { predicateType: SLSA } };

describe("what the registries hand out", () => {
  it("npm: the same file with provenance; another file, or none of it, is named", () => {
    expect(npmProblems("p@1.0.0", { integrity: integrity(built), attestations: provenance }, built)).toEqual([]);
    expect(npmProblems("p@1.0.0", { integrity: integrity(other), attestations: provenance }, built)).toEqual(["p@1.0.0: npm hands out another file than the one built here"]);
    expect(npmProblems("p@1.0.0", { integrity: integrity(built) }, built)).toEqual(["p@1.0.0: npm shows no provenance"]);
    expect(npmProblems("p@1.0.0", null, built)).toHaveLength(2);
  });
  it("PyPI: every file built and no other, none withdrawn", () => {
    const files = new Map([["a.whl", built]]), u = (filename: string, b: Uint8Array, yanked = false) => ({ filename, digests: { sha256: sha256(b) }, yanked });
    expect(pypiProblems("p 1", { urls: [u("a.whl", built)] }, files)).toEqual([]);
    expect(pypiProblems("p 1", { urls: [u("a.whl", other)] }, files)[0]).toContain("another a.whl");
    expect(pypiProblems("p 1", { urls: [u("a.whl", built, true)] }, files)[0]).toContain("withdrawn");
    expect(pypiProblems("p 1", { urls: [u("a.whl", built), u("b\n.whl", other)] }, files)).toEqual(["p 1: PyPI also hands out b?.whl, which was not built here"]);
    expect(pypiProblems("p 1", {}, files)).toEqual(["p 1: PyPI has no a.whl"]);
  });
  it("npm's own check of the signatures: a missing or bad one is named, and no readable answer is not a pass", () => {
    expect(signatureProblems('{"invalid":[],"missing":[]}', 0)).toEqual([]);
    expect(signatureProblems('{"invalid":[{"name":"x"}],"missing":[{"name":"y"}]}', 1)).toHaveLength(2);
    expect(signatureProblems('{"invalid":[],"missing":[]}', 1)).toEqual(["npm audit signatures failed"]);
    expect(signatureProblems("oops", 0)).toHaveLength(1);
  });
  it("waits for the version, a bounded number of times", async () => {
    let n = 0; const pauses: number[] = [], sleep = async (ms: number) => { pauses.push(ms); };
    expect(await waited(async () => (++n === 3 ? "there" : null), { tries: 5, everyMs: 7, sleep })).toBe("there");
    expect(pauses).toEqual([7, 7]);
    expect(await waited(async () => { n++; return null; }, { tries: 4, everyMs: 1, sleep })).toBeNull();
    expect(n).toBe(7);
  });
});

it("publish.yml checks after both registries, on a real publish only, holding no right but to read", () => {
  const job = (parse(readFileSync(".github/workflows/publish.yml", "utf8")) as { jobs: Record<string, { needs: string[]; if: string; permissions: unknown; steps: { run?: string }[] }> }).jobs.installed!;
  expect([job.needs, job.if, job.permissions]).toEqual([["build", "npm", "pypi"], "${{ !inputs.dry_run }}", { contents: "read" }]);
  expect(job.steps.at(-1)!.run).toContain("node scripts/registry-check.ts --dist dist $PYPI");
});
