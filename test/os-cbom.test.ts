// P06-044: Purser OS's cryptography bill of materials (docs/security/os-cbom.json, npm run os:cbom) follows the image's
// own configuration: every asset's evidence line is read from its file, a classical asset says why it is still classical
// and what covers it, and the committed record is what the generator writes now.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { osCbom, OS_ASSETS } from "../scripts/os-cbom.js";

describe("Purser OS's CBOM (P06-044)", () => {
  it("is what the image's configuration shows now", () => {
    expect(readFileSync("docs/security/os-cbom.json", "utf8")).toBe(`${JSON.stringify(osCbom(), null, 2)}\n`);
  });

  it("the image's update path is post-quantum twice over; every classical asset says why", () => {
    const c = osCbom();
    expect(c.assets.filter((a) => a.id.startsWith("release-")).map((a) => a.quantum)).toEqual(["pq", "pq"]);
    for (const a of c.assets.filter((x) => x.quantum === "classical")) expect(a.why_classical, a.id).toMatch(/.{40,}/);
    expect(c.summary.assets).toBe(OS_ASSETS.length);
  });

  it("refuses to write a record whose evidence is gone from the image, or a classical asset with no reason", () => {
    const real = OS_ASSETS[0]!;
    expect(() => osCbom([{ ...real, evidence: { file: real.evidence.file, line: /this line is not in the file/ } }])).toThrow(/no longer shows/);
    const classical = OS_ASSETS.find((a) => a.quantum === "classical")!;
    expect(() => osCbom([{ ...classical, why_classical: undefined }])).toThrow(/says why/);
  });
});
