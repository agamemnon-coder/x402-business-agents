// The agents' white card (24 Dec 2026, the owner chose it): the shared shapes are generated once, without randomness, by
// cloud/src/cardArtBuild.ts into cloud/src/agentCardArt.gen.ts (npm run cloud:card-art). Breaks if the generated file
// drifts from its builder, if the art grows past its share of the Worker's size, if anything in it could run or fetch,
// or if a card's words stop being escaped or show more than the last four.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cardArtDefs, cardArtGenSource } from "../cloud/src/cardArtBuild.js";
import { CARD_ART_CSS, CARD_ART_DEFS, CARD_INKS, CARD_LIVE_CSS, cardBackHtml, cardSvg, nameSize, noCardHtml, RELIEF, reliefOf, turnCardHtml } from "../cloud/src/agentCardArt.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

describe("the card art", () => {
  it("is generated from its builder: run npm run cloud:card-art after changing cloud/src/cardArtBuild.ts", () => {
    expect(readFileSync(new URL("../cloud/src/agentCardArt.gen.ts", import.meta.url), "utf8")).toBe(cardArtGenSource());
    expect(CARD_ART_DEFS).toBe(cardArtDefs());
    // The same output every time.
    expect(cardArtDefs()).toBe(cardArtDefs());
    expect(readFileSync(new URL("../cloud/src/cardArtBuild.ts", import.meta.url), "utf8")).not.toMatch(/Math\.random|Date\.now|new Date/);
  });

  it("stays small: all the cards' shared shapes in at most 12 KB gzipped (the Worker's budget is tight)", () => {
    expect(gzipSync(CARD_ART_DEFS).length).toBeLessThanOrEqual(12 * 1024);
  });

  it("holds every shape a card uses, and nothing that could run, fetch or take a style attribute", () => {
    for (const id of ["ground", "rel-leaves", "rel-sea", "rel-night", "rel-lines", "word", "frame", "frost", "back"]) expect(CARD_ART_DEFS, id).toContain(`id="pc-${id}"`);
    // Each design has its inks; the first is Purser's own four, blue, violet, pink and teal.
    for (const id of Object.keys(CARD_INKS)) expect(CARD_ART_DEFS, id).toContain(`id="pc-i-${id}"`);
    expect(CARD_INKS.aurora).toEqual(["#1f3fd6", "#7429cf", "#cc1f73", "#007f78"]);
    expect(CARD_ART_DEFS.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/<script|<foreignObject|\son[a-z]+=|style=|https?:|javascript:/i);
    expect(CARD_ART_CSS).toContain(".pc-defs {");
  });

  it("gives Sourcing, Treasury and Support a ribbon each, any other agent the common one, in the inks of its design", () => {
    expect(RELIEF).toEqual({ sourcing: "leaves", treasury: "sea", support: "night" });
    expect(reliefOf("checker")).toBe("lines");
    expect(cardSvg({ agent: "treasury", name: "Treasury agent", last4: "4006", logo: null, initials: null }, esc)).toContain('<use class="ac-rel" href="#pc-rel-sea" stroke="url(#pc-i-midnight)"/>');
    expect(cardSvg({ agent: "treasury", name: "Treasury agent", last4: "4006", logo: null, initials: null, style: "rose" }, esc)).toContain('href="#pc-rel-sea" stroke="url(#pc-i-rose)"');
    // White paper and dark words, by day and by night: the card brings its own colours.
    expect(CARD_ART_CSS).toMatch(/\.acard \{[^}]*background: #fff; color: #0b1c2c;/);
    // Flat: one thin line round it, no grey that runs, no shadow, no light, no chip.
    expect(CARD_ART_DEFS).toContain('fill="none" stroke="#c5d1d6"/></g>');
    expect(CARD_ART_DEFS).not.toMatch(/id="pc-(gr|fg|chip)"/);
    expect(CARD_ART_CSS + CARD_LIVE_CSS).not.toMatch(/box-shadow|gradient/);
    // The night-blue card and the champagne one before it are gone, also from the first minute and the first steps.
    for (const f of ["consoleOpening.ts", "consoleWelcome.ts"]) expect(readFileSync(new URL(`../cloud/src/${f}`, import.meta.url), "utf8"), f).not.toMatch(/pc-(medal|quill|band|fade|ch|sheen)\b/);
    expect(CARD_ART_DEFS + CARD_ART_CSS + CARD_LIVE_CSS).not.toMatch(/#e6dcc6|#fbf6ea|#c9bda4|#070708|236,222,190/);
  });

  it("draws a card's words as escaped text, the last four only, grey on a frozen one, and no card where there is none", () => {
    const paid = cardSvg({ agent: "sourcing", name: "Sourcing <b>agent</b>", last4: "4002", logo: null, initials: null }, esc);
    expect(paid).toContain(">Sourcing &lt;b&gt;agent&lt;/b&gt;</text>");
    expect(paid).toContain(">•••• 4002</text>");
    expect(paid).toMatch(/<use class="ac-pf" href="#pc-word"\/>/);
    expect(paid).not.toMatch(/pc-chip|ac-amt/);
    expect(cardSvg({ agent: "", name: "T", last4: "1111", logo: null, initials: null, month: { amount: "<€60", words: "a month" } }, esc)).toMatch(/<text class="ac-amt"[^>]*>&lt;€60<tspan[^>]*>a month<\/tspan><\/text>/);
    expect(paid).toContain(">VISA</text>");
    expect(paid).not.toContain("#pc-frost");
    expect(cardSvg({ agent: "treasury", name: "T", last4: "4417", logo: null, initials: "N&W", frozen: true }, esc)).toMatch(/<use class="ac-frost" href="#pc-frost"\/>.*>•••• 4417</);
    expect(cardSvg({ agent: "", name: "T", last4: "1111", logo: null, initials: "N&W", net: "Test card" }, esc)).toMatch(/>N&amp;W<.*>Test card<\/text>/);
    expect(noCardHtml("No <card>", esc)).toMatch(/^<div class="nocard">.*No &lt;card&gt;/);
    expect(noCardHtml("No card", esc)).not.toMatch(/pc-|VISA|••••/);
  });
  it("gives a long name smaller letters, so it never runs into the mark at the right, and each design a swatch in its inks", () => {
    expect(nameSize("Sourcing agent")).toBe(22);
    expect(nameSize("Van den Bergh and Sons agents ltd")).toBeLessThan(16);
    const src = readFileSync(new URL("../cloud/src/agentWallet.ts", import.meta.url), "utf8");
    // Its own shapes, not a gradient in the stylesheet: the portal's look takes those away (cloud/src/consoleLook.ts), and the swatches stood empty.
    expect(src).toContain("'url(#pc-i-'+p+')'"); expect(src).not.toMatch(/\.dk-sw[^{}]*\{[^{}]*--inks/);
  });
  it("turns over without a script, its back's words said to a screen reader and escaped", () => {
    const facts = [["Per purchase", "€60.00"], ["May pay for", "<b>software"]] as const;
    const html = turnCardHtml({ id: "x", front: "<i></i>", back: cardBackHtml("Support", facts, "Sandbox card", esc), label: "Turn", facts }, esc);
    expect(html).toContain('id="x-d">Per purchase: €60.00. May pay for: &lt;b&gt;software.</span>');
    expect(html).not.toMatch(/style=|<b>software|<script/i);
    expect(CARD_LIVE_CSS).toMatch(/prefers-reduced-motion: reduce\) \{ \.pcard-in,[^}]*transition: none/);
  });
});
