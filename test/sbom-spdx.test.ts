// The runtime SBOM in SPDX 2.3 beside CycloneDX (P24-014; npm run sbom writes both). Breaks if the SPDX file is not
// SPDX 2.3 or names other packages than the CycloneDX one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const spdx = JSON.parse(readFileSync("docs/security/sbom.spdx.json", "utf8")) as { spdxVersion: string; dataLicense: string; packages: { name: string; versionInfo?: string }[] };
const cdx = JSON.parse(readFileSync("docs/security/sbom.cdx.json", "utf8")) as { components: { name: string; group?: string; version: string }[] };
const root = (JSON.parse(readFileSync("package.json", "utf8")) as { name: string }).name;

describe("the SPDX SBOM", () => {
  it("is SPDX 2.3 with CC0-1.0 data", () => {
    expect(spdx.spdxVersion).toBe("SPDX-2.3");
    expect(spdx.dataLicense).toBe("CC0-1.0");
  });
  it("names the same runtime packages as the CycloneDX SBOM", () => {
    const a = spdx.packages.filter((p) => p.name !== root).map((p) => `${p.name}@${p.versionInfo}`).sort();
    const b = cdx.components.map((c) => `${c.group ? `${c.group}/` : ""}${c.name}@${c.version}`).sort();
    expect(a).toEqual(b);
  });
});
