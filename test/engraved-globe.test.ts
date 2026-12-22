// Home's globe (src/ui/engravedGlobe.ts, 21 Dec 2026): it shows the countries the money path has a payment rule for,
// each paid as the code would, and nothing it would have to take back.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chooseRoute, payoutCountries, type BankDetails } from "../src/payouts/routes.js";
import { LOGOS } from "../src/servers/dashboard.js";
import { ASSET_VERSIONS } from "../src/ui/assetVersions.js";
import { GLOBE_STILLS, GLOBE_TOUR, LAND_FILE, globeHtml, globeJs, globePlaces, howPaid } from "../src/ui/engravedGlobe.js";

const rules = payoutCountries(), places = globePlaces();

describe("the globe's countries are the money path's, both ways", () => {
  it("has a point for every country with a rule, and no other", () => {
    expect(places.map((p) => p.code).sort()).toEqual(rules.map((r) => r.country).sort());
    expect(new Set(places.map((p) => p.name)).size).toBe(rules.length);
    expect(places[0]!.code).toBe("NL");
  });
  it("fails the build when either side has one the other lacks", () => {
    expect(() => globePlaces([...rules, { country: "JP", currency: "JPY", method: "SWIFT", clearing: null }])).toThrow("no point for JP");
    expect(() => globePlaces(rules.filter((r) => r.country !== "US"))).toThrow("no payment rule for US");
    expect(() => howPaid({ country: "JP", currency: "JPY", method: "SWIFT", clearing: null })).toThrow("no words");
    expect(() => howPaid({ country: "NL", currency: "EUR", method: "LOCAL", clearing: "NEW" })).toThrow("no words");
  });
  it("says each is paid as chooseRoute would pay it", () => {
    for (const r of rules) {
      const by: Partial<BankDetails> = r.country === "US" ? { routingType: "aba", routingValue: "021000021" } : r.country === "GB" ? { routingType: "sort_code", routingValue: "200000" } : r.country === "CN" ? { routingType: "cnaps", routingValue: "102100099996" } : {};
      const got = chooseRoute({ country: r.country, currency: r.currency, accountName: "Example", ...(r.currency === "EUR" || r.country === "TR" ? { iban: `${r.country}00` } : { accountNumber: "12345678" }), ...(r.method === "SWIFT" ? { swift: "EXAMPLE1" } : {}), ...by } as BankDetails);
      expect(got.ok, r.country).toBe(true); if (got.ok) expect([got.route.method, got.route.currency], r.country).toEqual([r.method, r.currency]);
    }
  });
});

describe("the section says what is true", () => {
  const html = globeHtml(), text = html.replace(/<[^>]+>/g, " ");
  it("counts the countries by code, names each in the list, and says it is test money", () => {
    expect(html).toContain(`${rules.length} countries.`); expect(text).toContain("So far with test money only.");
    const list = html.slice(html.indexOf("<details")); for (const p of places) expect(list).toContain(p.name);
  });
  it("claims no customers, coverage or payments made", () => { expect(text).not.toMatch(/\bwe pay\b|paid in|customers|coverage|worldwide|live in/i); });
  it("the light visits each stop once, and only places that are on the globe", () => {
    expect(new Set(GLOBE_TOUR).size).toBe(GLOBE_TOUR.length); for (const c of GLOBE_TOUR) expect(places.some((p) => p.code === c)).toBe(true);
  });
});

describe("what it loads", () => {
  it("is this site's own, and only when the section comes near", () => {
    const js = globeJs(); expect(js.match(/\bfetch\(/g)).toHaveLength(1); expect(js).toContain("IntersectionObserver"); expect(js).not.toMatch(/https?:/);
  });
  it("each file is served under the version of its own bytes, and the pictures are light", () => {
    for (const name of [LAND_FILE, ...Object.values(GLOBE_STILLS)]) {
      const body = LOGOS[name]!.body; expect(createHash("sha256").update(body).digest("hex").slice(0, 12)).toBe(ASSET_VERSIONS[name as keyof typeof ASSET_VERSIONS]);
      if (name.endsWith(".webp")) expect(body.length).toBeLessThan(200_000);
    }
  });
});
