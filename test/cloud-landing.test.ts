// Purser Cloud's landing (cloud/src/signInLook.ts). 13 Dec 2026, Max: "make the cloud landing page cinematic", then,
// on the first try: "so busy again". So: the name, one headline, one line under it, the sign-in card, a quiet pilot
// link and one line of three words, over the site's silk light. Only the look: the card, the passkey, the guest way
// and the session stay the console's (cloud/src/console.ts signInView).
import { describe, expect, it } from "vitest";
import { LANDING_WORDS, SIGNIN_CSS, SIGNIN_HERO, SIGNIN_JS } from "../cloud/src/signInLook.js";
import { DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { SILK_HTML, silkScript } from "../src/ui/silk.js";
import { consolePage } from "../cloud/src/console.js";

describe("the Cloud landing", () => {
  it("is the headline, one line, a pilot link and three words: no buttons, rows or previews of its own", () => {
    for (const k of ["h", "sub", "pilot", "facts"] as const) expect(SIGNIN_HERO).toContain(LANDING_WORDS.en[k]);
    expect(LANDING_WORDS.en.facts.split(" · ")).toHaveLength(3);
    expect([...SIGNIN_HERO.matchAll(/<a /g)]).toHaveLength(1);
    expect(SIGNIN_HERO).toContain(`href="${DESIGN_PARTNER_URL}"`);
    expect(SIGNIN_HERO).not.toMatch(/<button|<figure|<ul|<table/);
  });

  it("signs nobody in itself, and writes no style attribute, handler or markup from data", () => {
    expect(SIGNIN_JS).not.toMatch(/fetch\(|\/v1\/|sessionStorage|localStorage|credentials/);
    expect(Object.keys(LANDING_WORDS.nl).sort()).toEqual(Object.keys(LANDING_WORDS.en).sort());
    expect(SIGNIN_HERO).not.toMatch(/\sstyle=|\son[a-z]+=|<script/i);
    expect(SIGNIN_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("lights the page with the site's silk, moving only while signed out", () => {
    expect(SIGNIN_HERO.startsWith(SILK_HTML)).toBe(true);
    expect(SIGNIN_JS).toContain(silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" }));
    expect(SIGNIN_CSS).toContain(".signed-in canvas.silk { display: none; }");
  });

  it("is in the console's page, under its nonce", () => {
    const page = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "" });
    expect(page).toContain(SIGNIN_HERO);
    expect(page).toContain(SIGNIN_JS);
  });
});
