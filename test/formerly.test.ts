// Metal renamed itself Alta (14 Nov 2026; its team in the hackathon's Slack). The site says Alta; each page's first
// mention reads "Alta (formerly Metal)"; /alta serves the same page as /metal, which keeps working; the hackathon's own
// "Metal Award" keeps its name; run records keep the name they were written with; no Alta logo is shown.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALTA_FIRST, formerlyMetal } from "../src/ui/formerly.js";
import { buildPages } from "../src/relay/assets.js";
import { BUILT_WITH, LEFT_OUT } from "../src/visuals/logos.js";

const pages = buildPages() as unknown as Record<string, unknown>;
const html = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "page" in v ? String((v as { page: unknown }).page) : "");
// What a reader sees: no scripts, styles, drawings or menus (an SVG tooltip or a filter is not where the first mention goes).
const visible = (h: string) => h.replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<svg\b[^>]*>[\s\S]*?<\/svg\b[^>]*>/gi, " ").replace(/<nav\b[^>]*>[\s\S]*?<\/nav\b[^>]*>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

describe("formerlyMetal", () => {
  it("writes the first visible Alta in <main> once, skips code, drawings and the nav, and is idempotent", () => {
    const page = '<nav>Alta</nav><main><svg><text>Alta</text></svg><code>Alta</code><p>Paid on Alta; Alta again.</p></main><footer>Alta</footer>';
    const out = formerlyMetal(page);
    expect(out).toBe('<nav>Alta</nav><main><svg><text>Alta</text></svg><code>Alta</code><p>Paid on Alta (formerly Metal); Alta again.</p></main><footer>Alta</footer>');
    expect(formerlyMetal(out)).toBe(out);
    expect(formerlyMetal("<main><p>No partner here.</p></main>")).toBe("<main><p>No partner here.</p></main>");
  });

  it("on a page in Dutch it writes the Dutch words, and adds nothing when the page says them itself (24 Dec 2026)", () => {
    const nl = (main: string) => `<!doctype html>\n<html lang="nl">\n<main>${main}</main><footer>Alta</footer>`;
    expect(formerlyMetal(nl("<p>Alta-testnet (voorheen Metal), daarna Alta.</p>"))).toBe(nl("<p>Alta-testnet (voorheen Metal), daarna Alta.</p>"));
    const out = formerlyMetal(nl("<p>Betaald via Alta; weer Alta.</p>"));
    expect(out).toBe(nl("<p>Betaald via Alta (voorheen Metal); weer Alta.</p>"));
    expect(formerlyMetal(out)).toBe(out);
  });

  it("finds a script's end where it is, also after letters whose small form is longer", () => {
    // Review of 22 Dec 2026, finding 44, next door: "İ" is one character, its small letter two.
    expect(formerlyMetal(`<main><p>${"İ".repeat(20)}</p><script>x()</script><p>Alta</p><p>Alta</p></main>`)).toBe(`<main><p>${"İ".repeat(20)}</p><script>x()</script><p>Alta (formerly Metal)</p><p>Alta</p></main>`);
  });
});

describe("the site after the rename", () => {
  const served = Object.entries(pages).map(([k, v]) => [k, html(v)] as const).filter(([, h]) => /<main\b/.test(h));

  it("says Alta, never Metal, in what a visitor reads on the pages built from code (records quoted as recorded aside)", () => {
    // (/runs is left out here: its rows quote the runs' own records, which keep the name Metal had.)
    for (const k of ["home", "proof", "metal", "security", "claude", "docs", "airwallex"]) {
      const h = html(pages[k]);
      // Partner scan, 14 Nov: the record's own labels ("Metal earnings…", "settled by Metal's facilitator") now show as Alta.
      const main = visible(/<main[\s\S]*<\/main>/.exec(h)![0]).replace(ALTA_FIRST, "")
        // Claude's own words in the main run's record, on /claude, quoted as it wrote them, with the note that says so.
        .replace("so Metal refused the last purchase", "").replace(/ \(quoted from \d+ \w+; Metal is now Alta\)/g, "");
      expect({ k, metal: main.match(/\bMetal\b(?! Award)/g) ?? [] }).toEqual({ k, metal: [] });
    }
  });

  it("names Alta (formerly Metal) once per page, the first time, on every page that names Alta", () => {
    for (const [k, h] of served) {
      // A name on a logo tile is a mark, not a mention: the first mention is the first one in the text.
      const main = /<main[\s\S]*<\/main>/.exec(h)![0].replace(/<span class="(?:logo tname|tile tname[^"]*)">Alta<\/span>/g, "");
      // /try names Alta only on its rail tile, which the first mention skips (a fixed-size label).
      if (k === "try" || !/\bAlta\b/.test(visible(main))) continue;
      const v = visible(main), dutch = /<html lang="nl"/.test(h);
      // A page in Dutch says it in Dutch, also beside a longer name ("Alta-testnet (voorheen Metal)"), and never in English.
      const said = dutch ? [...v.matchAll(/\bAlta(?:-testnet)? \(voorheen Metal\)/g)] : [...v.matchAll(/Alta \(formerly Metal\)/g)];
      expect({ k, n: said.length }).toEqual({ k, n: 1 });
      // (In Dutch the award's own name, "Alta Award", may stand before it: a name, not a mention.)
      expect({ k, first: said[0]!.index! <= v.search(dutch ? /\bAlta\b(?! Award)/ : /\bAlta\b/) }).toEqual({ k, first: true });
      if (dutch) expect({ k, english: v.includes(ALTA_FIRST) }).toEqual({ k, english: false });
    }
  });

  // Review, 21 Nov: a page whose <main> never names Alta names it first in its footer, so the first mention is there.
  it("names Alta (formerly Metal) in the footer of a page whose main never names Alta (/visa, /verify, /watch, /airwallex/calls, the 404, /demo)", () => {
    expect(formerlyMetal("<nav>Alta</nav><main><p>Visa.</p></main><footer><p>Built on Alta: 86</p></footer></body>")).toBe("<nav>Alta</nav><main><p>Visa.</p></main><footer><p>Built on Alta (formerly Metal): 86</p></footer></body>");
    for (const k of ["visa", "verify", "watch", "awxCalls", "notFound", "demo"]) {
      const h = html(pages[k]);
      const main = /<main[\s\S]*<\/main>/.exec(h)![0];
      const rest = visible(h.slice(h.indexOf("</main>")));
      if (/\bAlta\b/.test(visible(main)) || !/\bAlta\b/.test(rest)) continue;
      expect({ k, first: rest.indexOf(ALTA_FIRST) === rest.search(/\bAlta\b/) && rest.includes(ALTA_FIRST) }).toEqual({ k, first: true });
    }
  });

  it("serves the page at /alta, and /metal answers 301 to it, on the Worker and on the judge's server; the page's list of pages says Alta", () => {
    expect(read("worker/src/core.ts")).toContain('if (path === "/alta") return page(pages.metal, pages.csp.metal);');
    expect((pages as { moved: Record<string, string> }).moved["/metal"]).toBe("/alta");
    expect(read("src/cli/judge.ts")).toContain('app.get("/alta", page(METAL_CSP, () => METAL_PAGE));');
    expect(read("src/servers/dashboard.ts")).toContain('app.get("/metal", (_req, res) => { res.redirect(301, "/alta"); });');
    // 21 Dec 2026: the header names four places; the partners are in the footer's "All pages".
    expect(/<footer[\s\S]*<\/footer>/.exec(html(pages.home))![0]).toMatch(/>Alta</);
  });

  it("keeps the hackathon's own name for the award, and Metal's old mark is shown nowhere", () => {
    expect(read("docs/submission/README.md")).toContain("entered for the Metal Award and the Visa Award");
    for (const [k, h] of served) expect({ k, mark: h.includes("logo-metal.svg") }).toEqual({ k, mark: false });
    expect(BUILT_WITH.map((l) => l.name)).not.toContain("Metal");
    expect(BUILT_WITH.find((l) => l.name === "Alta")?.file).toBe("src/ui/logos/alta.svg");
    expect(LEFT_OUT.map((l) => l.name)).not.toContain("Alta (formerly Metal)");
    expect(read("docs/evidence/logo-permissions.md")).toContain("Alta logo shown with the Alta team's OK in the Airwallex hackathon Slack, 14 Nov 2026");
  });

  it("leaves the run records as they were written", () => {
    expect(read("docs/runs/2026-11-03-main-run-metal-transactions.md")).toMatch(/^# The main run's \d+ Metal transactions/);
  });
});
