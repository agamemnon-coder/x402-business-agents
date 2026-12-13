// Purser Cloud's console, cleaner (12 Dec 2026; cloud/src/consoleClean.ts, the Overview's passports and post-quantum
// figures in cloud/src/consoleOverviewPlus.ts ovTrust). The owner: thin type, movement, Purser's own colours only (navy,
// light blue; never green or a new hue), far less text, and the new passports and PQC on the Overview, with no figure
// that the routes do not answer.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CLEAN_CSS, CLEAN_JS } from "../cloud/src/consoleClean.js";
import { OVERVIEW_PLUS_JS } from "../cloud/src/consoleOverviewPlus.js";
import { consolePage } from "../cloud/src/console.js";
import { MESSAGES } from "../src/ui/i18n.js";

/** A colour's hue in degrees and its saturation (0 to 1), from #rgb or #rrggbb. */
function hueOf(hex: string): { h: number; s: number } {
  const x = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s };
}

describe("the look: Purser's colours only", () => {
  // 13 Dec 2026 (Max: "green when positive, in the black; red when negative, in debt"): green is allowed for money's
  // gain and loss only, in the layer's one MONEY-TONES block (inflow, a rise, a surplus); anywhere else it stays out.
  const MONEY = /MONEY-TONES-START \*\/([\s\S]*?)\/\* MONEY-TONES-END/.exec(CLEAN_CSS)?.[1] ?? "";
  // 13 Dec 2026, later (Max: orange for "built, not live": simulated, sandbox only, not run here, staged): in its own
  // BUILT-NOT-LIVE block, on those states' selectors only.
  const BUILT = /BUILT-NOT-LIVE-START \*\/([\s\S]*?)\/\* BUILT-NOT-LIVE-END/.exec(CLEAN_CSS)?.[1] ?? "";
  const REST = CLEAN_CSS.replace(MONEY, "").replace(BUILT, "");
  it("orange only for built-not-live states, in its own block", () => {
    expect(BUILT).toContain("--built: #f5a524;");
    expect([...BUILT.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)].map((m) => m[0]).filter((h) => h.toLowerCase() !== "#ffffff")).toEqual(["#f5a524"]);
    for (const rule of BUILT.split("}").filter((r) => r.includes("var(--built"))) {
      const sel = rule.split("{")[0]!.trim();
      if (sel === ".signed-in") continue;
      expect(sel, sel).toMatch(/rg-chip\.off|dk-hon|\.aw\.(demo|created|pending)|demo-ribbon|sandboxbar|data-tab=(shadow|sandbox)/);
    }
    expect(REST).not.toContain("--built");
  });
  it("green only for money's gain, in its own block, on money figures and charts", () => {
    expect(MONEY).toContain("--gain: #34d399;");
    expect([...MONEY.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)].map((m) => m[0])).toEqual(["#34d399"]);
    for (const rule of MONEY.split("}").filter((r) => r.includes("var(--gain)") && !r.includes("--gain-soft:"))) {
      const sel = rule.split("{")[0]!;
      expect(sel, sel).toMatch(/\.amt\.in|\.ovk-s\.pos|\.kpi\.pos/);
    }
    expect(REST).not.toContain("--gain");
  });
  it("every colour the layer names is a blue of Purser's or a grey: no green, no new hue", () => {
    const hexes = [...REST.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)].map((m) => m[0]);
    expect(hexes.length).toBeGreaterThan(10);
    for (const hex of hexes) {
      const { h, s } = hueOf(hex);
      expect(s < 0.2 || (h >= 195 && h <= 245), `${hex}: hue ${h.toFixed(0)}, saturation ${s.toFixed(2)}`).toBe(true);
    }
  });
  it("is the last word in the console's one stylesheet, under the page's nonce", () => {
    const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    const style = /<style nonce="n0nce">([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(style.endsWith(CLEAN_CSS)).toBe(true);
    expect(html).toContain(CLEAN_JS.trim().split("\n")[1]!);
  });
  it("thin type: headings and figures in a light weight", () => {
    expect(CLEAN_CSS).toContain(".signed-in #view h1 { font-weight: 300 !important;");
    expect(CLEAN_CSS).toMatch(/\.ovk-v, \.vx-v, [^)]*\) \{ font-weight: 300 !important; font-variant-numeric: tabular-nums;/);
  });
});

describe("motion that stops under reduced motion", () => {
  it("the fade and the cards' turn are only without prefers-reduced-motion; with it, none", () => {
    const calm = CLEAN_CSS.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(calm).toBeGreaterThan(0);
    expect(CLEAN_CSS.indexOf("@keyframes clIn")).toBeGreaterThan(calm);
    expect(CLEAN_CSS.match(/animation: clIn/g)).toHaveLength(1);
    expect(CLEAN_CSS).toContain("@media (prefers-reduced-motion: reduce) { #view.cl-in { animation: none; }");
  });
  it("a figure counts up once, never under reduced motion, and a screen reader gets the final figure", () => {
    expect(CLEAN_JS).toContain("if(CL_SEEN.has(fin))return;CL_SEEN.add(fin);if(CL_CALM())return;");
    expect(CLEAN_JS).toContain("const vh=el('span','cl-vh',fin);node.setAttribute('aria-hidden','true');");
    expect(CLEAN_JS).toContain("node.textContent=fin;node.removeAttribute('aria-hidden');vh.remove();");
  });
  it("reads and sends nothing, and sets no style attribute (the console's strict CSP)", () => {
    expect(CLEAN_JS).not.toMatch(/\bapi\(|fetch\(|\.style\b|setAttribute\('style'|innerHTML/);
  });
  it("parses a figure in either language's format, and leaves what is not one figure alone", () => {
    const parse = runInNewContext(`${/function clParse\(s\)\{[\s\S]*?\n(?=function clCount)/.exec(CLEAN_JS)![0]};clParse`) as (s: string) => { pre: string; post: string; v: number; dec: number } | null;
    expect(JSON.parse(JSON.stringify(parse("EUR 49,881.33")))).toEqual({ pre: "EUR ", post: "", v: 4988133, dec: 2 });
    expect(JSON.parse(JSON.stringify(parse("EUR 49.881,33")))).toEqual({ pre: "EUR ", post: "", v: 4988133, dec: 2 });
    expect(JSON.parse(JSON.stringify(parse("1,190")))).toEqual({ pre: "", post: "", v: 1190, dec: 0 });
    expect(parse("0 of 8 hybrid")).toBeNull();
    expect(parse("—")).toBeNull();
  });
});

describe("the Overview's passports and post-quantum figures", () => {
  // 13 Dec 2026: two tiles in the key figures' one grid (no row of their own): ovTrust answers the tiles it has.
  const src = /\nfunction ovTrust\(PS,AK,PQ,now\)\{[\s\S]*?\n {2}return tiles\}\n/.exec(OVERVIEW_PLUS_JS)![0];
  type Tile = { label: string; value: string; sub: string; href: string; hot?: boolean };
  const run = (PS: unknown, AK: unknown, PQ: unknown, now = Date.parse("2026-12-12T12:00:00Z")) => {
    const kids = runInNewContext(`${src};ovTrust(PS,AK,PQ,now)`, {
      PS, AK, PQ, now, Date,
      t: (k: string, v?: Record<string, unknown>) => (v ? `${k} ${JSON.stringify(v)}` : k),
      ovKpi: (o: Tile) => o,
    }) as Tile[];
    return kids.length ? { kids } : null;
  };

  it("reads the three routes and opens their pages; nothing on it approves or pays", () => {
    expect(OVERVIEW_PLUS_JS).toContain("soft('/v1/agents/passports'),soft('/v1/agents/asks'),soft('/v1/pq')");
    expect(src).toContain("href:'#/passports'");
    expect(src).toContain("href:'#/pq'");
    expect(src).not.toMatch(/btn\(|button|method:|\/approve|\/pay/);
  });

  it("counts the passports in force (not revoked, still valid) and the asks that wait for a Face ID", () => {
    const PS = { passports: [
      { passport_id: "a", revoked_at: null, mandate: { valid_until: "2027-01-01T00:00:00Z" } },
      { passport_id: "b", revoked_at: "2026-12-01T00:00:00Z", mandate: { valid_until: "2027-01-01T00:00:00Z" } },
      { passport_id: "c", revoked_at: null, mandate: { valid_until: "2026-12-01T00:00:00Z" } },
    ] };
    const AK = { asks: [{ status: "waiting" }, { status: "first_approved" }, { status: "approved" }, { status: "rejected" }] };
    const PQ = { counts: { hybrid: 5, partial: 2, classical: 1, off: 0, broken: 0 } };
    const r = run(PS, AK, PQ)!;
    expect(OVERVIEW_PLUS_JS).toContain("...ovTrust(PS,AK,PQ,now)].filter(Boolean)");
    expect(r.kids[0]).toMatchObject({ value: "1", sub: 'cs.ov3.asks_n {"n":2}', href: "#/passports", hot: true });
    expect(r.kids[1]).toMatchObject({ value: 'cs.ov3.pq_v {"h":5,"n":8}', sub: 'cs.ov3.pq_s {"p":2,"c":1}', href: "#/pq" });
  });

  it("a route that does not answer leaves its figure out: nothing is filled in", () => {
    expect(run(null, null, null)).toBeNull();
    const r = run(null, null, { counts: { hybrid: 1, partial: 0, classical: 0, off: 0, broken: 0 } })!;
    expect(r.kids).toHaveLength(1);
    expect(r.kids[0]!.href).toBe("#/pq");
    // Passports without the asks route: the count of passports on record, not an invented number of asks.
    const p = run({ passports: [] }, null, null)!;
    expect(p.kids[0]).toMatchObject({ value: "0", sub: 'cs.ov3.pass_n {"n":0}' });
  });

  it("its words are in both languages", () => {
    for (const k of ["cs.ov3.pass", "cs.ov3.pass_n", "cs.ov3.asks_1", "cs.ov3.asks_n", "cs.ov3.pq", "cs.ov3.pq_v", "cs.ov3.pq_s", "cs.wg.n.figures"] as const) {
      expect(MESSAGES.en[k], k).toBeTruthy();
      expect(MESSAGES.nl[k], k).toBeTruthy();
    }
  });
});
