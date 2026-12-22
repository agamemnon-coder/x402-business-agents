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

// Review of 22 Dec 2026, finding 35: a browser with WebGL2 but no conic gradient (Safari before 16.1) threw in the first
// frame that drew the seal, and the globe stood still with its button still saying it moved.
describe("in a browser that cannot draw all of it", () => {
  /** The script over a page of stand-ins: `ctx` is the 2D context's own methods; frames run by hand. */
  async function run(ctx: Record<string, unknown>) {
    const node = () => ({ hidden: false, style: {} as Record<string, string>, clientWidth: 800, clientHeight: 600, width: 0, height: 0, firstChild: { textContent: "" }, lastChild: { textContent: "" }, textContent: "", addEventListener: () => {}, append: () => {}, remove: () => {}, getAttribute: () => "", setAttribute: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, src: "" });
    const gl = new Proxy({}, { get: (_t, k) => (typeof k === "string" && /^[A-Z_0-9]+$/.test(k) ? 1 : k === "getShaderInfoLog" ? () => "" : () => 1) });
    const canvas2d = new Proxy(ctx, { get: (t, k) => (k in t ? t[k as string] : k === "createConicGradient" ? undefined : () => {}), set: () => true });
    const els: Record<string, ReturnType<typeof node> & { getContext?: () => unknown }> = Object.fromEntries(["g-pic", "g-gl", "g-ov", "g-now", "g-stop"].map((i) => [i, node()]));
    els["g-gl"]!.getContext = () => gl; els["g-ov"]!.getContext = () => canvas2d;
    // The pictures the page holds: one is there while the drawing is set up, and goes when it draws.
    const imgs: { src: string }[] = [], frames: ((at: number) => void)[] = [];
    const doc = { getElementById: (i: string) => els[i], documentElement: { dataset: {} }, createElement: () => { const n = node(); imgs.push(n); n.remove = () => { imgs.splice(imgs.indexOf(n), 1); }; return n; }, addEventListener: () => {}, hidden: false };
    class Seen { constructor(private readonly on: (l: { isIntersecting: boolean }[]) => void) {} observe() { queueMicrotask(() => this.on([{ isIntersecting: true }])); } }
    const row = "k0", land = Array.from({ length: 360 }, () => row).join("|");
    new Function("document", "IntersectionObserver", "MutationObserver", "matchMedia", "navigator", "devicePixelRatio", "fetch", "requestAnimationFrame", "cancelAnimationFrame", "addEventListener", globeJs())(
      doc, Seen, class { observe() {} }, () => ({ matches: false, addEventListener: () => {} }), {}, 1, async () => ({ ok: true, text: async () => land }), (f: (at: number) => void) => frames.push(f), () => {}, () => {});
    await new Promise((r) => setTimeout(r, 20));
    // First the empty frames that measure the screen (src/ui/frameJudge.ts), then the drawing's own.
    for (let i = 0; i < 14 && frames.length; i++) frames.shift()!(1 + i * 17);
    for (let i = 0; i < 100 && !frames.length; i++) await new Promise((r) => setTimeout(r, 20));
    let ran = 0;
    for (let at = 1000; ran < 400 && frames.length; ran++, at += 17) frames.shift()!(at);
    return { els, imgs, ran };
  }

  it("without a conic gradient it keeps moving, the seal in one ink", async () => {
    const inks: unknown[] = [];
    const { els, imgs, ran } = await run({ stroke: () => inks.push(1) });
    expect(ran).toBe(400); // more than one whole step of 3.4 s: the seal was drawn
    expect(inks.length).toBeGreaterThan(400);
    expect(imgs).toHaveLength(0);
    expect(els["g-stop"]!.hidden).toBe(false);
  });

  it("when a frame throws it shows the still picture and takes its button away", async () => {
    const { els, imgs, ran } = await run({ clearRect: () => { throw new TypeError("not a function"); } });
    expect(ran).toBe(1);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.src).toMatch(/\.webp/);
    expect([els["g-stop"]!.hidden, els["g-now"]!.hidden, els["g-gl"]!.hidden]).toEqual([true, true, true]);
  });
});
