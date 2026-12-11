// docs/security/data-flows.md (P01-002): one diagram per area, and every path it names exists.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/data-flows.md", "utf8");

describe("data flows per area", () => {
  it("draws Cloud, Security, Purser OS, Hardware, Sentinel and Trust, each as a Mermaid diagram", () => {
    for (const area of ["Cloud", "Security", "Purser OS", "Hardware", "Sentinel", "Trust"]) {
      const at = page.indexOf(`\n## ${area}\n`);
      expect(at, area).toBeGreaterThan(0);
      expect(page.slice(at, at + 200), area).toContain("```mermaid");
    }
  });

  it("names only paths that exist", () => {
    const paths = [...page.matchAll(/\(?((?:cloud\/src|src|notary\/src|hardware|appliance)\/[A-Za-z0-9_./-]*)\)?/g)].map((m) => m[1]!.replace(/[):]+$/, ""));
    expect(paths.length).toBeGreaterThan(8);
    for (const p of paths) expect(existsSync(p) || existsSync(`cloud/src/${p}`) || existsSync(`src/sentinel/${p}`), p).toBe(true);
  });
});
