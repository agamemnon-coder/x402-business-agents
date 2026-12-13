// Purser Cloud's landing (cloud/src/signInLook.ts, 13 Dec 2026, Max: "make the cloud landing page cinematic"): the
// silk light, a headline, three choices, a trust row with its proofs and the Overview as a tilted preview whose figures
// are the demo company's own, worked out from the committed guest seed, never typed. Only the look: the sign-in card,
// the passkey, the guest way and the session stay the console's (cloud/src/console.ts signInView).
import { describe, expect, it } from "vitest";
import { LANDING_WORDS, SIGNIN_CSS, SIGNIN_HERO, SIGNIN_JS, money, previewFigures } from "../cloud/src/signInLook.js";
import { DEMO_MONEY_LOOP } from "../cloud/src/guest/moneyLoop.gen.js";
import { SEED_BATCHES } from "../cloud/src/guest/seed.gen.js";
import { DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { SILK_HTML, silkScript } from "../src/ui/silk.js";
import { consolePage } from "../cloud/src/console.js";

describe("the Cloud landing", () => {
  it("shows the demo company's own figures, from the committed seed and money loop", () => {
    const f = previewFigures();
    expect(f.cash).toBe(DEMO_MONEY_LOOP.cash.find((c) => c.currency === "EUR")!.cents);
    const invoices = SEED_BATCHES.flatMap((b) => (Array.isArray(b.invoices) ? (b.invoices as { status: string; total: string }[]) : []));
    const cents = (s: string) => Math.round(Number(s) * 100);
    expect(f.paid.n).toBe(invoices.filter((i) => i.status === "paid").length);
    expect(f.paid.cents).toBe(invoices.filter((i) => i.status === "paid").reduce((n, i) => n + cents(i.total), 0));
    expect(f.wait.n).toBe(invoices.filter((i) => i.status === "waiting_cfo").length);
    for (const v of [money(f.cash, "EUR", "en"), money(f.paid.cents, "EUR", "en"), money(f.wait.cents, "EUR", "en")]) expect(SIGNIN_HERO).toContain(v);
    expect(money(4988133, "EUR", "en")).toBe("EUR 49,881.33");
    expect(money(4988133, "EUR", "nl")).toBe("EUR 49.881,33");
    // Labelled as what it is: the demo company, made-up data, test money.
    expect(SIGNIN_HERO).toContain(LANDING_WORDS.en.p_demo);
    expect(LANDING_WORDS.en.p_demo).toMatch(/made-up data · test money/);
  });

  it("offers three clear choices that use the console's own ways in: the card, the guest route, the pilot's form", () => {
    expect(SIGNIN_HERO).toContain('href="#/sign-in"');
    expect(SIGNIN_HERO).toContain('href="#/guest"');
    expect(SIGNIN_HERO).toContain(`href="${DESIGN_PARTNER_URL}"`);
    // Nothing of its own signs in, makes a session or calls the API.
    expect(SIGNIN_JS).not.toMatch(/fetch\(|\/v1\/|sessionStorage|localStorage|credentials/);
  });

  it("names four facts, each with a link to its proof", () => {
    const links = [...SIGNIN_HERO.matchAll(/<a class="si-pf" href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(4);
    expect(links.join(" ")).toMatch(/\/proof .*docs\/assurance\.md .*docs\/post-quantum\.md .*docs\/zero-trust\.md/);
  });

  it("has every word in Dutch too, and writes no style attribute, handler or markup from data", () => {
    expect(Object.keys(LANDING_WORDS.nl).sort()).toEqual(Object.keys(LANDING_WORDS.en).sort());
    expect(SIGNIN_HERO).not.toMatch(/\sstyle=|\son[a-z]+=|<script/i);
    expect(SIGNIN_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("lights the page with the site's silk, moving only while signed out, and stands still for reduced motion", () => {
    expect(SIGNIN_HERO.startsWith(SILK_HTML)).toBe(true);
    expect(SIGNIN_JS).toContain(silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" }));
    expect(SIGNIN_CSS).toContain(".signed-in canvas.silk { display: none; }");
    expect(SIGNIN_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.signed-out \.sp-tilt \{ animation: none; \}/);
  });

  it("is in the console's page, under its nonce", () => {
    const page = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "" });
    expect(page).toContain(SIGNIN_HERO);
    expect(page).toContain(SIGNIN_JS);
  });
});
