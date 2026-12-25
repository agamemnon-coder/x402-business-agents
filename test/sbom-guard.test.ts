// The committed bill of materials (docs/security/sbom.cdx.json) is held to the lockfile in CI (v1.7.0): the security
// job builds a fresh one (`npm sbom`, kept to the lockfile's runtime packages) and compares the two with
// scripts/sbom-reproducible.mjs, which sets aside only the two fields npm randomises (serialNumber, the timestamp), and
// fails on any other difference: a dependency changed and the SBOM not regenerated (npm run sbom).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; run?: string };
const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as { jobs: Record<string, { steps: Step[] }> };
const steps = ci.jobs.security!.steps;

describe("the SBOM guard", () => {
  it("runs in the security job, right after the fresh SBOM is built, and compares it with the committed one", () => {
    const built = steps.findIndex((s) => (s.run ?? "").includes("node scripts/sbom-reproducible.mjs runtime \"$RUNNER_TEMP/full.cdx.json\" package-lock.json sbom.cdx.json"));
    const guard = steps.findIndex((s) => (s.run ?? "").includes("node scripts/sbom-reproducible.mjs compare docs/security/sbom.cdx.json sbom.cdx.json"));
    expect(built).toBeGreaterThanOrEqual(0);
    expect(guard).toBe(built + 1);
    expect(steps[guard]!.name).toMatch(/committed SBOM/);
  });

  it("the comparison fails on a changed component and passes when only the random fields differ", () => {
    const dir = mkdtempSync(join(tmpdir(), "sbom-"));
    const bom = JSON.parse(readFileSync("docs/security/sbom.cdx.json", "utf8")) as { serialNumber: string; metadata: { timestamp: string }; components: { version: string }[] };
    const same = { ...bom, serialNumber: "urn:uuid:00000000-0000-4000-8000-000000000000", metadata: { ...bom.metadata, timestamp: "2030-01-01T00:00:00.000Z" } };
    writeFileSync(join(dir, "same.json"), JSON.stringify(same));
    const run = (f: string) => { try { execFileSync(process.execPath, ["scripts/sbom-reproducible.mjs", "compare", "docs/security/sbom.cdx.json", join(dir, f)], { stdio: "pipe" }); return 0; } catch (e) { return (e as { status: number }).status; } };
    expect(run("same.json")).toBe(0);
    const changed = structuredClone(same);
    changed.components[0]!.version = "0.0.0-changed";
    writeFileSync(join(dir, "changed.json"), JSON.stringify(changed));
    expect(run("changed.json")).toBe(1);
  });

  // 24 Dec 2026: `npm sbom --omit dev` left out 18 runtime packages that a development tool also needs, zod among them.
  it("the committed SBOM lists every package the lockfile installs at runtime, and no development package", () => {
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as { packages: Record<string, { version: string; dev?: boolean; optional?: boolean }> };
    const bom = JSON.parse(readFileSync("docs/security/sbom.cdx.json", "utf8")) as { components: { version: string; properties: { name: string; value: string }[] }[] };
    const listed = bom.components.map((c) => `${c.properties.find((p) => p.name === "cdx:npm:package:path")!.value}@${c.version}`).sort();
    const runtime = Object.entries(lock.packages).filter(([path, p]) => path !== "" && !p.dev && !p.optional).map(([path, p]) => `${path}@${p.version}`).sort();
    expect(listed).toEqual(runtime);
    expect(listed.some((x) => x.startsWith("node_modules/zod@"))).toBe(true);
  });

  it("refuses to write a bill that misses a runtime package", () => {
    const dir = mkdtempSync(join(tmpdir(), "sbom-"));
    const bom = JSON.parse(readFileSync("docs/security/sbom.cdx.json", "utf8")) as { components: { "bom-ref": string }[] };
    bom.components = bom.components.filter((c) => !c["bom-ref"].startsWith("zod@"));
    writeFileSync(join(dir, "full.json"), JSON.stringify(bom));
    expect(() => execFileSync(process.execPath, ["scripts/sbom-reproducible.mjs", "runtime", join(dir, "full.json"), "package-lock.json", join(dir, "out.json")], { stdio: "pipe" })).toThrow(/node_modules\/zod/);
  });
});
