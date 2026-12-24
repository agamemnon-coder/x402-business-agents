// What a visitor meets from the outside (24 Dec 2026): faults found by opening every public page, each kept fixed here.
import { describe, expect, it } from "vitest";
import { ANSWER_PATHS } from "../src/redesign/answers.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse, type Pages } from "../worker/src/core.js";

const BASE = "https://purseragent.com";
const pages = buildPages() as unknown as Pages;
const get = async (path: string) => { const res = pageResponse(new Request(`${BASE}${path}`), pages); return res ? { status: res.status, html: await res.text() } : null; };

/** WCAG contrast of two #rrggbb colours. */
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };

describe("the status page", () => {
  it("writes its states in the theme's own colours, readable in light and in dark (WCAG 1.4.3)", async () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec((await get("/status"))!.html)![1]!;
    for (const sel of [".st-chip {", ".st-chip.down {", "li.ck-g.down span {", ".kv dd.bad {"]) {
      const rule = css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
      expect(css, sel).toContain(sel);
      expect(rule, sel).toMatch(/[ ;]color: var\(--(?:muted|bad)\)/);
    }
    // Each theme's --bad on that theme's page (src/ui/siteLook.ts).
    const bad = [...css.matchAll(/--bad:\s*(#[0-9a-f]{6})/g)].map((m) => m[1]!);
    expect(new Set(bad)).toEqual(new Set(["#ff7a52", "#c42f08"]));
    expect(contrast("#c42f08", "#eef3f4")).toBeGreaterThan(4.5);
    expect(contrast("#ff7a52", "#07121d")).toBeGreaterThan(4.5);
  });
});

describe("the Dutch page", () => {
  it("lets a long word break, so it fits a 360 px phone", async () => {
    expect((await get("/nl"))!.html).toMatch(/\.nl-sec h2 \{[^}]*overflow-wrap: anywhere/);
  });
});

describe("the pages below the root", () => {
  it("answer pages link and load from the root: a relative address there is a 404", async () => {
    for (const p of ANSWER_PATHS) {
      const { html } = (await get(p))!;
      const relative = [...html.matchAll(/\b(?:href|src)="(?!https?:|\/|#|mailto:|data:)([^"]*)"/g)].map((m) => m[1]);
      expect(relative, p).toEqual([]);
      expect(html, p).not.toMatch(/url\(assets\//);
      expect(html, p).toContain('href="/business"');
    }
  });
});

describe("what the browser fetches and reads out", () => {
  it("a rail's picture is lazy in both themes, so the hidden theme's picture is never fetched", async () => {
    for (const p of ["/airwallex", "/alta", "/visa"]) {
      const imgs = (await get(p))!.html.match(/<img class="rs-(?:light|dark)"[^>]*>/g) ?? [];
      expect(imgs.length, p).toBeGreaterThanOrEqual(2);
      for (const i of imgs) expect(i, p).toContain('loading="lazy"');
      expect(imgs[0], p).toContain('fetchpriority="high"');
    }
  });

  it("a part that scrolls sideways can be reached with the keyboard (WCAG 2.1.1)", async () => {
    expect((await get("/pilot-scope"))!.html).toMatch(/<pre id="ps-out" tabindex="0" role="region" aria-label="[^"]+"/);
    expect((await get("/watch"))!.html).toMatch(/<ul class="labels" tabindex="0" aria-label="[^"]+"/);
  });

  it("no address on /pilot-scope has a double slash in its path", async () => {
    expect((await get("/pilot-scope"))!.html).not.toMatch(/href="https:\/\/[^"]*[^:]\/\//);
  });

  it("every column of an answer's table has a name", async () => {
    for (const p of ANSWER_PATHS) expect((await get(p))!.html, p).not.toMatch(/<th[^>]*>\s*<\/th>/);
  });
});
