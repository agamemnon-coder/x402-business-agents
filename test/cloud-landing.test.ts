// Purser Cloud's landing (cloud/src/signInLook.ts). 13 Dec 2026, Max: "make the cloud landing page cinematic", then
// "so busy again", then, of the live look: exactly that. So: the two words "Purser Cloud", large and thin, the sign-in
// card beside them, the site's header; behind them only the silk light and a soft dotted horizon glow. Only the look:
// the card, the passkey, the guest way and the session stay the console's (cloud/src/console.ts signInView).
import { describe, expect, it } from "vitest";
import { SIGNIN_CSS, SIGNIN_HERO, SIGNIN_JS } from "../cloud/src/signInLook.js";
import { SILK_HTML, silkScript } from "../src/ui/silk.js";
import { consolePage } from "../cloud/src/console.js";
import { t as tr } from "../src/ui/i18n.js";

/** The landing's words outside its tags. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the Cloud landing", () => {
  it("says only the two words Purser Cloud: no headline, no line under it, no eyebrow, no link, no buttons", () => {
    expect(tr("en", "cs.side.title")).toBe("Purser Cloud");
    expect(words(SIGNIN_HERO)).toBe("Purser Cloud");
    expect(SIGNIN_HERO).toContain('<h2 id="si-side-h" data-t="cs.side.title">Purser Cloud</h2>');
    expect(SIGNIN_HERO).not.toMatch(/<a |<button|<figure|<ul|<table|<p\b/);
    for (const gone of ["Agents pay. The CFO signs the exact terms.", "Start a pilot", "Test money · Face ID · Post-quantum"]) expect(SIGNIN_HERO).not.toContain(gone);
  });

  it("draws the name large and thin, and behind the page only the silk and a soft dotted horizon", () => {
    expect(SIGNIN_CSS).toMatch(/\.signed-out \.side h2 \{[^}]*font-size: clamp\(56px[^}]*font-weight: 200 !important/);
    expect(SIGNIN_CSS).toContain(".signed-out main::after");
    expect(SIGNIN_CSS).not.toContain(".signed-out .hero::before");
  });

  it("signs nobody in itself, and writes no style attribute, handler or markup from data", () => {
    expect(SIGNIN_JS).not.toMatch(/fetch\(|\/v1\/|sessionStorage|localStorage|credentials/);
    expect(SIGNIN_HERO).not.toMatch(/\sstyle=|\son[a-z]+=|<script/i);
    expect(SIGNIN_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("lights the page with the site's silk, moving only while signed out", () => {
    expect(SIGNIN_HERO.startsWith(SILK_HTML)).toBe(true);
    expect(SIGNIN_JS).toBe(silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" }));
    expect(SIGNIN_CSS).toContain(".signed-in canvas.silk { display: none; }");
  });

  it("is in the console's page, under its nonce", () => {
    const page = consolePage("n0nce", { origin: "https://cloud.example", rpId: "cloud.example", mailDomain: "" });
    expect(page).toContain(SIGNIN_HERO);
    expect(page).toContain(SIGNIN_JS);
  });
});
