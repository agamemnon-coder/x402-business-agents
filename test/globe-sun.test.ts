// The globe's day and night (src/ui/globe.ts): the subsolar point and the Sun's height at a place, against known
// moments (equinox, solstices, the equation of time in early November) and places whose day or night is plain.
import { runInNewContext, Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { globeScript, SUBSOLAR_JS, subsolar, sunAltitude } from "../src/ui/globe.js";

const at = (iso: string) => Date.parse(iso);
const AMSTERDAM = [52.37, 4.9] as const, SYDNEY = [-33.87, 151.21] as const, TOKYO = [35.68, 139.69] as const, NEW_YORK = [40.71, -74.01] as const;

describe("the subsolar point", () => {
  it("is on the equator at the equinox and on the tropics at the solstices", () => {
    expect(subsolar(at("2026-03-20T12:00:00Z"))[1]).toBeCloseTo(0, 0);
    expect(subsolar(at("2026-06-21T12:00:00Z"))[1]).toBeCloseTo(23.44, 1);
    expect(subsolar(at("2026-12-21T12:00:00Z"))[1]).toBeCloseTo(-23.43, 1);
  });
  it("stands near Greenwich at 12:00 UTC, less the equation of time (about 16 minutes early in November)", () => {
    const [lon] = subsolar(at("2026-11-03T12:00:00Z"));
    expect(lon).toBeGreaterThan(-5); expect(lon).toBeLessThan(-3);
    expect(Math.abs(subsolar(at("2026-06-21T12:00:00Z"))[0])).toBeLessThan(1);
  });
  it("moves 15 degrees west an hour and stays in -180..180", () => {
    for (const h of [0, 3, 6, 9, 12, 15, 18, 21]) {
      const [lon] = subsolar(at(`2026-11-26T${String(h).padStart(2, "0")}:00:00Z`));
      expect(lon).toBeGreaterThanOrEqual(-180); expect(lon).toBeLessThan(180);
      const want = ((180 - h * 15 + 540) % 360) - 180, d = ((lon - want + 540) % 360) - 180;
      expect(Math.abs(d)).toBeLessThan(4);
    }
  });
});

describe("day and night at a place", () => {
  const day = (p: readonly [number, number], iso: string) => sunAltitude(p[0], p[1], at(iso)) > 0;
  it("Amsterdam is in daylight at 12:00 UTC and in the dark at 00:00 UTC, summer and winter", () => {
    for (const d of ["2026-06-21", "2026-11-26", "2027-01-15"]) { expect(day(AMSTERDAM, `${d}T12:00:00Z`)).toBe(true); expect(day(AMSTERDAM, `${d}T00:00:00Z`)).toBe(false); }
    expect(sunAltitude(...AMSTERDAM, at("2026-11-26T12:00:00Z"))).toBeCloseTo(16.5, 0);
  });
  it("the other side of the world the other way round", () => {
    expect(day(SYDNEY, "2026-11-26T00:00:00Z")).toBe(true); expect(day(SYDNEY, "2026-11-26T12:00:00Z")).toBe(false);
    expect(day(TOKYO, "2026-11-26T03:00:00Z")).toBe(true); expect(day(TOKYO, "2026-11-26T12:00:00Z")).toBe(false);
    expect(day(NEW_YORK, "2026-11-26T17:00:00Z")).toBe(true); expect(day(NEW_YORK, "2026-11-26T05:00:00Z")).toBe(false);
  });
});

describe("the page's script", () => {
  it("embeds the options as literals no text can break out of: a label with </script>, markup or U+2028 stays a string", () => {
    const label = "</script><script>alert(1)</script><!-- & \u2028\u2029 -->";
    const js = globeScript({ selector: "#g</script>", places: [[4.9, 52.37, label, true]], arcLabel: "A/B <b>", live: "#x&y" });
    for (const bad of ["</script", "<script", "<!--", "<b>", "#x&y", "& \\u2028", "\u2028", "\u2029"]) expect(js.includes(bad), bad).toBe(false);
    expect(js).toContain(`PLACES = [[4.9,52.37,${JSON.stringify(label).replace(/[<>/&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)},true]]`);
    expect(() => new Script(js)).not.toThrow();
    // What the script reads back is the label as given, not markup.
    const PLACES = runInNewContext(/PLACES = (\[\[.*?\]\]), ARCL/.exec(js)![1]!) as unknown[][];
    expect(PLACES[0]![2]).toBe(label);
  });
  it("takes its numbers only as finite numbers: anything else builds no script", () => {
    expect(() => globeScript({ selector: "#g", places: [], maxR: Number.NaN })).toThrow(/finite/);
    expect(() => globeScript({ selector: "#g", places: [], lift: "1; alert(1)" as unknown as number })).toThrow(/finite/);
    expect(() => globeScript({ selector: "#g", places: [], dim: Infinity })).toThrow(/finite/);
  });
  it("carries the same computation, written out as plain JavaScript (the same bytes whatever compiles the page)", () => {
    const fn = new Function(`return (${SUBSOLAR_JS});`)() as typeof subsolar;
    for (let ms = Date.parse("2026-01-01T00:00:00Z"); ms < Date.parse("2028-01-01T00:00:00Z"); ms += 7 * 3600_000 + 13 * 60_000) expect(fn(ms)).toEqual(subsolar(ms));
    expect(globeScript({ selector: "canvas", places: [] })).toContain(`var SUN = ${SUBSOLAR_JS},`);
    expect(globeScript({ selector: "canvas", places: [] })).not.toContain("subsolar(ms)");
  });
});

describe("the operations console (Purser OS's Security Center)", () => {
  const PL = [[4.9, 52.37, "This ThinkPad", true], [2.35, 48.86, "N1", false]] as const;
  /** Runs the script on a stand-in canvas whose drawing calls are recorded; frames are run by hand. */
  function run(js: string, orbit: string | null) {
    const calls: string[] = [], texts: string[] = [];
    const ctx: Record<string, unknown> = new Proxy({}, { get: (_t, k) => k === "measureText" ? (s: string) => ({ width: s.length * 6 }) : k === "fillText" ? (s: string) => { texts.push(s); } : k === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : typeof k === "string" && /^(create|get)/.test(k) ? () => ({ addColorStop: () => undefined }) : (...a: unknown[]) => { calls.push(String(k)); void a; }, set: () => true });
    const el = (attrs: Record<string, string | null>) => ({ getContext: () => ctx, getBoundingClientRect: () => ({ width: 900, height: 600, left: 0, top: 0, right: 900, bottom: 600 }), getClientRects: () => [1], getAttribute: (n: string) => attrs[n] ?? null, parentElement: null, width: 0, height: 0 });
    const canvas = el({ "data-live": "[\"up\",\"down\"]", "data-orbit": orbit }), frames: ((t: number) => void)[] = [];
    const doc = { querySelector: () => canvas, querySelectorAll: () => [], createElement: () => el({}), documentElement: { getAttribute: () => "dark" }, addEventListener: () => undefined, hidden: false };
    runInNewContext(js, { document: doc, window: { matchMedia: () => ({ matches: false }), devicePixelRatio: 1 }, matchMedia: () => ({ matches: false, addEventListener: () => undefined }), getComputedStyle: () => ({ getPropertyValue: () => "" }), requestAnimationFrame: (f: (t: number) => void) => { frames.push(f); return 1; }, performance: { now: () => 0 }, addEventListener: () => undefined, Date, Math, JSON });
    for (let t = 16; t < 200 && frames.length; t += 16) frames.shift()!(t);
    return { calls, texts };
  }
  it("is opt-in: without it the script is what it was (no ring, no orbit attribute read)", () => {
    const a = globeScript({ selector: "#g", places: PL, live: "#g" }), b = globeScript({ selector: "#g", places: PL, live: "#g", console: undefined });
    expect(a).toBe(b);
    expect(a).not.toContain("data-orbit");
    const c = globeScript({ selector: "#g", places: PL, live: "#g", console: "#g</script>" });
    expect(c).toContain("data-orbit");
    expect(c).not.toContain("</script");
    expect(() => new Script(c)).not.toThrow();
  });
  it("draws the live connections from the page's read, by scope and service, and the refusals; nothing it was not given", () => {
    const js = globeScript({ selector: "#g", places: PL, live: "#g", console: "#g" });
    const orbit = { ends: [{ k: "192.0.2.44:443", s: "internet", v: "https", e: true, p: "firefox" }, { k: "198.51.100.12:80", s: "internet", v: "http", e: false, p: "old" }], refused: [{ k: "203.0.113.5", n: 27 }], note: "2 endpoints · placed by scope and service, not by location" };
    const r = run(js, JSON.stringify(orbit));
    for (const t of ["192.0.2.44:443", "198.51.100.12:80", "INTERNET · HTTPS  1", "INTERNET · HTTP  1", "203.0.113.5  27", "2 ENDPOINTS · PLACED BY SCOPE AND SERVICE, NOT BY LOCATION", "THIS THINKPAD"]) expect(r.texts, t).toContain(t);
  });
  it("an orbit that is missing or not the JSON it expects draws no endpoint and says so", () => {
    const js = globeScript({ selector: "#g", places: PL, live: "#g", console: "#g" });
    for (const bad of [null, "not json", "{\"ends\":\"x\"}", "{\"ends\":[]}"]) {
      const r = run(js, bad);
      expect(r.texts.filter((t) => /:\d+$/.test(t)), String(bad)).toEqual([]);
      if (bad !== "{\"ends\":[]}") expect(r.texts, String(bad)).toContain("CONNECTIONS NOT READ");
    }
  });
});
