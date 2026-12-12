// Exploitation-informed advisories (P17-009, P20-017; src/sentinel/sensors/advisories.ts, scripts/threat-intel.ts):
// CISA KEV and FIRST EPSS, handed over as files, rank the OSV findings. Breaks if an advisory in KEV is not critical
// whatever its CVSS, if a likely-exploited one (EPSS at or above 10%) stays medium, if the order is not KEV, then EPSS,
// then severity, or if a feed that does not parse is used instead of refused. Fixtures only: no network.
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { advisoriesSensor, EPSS_HIGH, readIntel } from "../src/sentinel/sensors/advisories.js";
import { cvesOf, epssUrls } from "../scripts/threat-intel.js";

const FIX = "test/fixtures/sentinel";
const vex = resolve(`${FIX}/vex.json`);

describe("threat intelligence ranks the advisories", () => {
  it("KEV makes an advisory critical and first; EPSS at or above 10% makes it at least high and next", () => {
    const s = advisoriesSensor(resolve("."), resolve(`${FIX}/osv-cves.json`), vex, { kev: resolve(`${FIX}/kev.json`), epss: resolve(`${FIX}/epss.json`) });
    expect(s.findings.map((f) => [f.subject, f.severity])).toEqual([
      ["low-but-exploited-fixture@1.0.0", "critical"],
      ["medium-likely-fixture@3.0.0", "high"],
      ["medium-unlikely-fixture@4.0.0", "medium"],
      ["critical-unexploited-fixture@2.0.0", "critical"],
    ]);
    expect(s.findings[0]!.title).toMatch(/^Known exploited: /);
    expect(s.findings[0]!.evidence.join(" ")).toMatch(/CVE-2099-0001 is in CISA's Known Exploited Vulnerabilities catalogue \(added 2099-01-01\), used in ransomware campaigns/);
    expect(s.findings[1]!.evidence.join(" ")).toMatch(/EPSS CVE-2099-0003 0\.4500/);
    expect(s.facts).toMatchObject({ known_exploited: 1, epss_max: 0.45 });
    expect(EPSS_HIGH).toBe(0.1);
  });

  it("without the feeds, CVSS alone, in the file's order within a severity (as before)", () => {
    const s = advisoriesSensor(resolve("."), resolve(`${FIX}/osv-cves.json`), vex);
    expect(s.findings.map((f) => f.severity)).toEqual(["critical", "medium", "medium", "low"]);
    expect(s.facts).not.toHaveProperty("known_exploited");
  });

  it("refuses a feed that is not one; reads EPSS only as a probability", () => {
    expect(() => readIntel(resolve(`${FIX}/osv-cves.json`), null)).toThrow();
    expect(() => readIntel(null, resolve(`${FIX}/kev.json`))).toThrow();
    expect(readIntel(null, resolve(`${FIX}/epss.json`)).epss.get("CVE-2099-0003")).toBe(0.45);
  });

  it("the fetch script asks for the CVEs the OSV output names, 100 a request, and nothing else", () => {
    expect(cvesOf(readFileSync(`${FIX}/osv-cves.json`, "utf8"))).toEqual(["CVE-2099-0001", "CVE-2099-0002", "CVE-2099-0003", "CVE-2099-0004"]);
    expect(cvesOf(readFileSync(`${FIX}/osv.json`, "utf8"))).toEqual([]);
    const many = Array.from({ length: 201 }, (_, i) => `CVE-2099-${String(i + 1).padStart(4, "0")}`);
    const urls = epssUrls(many);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toMatch(/^https:\/\/api\.first\.org\/data\/v1\/epss\?cve=CVE-2099-0001,/);
    expect(urls[2]).toBe("https://api.first.org/data/v1/epss?cve=CVE-2099-0201");
  });
});
