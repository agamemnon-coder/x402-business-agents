// What a visitor meets from the outside (24 Dec 2026): faults found by opening every public page, each kept fixed here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { presentExtra } from "../cloud/src/try/presentMode.js";
import { ANSWER_PATHS } from "../src/redesign/answers.js";
import { legalDocPage } from "../src/redesign/legal.js";
import { buildPages } from "../src/relay/assets.js";
import { TRY_PAGE_OFFLINE } from "../src/servers/dashboard.js";
import { WORLD_CHANGES } from "../src/try/world.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { pageResponse, type Pages } from "../worker/src/core.js";

const tryPageSource = readFileSync("cloud/src/tryPage.ts", "utf8");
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

describe("the keyboard, the screen reader and small screens", () => {
  const page = async (p: string) => (await get(p))!.html;
  it("focus shows on the pilot order form, the proof file picker and the sample invoice (WCAG 2.4.7)", async () => {
    const scope = await page("/pilot-scope");
    expect(scope).toMatch(/\.ps input:focus-visible,\.ps select:focus-visible,\.ps textarea:focus-visible\{outline: 3px/);
    expect(scope).not.toMatch(/\.ps input:focus[^{]*\{[^}]*outline: none/);
    expect(await page("/verify")).toContain(".pick label:has(+ input:focus-visible) { outline: 3px");
    expect(await page("/business")).toContain(".pr-drop:has(input:focus-visible) .pr-dz { outline: 3px");
    expect(await page("/proof")).toContain(".proofp :is(a, button, summary, input) { scroll-margin-top: 130px; }");
  });
  it("a wrong field's red border is as exact as the plain one, so it wins (WCAG 3.3.1)", async () => {
    const html = await page("/business"), plain = '.bzf-g input:not([type="hidden"]):not([type="checkbox"]):not([type="file"])';
    expect(html).toContain(`${plain}:user-invalid { border-color: var(--warn); }`);
    expect(html.indexOf(`${plain}:user-invalid`)).toBeGreaterThan(html.indexOf(`${plain}, .bzf-g textarea {`));
  });
  it("the pilot form is a named dialog, and the received screen takes the focus", async () => {
    const html = await page("/business");
    expect(html).toContain('id="pilot" popover role="dialog" aria-labelledby="bzf-h"');
    expect(html).toContain('<h2 id="bzf-h">');
    expect(html).toContain("fh.tabIndex = -1; fh.focus();");
  });
  it("the annex preview is not read out again on every key, and its row is one column on a phone", async () => {
    const html = await page("/pilot-scope");
    expect(/<pre id="ps-out"[^>]*>/.exec(html)![0]).not.toContain("aria-live");
    expect(html).toContain("@media (max-width:520px){.ps .ps-row{grid-template-columns: minmax(0,1fr);}}");
  });
  it("a button keeps an edge in the high contrast of the system", async () => {
    expect(await page("/home")).toContain("@media (forced-colors: active) { .btn { border: 1px solid ButtonText; } }");
  });
  it("the demo's steps have a name and say which one is on", () => {
    const { script } = presentExtra("public");
    expect(script).toContain("stages.setAttribute('aria-label','The steps of a payment')");
    expect(script).toContain("li.setAttribute('aria-current','step')");
  });
});

describe("what a page says", () => {
  it("an answer's late font never moves the text under the reader", async () => {
    for (const p of ANSWER_PATHS) { const { html } = (await get(p))!; expect(html, p).toContain("font-display: optional"); expect(html, p).not.toContain("font-display: swap"); }
  });
  it("a Dutch legal page has its badge and its date in Dutch", () => {
    const nl = legalDocPage("voorwaarden");
    expect(nl).toContain("Alleen testgeld</");
    expect(nl).not.toContain("Test money only</");
    expect(nl).not.toMatch(/Datum <b>[^<]*(?:January|February|March|May|June|July|August|October|December)/);
    expect(legalDocPage("terms")).toContain("Test money only</");
  });
  it("the structured data promises post-quantum only beside the passkey", async () => {
    for (const p of ["/home", "/security", "/business"]) expect((await get(p))!.html, p).not.toContain("checks. Post-quantum signatures.");
  });
});

describe("the portal", () => {
  const portal = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
  it("the red buttons' words win from every refused colour, so 'Stop all payments' can be read", () => {
    const refused = portal.indexOf("{ color: var(--refused) !important; }");
    expect(refused).toBeGreaterThan(0);
    expect(portal).toContain(":root:root:root:root body .btn.danger.solid { color: var(--surface) !important; }");
  });
  it("the beta row's title is one element, never '[object HTMLSpanElement]'", () => {
    expect(portal).toContain("settingsRow(el('span','',[NL?'Onderhandelagent ':'Negotiation agent ',el('span','wl-beta',wl('beta'))])");
  });
  it("on a phone the people, the agents and a page's buttons stay inside the page", () => {
    expect(portal).toContain("#view table.ppl td:nth-child(3) { grid-column: 1 / -1; }");
    expect(portal).toContain(".head .tools { min-width: 0; max-width: 100%; }");
    expect(portal).toContain(".rg-table tr { display: grid; grid-template-columns: auto minmax(0, 1fr) auto;");
  });
  it("every scope has its word in both languages", () => {
    for (const k of ["cs.scope.approve", "cs.scope.admin"] as const) for (const l of ["en", "nl"] as const) expect(MESSAGES[l][k], `${l} ${k}`).toBeTruthy();
    expect(MESSAGES.nl["cs.scope.approve"]).toBe("goedkeuren");
  });
});

describe("the recorded runs (?recorded, ?autonomy)", () => {
  const html = readFileSync("src/dashboard/page.html", "utf8"), light = html.slice(0, html.indexOf("prefers-color-scheme: dark"));
  const v = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(light)![1]!;
  it("light: links, labels and the state of a card are readable on what they stand on (WCAG 1.4.3)", () => {
    for (const [ink, on] of [["accent", "accent-soft"], ["accent-ink", "accent"], ["ok", "ok-soft"]] as const) expect(contrast(v(ink), v(on)), `${ink} on ${on}`).toBeGreaterThan(4.5);
  });
  it("what scrolls inside the page takes the keyboard's focus and has a name (WCAG 2.1.1)", () => {
    for (const id of ["cards", "budgets"]) expect(html).toMatch(new RegExp(`id="${id}" aria-label="[^"]+" tabindex="0"`));
    expect(html).toMatch(/log\.tabIndex = 0; log\.setAttribute\("aria-label"/);
  });
});

describe("the full demo from /for-agents", () => {
  it("keeps #agents in the address until its start has read it, and still drops a token at once", () => {
    expect(tryPageSource).toContain("if(location.hash&&location.hash!=='#agents')history.replaceState(null,'',location.pathname+location.search)");
  });
});

describe("/tasks", () => {
  it("has its example buttons in the page, so nothing jumps when the script starts, and no script adds them again", () => {
    const list = (id: string) => [...new RegExp(`id="${id}"[^>]*>(.*?)</div>`).exec(TRY_PAGE_OFFLINE)![1]!.matchAll(/<button type="button"[^>]*>([^<]+)</g)].map((m) => m[1]!);
    expect(list("examples")).toHaveLength(8);
    expect(list("worlds")).toHaveLength(WORLD_CHANGES.length);
    expect(TRY_PAGE_OFFLINE).not.toMatch(/ex\.appendChild|worlds\.appendChild|__TRY_/);
  });
});
