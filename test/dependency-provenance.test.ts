// Who stands behind each direct dependency (P17-003, scripts/dependency-provenance.ts): from the registry's public
// metadata, the signals that call for a person's look. Breaks if a version published by someone who did not publish or
// maintain the one before is not flagged, if a version that dropped its provenance attestation is not, if a move to
// trusted publishing is taken for a hand-over, or if the committed record leaves a direct dependency out.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dependencyRow, directDependencies, OUT, Packument } from "../scripts/dependency-provenance.js";

const NOW = new Date("2026-12-12T00:00:00Z");
const pack = (versions: Record<string, { by: string; maint: string[]; att?: boolean; at: string }>) => Packument.parse({
  name: "left-pad-fixture", maintainers: Object.values(versions).at(-1)!.maint.map((name) => ({ name })),
  time: Object.fromEntries(Object.entries(versions).map(([v, x]) => [v, x.at])),
  versions: Object.fromEntries(Object.entries(versions).map(([v, x]) => [v, { version: v, _npmUser: { name: x.by, email: "not-kept@example.invalid" }, maintainers: x.maint.map((name) => ({ name })), dist: x.att ? { attestations: { url: "x" } } : {} }])),
});

describe("dependency provenance", () => {
  it("flags a new publisher, a dropped attestation and a young version; a single maintainer is noted", () => {
    const p = pack({ "1.0.0": { by: "anna", maint: ["anna", "ben"], att: true, at: "2026-10-01T00:00:00Z" }, "1.1.0": { by: "mallory", maint: ["anna", "ben", "mallory"], at: "2026-12-10T00:00:00Z" } });
    const r = dependencyRow(p, "left-pad-fixture", "1.1.0", "runtime", NOW);
    expect(r.signals).toEqual(["maintainer_changed", "no_provenance", "young"]);
    expect(JSON.stringify(r)).not.toContain("example.invalid");
    const same = dependencyRow(pack({ "1.0.0": { by: "anna", maint: ["anna"], at: "2026-01-01T00:00:00Z" }, "1.0.1": { by: "anna", maint: ["anna"], at: "2026-06-01T00:00:00Z" } }), "x", "1.0.1", "dev", NOW);
    expect(same.signals).toEqual(["single_maintainer"]);
  });

  it("takes a move to trusted publishing (GitHub Actions, with an attestation) for what it is, not a hand-over", () => {
    const p = pack({ "0.1.0": { by: "anna", maint: ["anna"], at: "2026-01-01T00:00:00Z" }, "0.2.0": { by: "GitHub Actions", maint: ["anna", "GitHub Actions"], att: true, at: "2026-06-01T00:00:00Z" } });
    expect(dependencyRow(p, "x", "0.2.0", "runtime", NOW).signals).not.toContain("maintainer_changed");
    const unsigned = pack({ "0.1.0": { by: "anna", maint: ["anna"], at: "2026-01-01T00:00:00Z" }, "0.2.0": { by: "GitHub Actions", maint: ["anna"], at: "2026-06-01T00:00:00Z" } });
    expect(dependencyRow(unsigned, "x", "0.2.0", "runtime", NOW).signals).toContain("maintainer_changed");
  });

  // By name: a version bump (Dependabot) does not fail CI; npm run dependency-provenance brings the versions up to date.
  it("the committed record covers every direct dependency", () => {
    const rec = JSON.parse(readFileSync(OUT, "utf8")) as { schema: string; rows: { name: string; version: string }[] };
    expect(rec.schema).toBe("purser.dependency-provenance/v1");
    const deps = directDependencies(readFileSync("package.json", "utf8"), readFileSync("package-lock.json", "utf8"));
    expect(deps.map((d) => d.name).filter((n) => !rec.rows.some((r) => r.name === n))).toEqual([]);
  });
});
