// docs/security/post-quantum.md, "Per algorithm: the dates" (X-PLAN-030) and "Publications watched" (X-PLAN-031):
// every classical public-key algorithm in the CBOM has a dated row; every publication row is dated.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync("docs/security/post-quantum.md", "utf8");
const cbom = JSON.parse(readFileSync("docs/security/cbom.cdx.json", "utf8")) as { components: { type: string; name: string }[] };
const section = (h: string) => doc.slice(doc.indexOf(h), doc.indexOf("\n### ", doc.indexOf(h) + 5) === -1 ? undefined : doc.indexOf("\n### ", doc.indexOf(h) + 5));

describe("post-quantum dates per algorithm", () => {
  it("every classical public-key algorithm in the CBOM has a row with a date", () => {
    const classical = cbom.components.filter((c) => c.type === "cryptographic-asset" && /^(ECDSA|ECDH|Ed25519|RSA|FROST|VOPRF|X-Wing)/.test(c.name)).map((c) => c.name);
    expect(classical.length).toBeGreaterThanOrEqual(10);
    const rows = section("### Per algorithm: the dates").split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Algorithm"));
    for (const name of classical) {
      const row = rows.find((r) => r.split(" | ")[0]!.slice(2).trim() === name);
      expect(row, name).toBeDefined();
      expect(row, name).toMatch(/\d{4}-\d{2}-\d{2}|kept as a hybrid/);
    }
  });

  it("every publication watched is dated, and names NIST IR 8547 and CNSA 2.0", () => {
    const rows = section("### Publications watched").split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Publication"));
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const r of rows) expect(r).toMatch(/\| \d{4}-\d{2}-\d{2} \|$/);
    expect(rows.join("\n")).toMatch(/NIST IR 8547/);
    expect(rows.join("\n")).toMatch(/CNSA 2\.0/);
  });
});
