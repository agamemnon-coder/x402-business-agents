// The committed bill of materials (docs/security/sbom.cdx.json) is held to the lockfile in CI (v1.7.0): the security
// job builds a fresh one (`npm sbom --sbom-format cyclonedx --omit dev`) and compares the two with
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
    const built = steps.findIndex((s) => (s.run ?? "").includes("npm sbom --sbom-format cyclonedx --omit dev > sbom.cdx.json"));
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
});
